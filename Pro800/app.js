import {
  PARAMETERS,
  PARAM_BY_KEY,
  PARAM_BY_CC_MSB,
  PARAM_BY_CC_LSB,
  PARAM_BY_CC_STEP,
  MAX_14BIT,
  SCRATCH_SLOT,
  MAX_USER_SLOT,
  BANK_LETTERS,
  EMPTY_SENTINEL_NAME,
  isEmptySentinelName,
  clampParam,
  slotToBankPatch,
  bankPatchToSlot,
  formatSlotCode,
  normalizeHardwareName,
  createInitPatch,
  clonePatch,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeAckSysEx,
  decodeEmptySlotSysEx,
  encodeRequestPatch,
  encodeVersionRequest,
  decodeVersionResponse,
  encodeBankAndProgramChange,
  encodeContinuousCCPair,
  decodeContinuousCCMsb,
  applyContinuousCCLsb,
  encodeParamCCs,
  decodeSteppedCCValue,
} from './pro800-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const { RAM_GROUPS, getGroupInfo, slotToHardwareAddress, createEmptySlot, sanitizeFilename } =
  bankStoreMod;

const dom = {};

// Gentle CC pacing + Pro-800 11-bit (0xF000 | lsb<<5) tracking
// Pro-800 FW 1.4.6 anti-zipper slews coarse MSB jumps at ~1.8 ms per MSB step,
// overwriting any Fine LSB that arrives before the slew finishes.
const CC_MIN_INTERVAL_MS = 20;
const LSB_SLEW_BASE_MS = 25;
const LSB_SLEW_PER_MSB_MS = 2.4;

const ccThrottle = new Map();
const hwCcState = new Map();
const incomingMsbTime = new Map(); // ccMsb -> timestamp (guards CC 80 Subdivision quirk)
const pendingUiKeys = new Set();

let uiRafId = null;
let pendingFetchSlot = null;
let pendingScratchPcTimer = null;

function isWritableOrigin(origin) {
  return (
    origin?.kind === 'ram' &&
    typeof origin.slot === 'number' &&
    origin.slot >= 0 &&
    origin.slot <= MAX_USER_SLOT
  );
}

function findGroupSlotIndex(bank, slot) {
  if (!bank || typeof slot !== 'number') return -1;
  const g = getGroupInfo(bank.groupId);
  return slot >= g.baseSlot && slot < g.baseSlot + g.count ? slot - g.baseSlot : -1;
}

function formatParamValue(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

function clearPendingLsbTimers() {
  for (const st of hwCcState.values()) {
    if (st.lsbTimer) {
      clearTimeout(st.lsbTimer);
      st.lsbTimer = null;
    }
  }
}

function syncHwCcStateFromPatch(patch) {
  clearPendingLsbTimers();
  hwCcState.clear();
  if (!patch?.params) return;
  for (const p of PARAMETERS) {
    if (p.kind === 'u16') {
      const pair = encodeContinuousCCPair(patch.params[p.key] ?? p.def);
      hwCcState.set(p.key, {
        top4: pair.top4,
        msb: pair.msb,
        lsb: pair.lsb,
        exactMax: pair.exactMax,
        lsbTimer: null,
      });
    }
  }
}

function sendParamLiveNow(ctx, key, value, { forceFull = false } = {}) {
  const p = PARAM_BY_KEY.get(key);
  if (!p || !ctx.state.midiOut) return;

  if (p.kind === 'u16') {
    const ch = Math.max(1, Math.min(16, Math.round(Number(ctx.state.channel) || 1))) - 1;
    const pair = encodeContinuousCCPair(value);
    const prev = hwCcState.get(key);
    if (prev?.lsbTimer) {
      clearTimeout(prev.lsbTimer);
      prev.lsbTimer = null;
    }

    if (
      !forceFull &&
      prev &&
      prev.top4 === pair.top4 &&
      prev.lsb === pair.lsb &&
      prev.exactMax === pair.exactMax
    ) {
      return;
    }

    const labelVal = formatParamValue(p, value);
    const needMsb =
      forceFull || !prev || prev.top4 !== pair.top4 || pair.exactMax || prev.exactMax;

    const nextState = {
      top4: pair.top4,
      msb: pair.msb,
      lsb: pair.lsb,
      exactMax: pair.exactMax,
      lsbTimer: null,
    };
    hwCcState.set(key, nextState);

    if (pair.exactMax) {
      const msbMsg = new Uint8Array([0xB0 | ch, p.ccMsb, pair.msb]);
      ctx.sendRawMidi(msbMsg, `${p.shortName} = ${labelVal} (CC${p.ccMsb}=${pair.msb})`);
      return;
    }

    const lsbMsg = new Uint8Array([0xB0 | ch, p.ccLsb, pair.lsb]);
    if (!needMsb) {
      ctx.sendRawMidi(lsbMsg, `${p.shortName} = ${labelVal} (CC${p.ccLsb}=${pair.lsb})`);
      return;
    }

    const msbDelta = prev ? Math.abs(pair.msb - prev.msb) : 127;
    const lsbDelayMs = Math.round(LSB_SLEW_BASE_MS + msbDelta * LSB_SLEW_PER_MSB_MS);
    const msbMsg = new Uint8Array([0xB0 | ch, p.ccMsb, pair.msb]);
    ctx.sendRawMidi(msbMsg, `${p.shortName} = ${labelVal} (CC${p.ccMsb}=${pair.msb})`);
    nextState.lsbTimer = setTimeout(() => {
      nextState.lsbTimer = null;
      ctx.sendRawMidi(lsbMsg, `${p.shortName} = ${labelVal} (CC${p.ccLsb}=${pair.lsb})`);
    }, lsbDelayMs);
    return;
  }

  const msgs = encodeParamCCs(ctx.state.channel, key, value);
  for (const msg of msgs) {
    ctx.sendRawMidi(msg, `${p.shortName} = ${formatParamValue(p, value)} (CC${msg[1]}=${msg[2]})`);
  }
}

function sendParamLiveThrottled(ctx, key, value, { forceFull = false } = {}) {
  const now = performance.now();
  let entry = ccThrottle.get(key);
  if (!entry) {
    entry = { lastSent: 0, timer: null, pending: null, pendingForce: false };
    ccThrottle.set(key, entry);
  }
  const elapsed = now - entry.lastSent;
  if (forceFull || elapsed >= CC_MIN_INTERVAL_MS) {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.lastSent = now;
    entry.pending = null;
    entry.pendingForce = false;
    sendParamLiveNow(ctx, key, value, { forceFull });
  } else {
    entry.pending = value;
    entry.pendingForce = entry.pendingForce || forceFull;
    if (!entry.timer) {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        if (entry.pending !== null) {
          const v = entry.pending;
          const ff = entry.pendingForce;
          entry.pending = null;
          entry.pendingForce = false;
          entry.lastSent = performance.now();
          sendParamLiveNow(ctx, key, v, { forceFull: ff });
        }
      }, CC_MIN_INTERVAL_MS - elapsed);
    }
  }
}

function selectProgramOnSynth(ctx, slot) {
  if (!ctx.state.midiOut) return false;
  const code = formatSlotCode(slot);
  const [bankMsg, pcMsg] = encodeBankAndProgramChange(ctx.state.channel, slot);
  const ok1 = ctx.sendRawMidi(bankMsg, `Bank Select ${BANK_LETTERS[bankMsg[2]]} (CC0=${bankMsg[2]})`);
  const ok2 = ctx.sendRawMidi(pcMsg, `Program Change ${code} (PC=${pcMsg[1]})`);
  return ok1 && ok2;
}

function flushPendingKnobUi(ctx) {
  uiRafId = null;
  let envTouched = false;
  for (const key of pendingUiKeys) {
    ctx.paramControls.syncOne(key, ctx.state.patch.params[key]);
    if (key.startsWith('vcf') || key.startsWith('vca')) envTouched = true;
  }
  pendingUiKeys.clear();
  if (envTouched) ctx.refreshEnvelopes();
  ctx.refreshSysExPreview();
  ctx.syncDirtyAndPersist();
}

function applyIncomingKnobParam(ctx, key, newValue, ccNum, ccVal) {
  const clamped = clampParam(key, newValue);
  if (ctx.state.patch.params[key] === clamped) return;
  ctx.paramControls.deleteStash(key);
  ctx.state.patch.params[key] = clamped;
  pendingUiKeys.add(key);

  if (!uiRafId) {
    uiRafId = requestAnimationFrame(() => flushPendingKnobUi(ctx));
  }
  ctx.flashFollowKnobsLed();

  const p = PARAM_BY_KEY.get(key);
  if (p) ctx.setActionStatus(`Knob: ${p.shortName} = ${formatParamValue(p, clamped)}`);
  ctx.logMidi('rx', `Knob ${p ? p.shortName : key} (CC${ccNum}=${ccVal})`, null);
}

function handleIncomingCC(ctx, ccNum, ccVal) {
  if (!ctx.state.followKnobs || ctx.state.bankTransferActive || ctx.state.comparingOriginal) return false;

  const pMsb = PARAM_BY_CC_MSB.get(ccNum);
  if (pMsb) {
    incomingMsbTime.set(ccNum, performance.now());
    if (pMsb.kind === 'pbRange') {
      applyIncomingKnobParam(ctx, pMsb.key, Math.round(ccVal / 4), ccNum, ccVal);
    } else {
      const scaled = decodeContinuousCCMsb(ccVal);
      const pair = encodeContinuousCCPair(scaled);
      const prev = hwCcState.get(pMsb.key);
      if (prev?.lsbTimer) clearTimeout(prev.lsbTimer);
      hwCcState.set(pMsb.key, {
        top4: pair.top4,
        msb: ccVal,
        lsb: pair.lsb,
        exactMax: pair.exactMax,
        lsbTimer: null,
      });
      applyIncomingKnobParam(ctx, pMsb.key, scaled, ccNum, ccVal);
    }
    return true;
  }

  const pLsb = PARAM_BY_CC_LSB.get(ccNum);
  if (pLsb) {
    // Guard against FW 1.4.6 bug #5: Sync Clock Subdivision transmits CC 80 (0x50)
    // without a preceding CC 8 (Osc A Freq MSB). Ignore standalone CC 80.
    if (ccNum === 80) {
      const lastMsb = incomingMsbTime.get(8) || 0;
      if (performance.now() - lastMsb > 350) return false;
    }
    if (pLsb.kind === 'pbRange') return false;
    const combined = applyContinuousCCLsb(ctx.state.patch.params[pLsb.key], ccVal);
    const pair = encodeContinuousCCPair(combined);
    const prev = hwCcState.get(pLsb.key);
    if (prev?.lsbTimer) clearTimeout(prev.lsbTimer);
    hwCcState.set(pLsb.key, {
      top4: pair.top4,
      msb: pair.msb,
      lsb: pair.lsb,
      exactMax: pair.exactMax,
      lsbTimer: null,
    });
    applyIncomingKnobParam(ctx, pLsb.key, combined, ccNum, ccVal);
    return true;
  }

  const pStep = PARAM_BY_CC_STEP.get(ccNum);
  if (pStep) {
    applyIncomingKnobParam(ctx, pStep.key, decodeSteppedCCValue(pStep, ccVal), ccNum, ccVal);
    return true;
  }
  return false;
}

function populateStorePatchOptions(bank, selectedPatch = 0) {
  const maxP = bank === 3 ? 98 : 99; // D99 is reserved for Scratch
  dom.storePatchSelect.innerHTML = '';
  for (let p = 0; p <= maxP; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `${BANK_LETTERS[bank]}${String(p).padStart(2, '0')}`;
    dom.storePatchSelect.appendChild(opt);
  }
  dom.storePatchSelect.value = String(Math.max(0, Math.min(maxP, selectedPatch)));
}

function populateFetchPatchOptions(bank, selectedPatch = 0) {
  dom.fetchPatchSelect.innerHTML = '';
  for (let p = 0; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    const code = `${BANK_LETTERS[bank]}${String(p).padStart(2, '0')}`;
    opt.textContent = bank === 3 && p === 99 ? `${code} (Live Scratch)` : code;
    dom.fetchPatchSelect.appendChild(opt);
  }
  dom.fetchPatchSelect.value = String(Math.max(0, Math.min(99, selectedPatch)));
}

const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-pro800',
    synthName: 'Pro-800',
    hostSynthName: 'Behringer Pro-800',
    filePrefix: 'pro800',
    defaultGroupLabel: 'Pro-800 Group',
    prefsStorageKey: 'behringer-pro800-editor-prefs-v1',
    defaultChannel: 1,
    portNameMatch: /pro[\s-]?800/i,
    readyLogMessage: 'Web MIDI SysEx access granted (Behringer Pro-800 FW 1.4.4+ / 0x6F)',
    logCompactThreshold: 18,
    supportsFollowKnobs: true,
    followKnobsOnMsg: 'Follow Knobs ON (Pro-800 MIDI CC Tx updates web sliders)',
    persistScratchDebounceMs: 250,
    syxInvalidMessage: 'No valid Pro-800 SysEx patches found in file',
    auditionTooltip: 'Send directly to Pro-800 live slot D99 without modifying your working bank',
    sysexCopyLabel: '210-byte Pro-800 SysEx hex',
    clearSlotHint: 'store /empty on Pro-800',
  },

  chrome: {
    brandBadge: 'P800',
    brandPrefix: 'BEHRINGER',
    brandAccent: 'PRO-800',
    subtitle: '8-Voice Analog Synthesizer · Web MIDI Voice & Patch Group Editor',
    fwBadgeText: 'FW 1.4.4+',
    midiInTitle: 'Connect to Pro-800 MIDI OUT (for Fetch & Follow Knobs)',
    midiOutTitle: 'Connect to Pro-800 MIDI IN',
    midiChannelTitle: 'Pro-800 MIDI Channel (defaults to Channel 1)',
    initialLedDigits: 'A00',
    originTitle: 'Where the current scratch patch was loaded from (uses synth slot D99 for live editing; user slots only change when you Store)',
    patchNameTitle: 'Patch name (first 16 ASCII chars stored on Pro-800; full name kept in your group file)',
    fetchBtnTitle: 'Fetch any patch (A00–D99) from Pro-800 into the scratch patch',
    resendBtnTitle: 'Re-send the scratch patch to Pro-800 (uses scratch slot D99)',
    storeToBtnTitle: 'Choose any writable user slot (A00–D98; D99 is used for the scratch patch)',
    followKnobsTitle: 'Animate sliders live when turning physical Pro-800 knobs (requires MIDI CC Tx on Pro-800)',
    importSyxTitle: 'Import a single or multi-patch Pro-800 .syx file into the scratch patch',
    initialStatusText: 'Ready · Live editing active (D99 scratch)',
    sidebarAriaLabel: 'Pro-800 Patch Group Manager',
    eyebrow: 'PATCH GROUP (20 SLOTS)',
    filenamePlaceholder: 'pro800-a00-a19.json',
    rangeSelectTitle: 'Switch to a Pro-800 range (A00–D98; D99 reserved for Scratch) and fetch its patches',
    storeBankTitle: 'Store all slots to the current range on Pro-800 (Option-click to Store Group To… a different range)',
    fetchBankTitle: 'Fetch all slots in the current range from Pro-800',
    monitor: {
      byteCountText: '210 bytes (FW 1.4.4+ / 0x6F)',
      headerHtml: 'Scratch Patch SysEx Dump (Reserved Live Slot <code>D99</code> &middot; <code>78 0F 03</code>)',
    },
    storeDialog: {
      title: 'Store Patch to Pro-800',
      subtitle: 'Writes to Pro-800 user slots (A00–D98) and updates the sidebar if inside your active group.',
      bankLabel: 'Bank (A–D)',
      bankOptions: [
        { value: '0', label: 'Bank A (A00–A99)' },
        { value: '1', label: 'Bank B (B00–B99)' },
        { value: '2', label: 'Bank C (C00–C99)' },
        { value: '3', label: 'Bank D (D00–D98)' },
      ],
      patchLabel: 'Patch',
      hintHtml: 'Requires Pro-800 <strong>Firmware 1.4.4+</strong>. Up to 16 ASCII characters are stored on hardware (full 40-char name is kept in your group JSON). Slot <strong>D99</strong> is reserved for live Scratchpad.',
    },
    storeGroupDialog: {
      subtitle: 'Write all slots in this patch group to any Pro-800 user range (A00–D98).',
      hintHtml: 'Overwrites the chosen range on Pro-800 (empty slots are stored as <code>/empty</code>). Slot <strong>D99</strong> remains reserved for live Scratchpad.',
    },
    fetchDialog: {
      title: 'Fetch from Pro-800',
      subtitle: 'Read any preset (A00–D99) from Pro-800 via SysEx into Scratch (FW 1.4.4+).',
      bankLabel: 'Bank (A–D)',
      bankOptions: [
        { value: '0', label: 'Bank A (A00–A99)' },
        { value: '1', label: 'Bank B (B00–B99)' },
        { value: '2', label: 'Bank C (C00–C99)' },
        { value: '3', label: 'Bank D (D00–D99)' },
      ],
      patchLabel: 'Patch (00–99)',
      selectOnlyLabel: 'Select on Pro-800',
      selectOnlyTitle: 'Send Bank Select + Program Change on Pro-800 without changing Scratch',
    },
    archiveBrowserSubtitle: 'Audition old patches straight into reserved live slot D99 or pull favorites into your active patch group.',
    setupGuide: {
      title: 'Behringer PRO-800 — Front-Panel Setup',
      intro: 'Check these settings on your PRO-800 for smooth SysEx and live CC editing:',
      actions: [
        '<strong>Firmware 1.4.4+</strong> — required for reliable SysEx patch fetch and store (update via SynthTribe if needed).',
        '<strong>MIDI Channel</strong> — set <strong>Channel</strong> in the top bar to match your PRO-800 MIDI Receive Channel.',
      ],
      notes: [
        '<strong>Borrowed Scratch Slot (D99)</strong> — Resend, Compare, Init, and Audition temporarily write to slot <code>D99</code> (leaving <code>A00–D98</code> untouched).',
        '<strong>Stray Knob Chatter</strong> — if panel pots occasionally transmit phantom CC updates, uncheck <strong>Follow Knobs</strong> in the utility strip.',
      ],
      logHint: 'PRO-800 setup: FW 1.4.4+ · match MIDI Channel · D99 Scratch · toggle Follow Knobs if pots chatter',
    },
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'OSCILLATORS (VCO A & VCO B)',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-osc-mode',
            label: '1-Osc Mode',
            title: 'Mute VCO B for fast single-oscillator sound design',
          },
          subpanels: [
            {
              title: 'VCO A',
              items: [
                { section: 'osc', group: 'vcoa' },
                { section: 'osc', group: 'vcoa-waves', layout: 'switches' },
              ],
            },
            {
              title: 'VCO B & Sync',
              items: [
                { section: 'osc', group: 'vcob' },
                { section: 'osc', group: 'vcob-waves', layout: 'switches' },
              ],
            },
            {
              title: 'Noise, Glide & Unison',
              span: true,
              items: [{ section: 'osc', group: 'global', layout: 'grid2' }],
            },
          ],
        },
        {
          role: 'lfo',
          title: 'POLY-MOD & LFO',
          tag: 'CROSS-MOD & MODULATION',
          subpanels: [
            {
              title: 'Poly-Mod',
              items: [
                { section: 'mod', group: 'polymod' },
                { section: 'mod', group: 'polymod-dest', layout: 'switches' },
              ],
            },
            {
              title: 'Main LFO',
              items: [
                { section: 'mod', group: 'lfo' },
                { section: 'mod', group: 'lfo-dest', layout: 'switches' },
              ],
            },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER & FILTER ENV',
          tag: '24dB/OCT ANALOG VCF',
          bodyClass: 'filter-layout',
          subpanels: [
            { title: 'Low-Pass Filter', items: [{ section: 'filter', group: 'core' }] },
            { title: 'Filter Envelope', envSvgId: 'env-svg-vcf', items: [{ section: 'filter', group: 'env' }] },
          ],
        },
        {
          role: 'amp',
          title: 'AMPLIFIER (VCA & DYNAMICS)',
          tag: 'ADSR & VELOCITY',
          subpanels: [
            {
              title: 'Amp Envelope',
              envSvgId: 'env-svg-vca',
              items: [
                { section: 'amp', group: 'env' },
                { kind: 'divider' },
                { section: 'amp', group: 'vel' },
              ],
            },
          ],
        },
      ],
      deepDive: {
        summary: 'Deep Dive — Env Curves/Speed, Voice Spread, Vibrato (LFO 2), Expression, Aftertouch & Arp',
        badgeId: 'deep-badge',
        badgeInitial: '21 menu params',
        tabs: [
          {
            id: 'deep-env',
            label: 'Envelopes & Voice',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Envelope Curve & Speed', items: [{ section: 'deep-env', group: 'env' }] },
              { title: 'Voice Spread, Glide & Pitch Modes', items: [{ section: 'deep-env', group: 'voice' }] },
            ],
          },
          {
            id: 'deep-vib',
            label: 'Vibrato (LFO 2) & Range',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Vibrato LFO (LFO 2)', items: [{ section: 'deep-vib', group: 'vib' }] },
              { title: 'Main LFO Range', items: [{ section: 'deep-vib', group: 'lfo' }] },
            ],
          },
          {
            id: 'deep-expr',
            label: 'Expression, Aftertouch & Arp',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Pitch Bend, Mod Wheel & Arp', items: [{ section: 'deep-expr', group: 'perf' }] },
              { title: 'Aftertouch Depths', items: [{ section: 'deep-expr', group: 'at' }] },
            ],
          },
        ],
      },
    },
  },

  bankStore: {
    module: bankStoreMod,
    getSlotKeys: (bank) => {
      const g = getGroupInfo(bank?.groupId ?? 0);
      return Array.from({ length: g.count }, (_, i) => i);
    },
    getSlot: (bank, i) => bank.slots[i],
    setSlot: (bank, i, slot) => { bank.slots[i] = slot; },
    makeBlankSlot: () => createEmptySlot(null),
    getSlotPatch: (slot) => slot.patch,
    setSlotPatch: (slot, patch) => { slot.patch = patch; },
    getEyebrowText: (_bank, rangeInfo) => `PATCH GROUP (${rangeInfo.count} SLOTS)`,
    getSyxExportInfo: (bank, bytes) => {
      const g = getGroupInfo(bank.groupId);
      const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}.syx`;
      return {
        filename,
        statusMessage: `Exported ${g.count}-patch group (${bytes.length} bytes) as ${filename}`,
      };
    },
  },

  addressing: {
    ranges: RAM_GROUPS,
    getRangeInfo: (bank) => getGroupInfo(bank?.groupId ?? 0),
    getSlotMeta: (bank, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      return { numText: addr.code, archiveNumText: addr.code, code: addr.code, addr };
    },
    isWritableOrigin,
    formatOriginCode: (o) => formatSlotCode(o.slot),
    formatOriginLed: (o) =>
      isWritableOrigin(o)
        ? { digits: formatSlotCode(o.slot), badge: 'USR', badgeClass: 'ram' }
        : { digits: 'D99', badge: 'SCR', badgeClass: 'rom' },
    originToAddress: (o) => ({ fullSlot: o.slot }),
    originToGroupSlotKey: (bank, o) => {
      const idx = findGroupSlotIndex(bank, o.slot);
      return idx >= 0 ? idx : null;
    },
    addressToGroupSlotKey: (bank, addr) => {
      const idx = findGroupSlotIndex(bank, addr.fullSlot);
      return idx >= 0 ? idx : null;
    },
    addressToOrigin: (addr, name, { isEmpty = false } = {}) => {
      const targetSlot = Math.max(0, Math.min(MAX_USER_SLOT, Math.round(Number(addr.fullSlot) || 0)));
      const code = formatSlotCode(targetSlot);
      return {
        kind: 'ram',
        slot: targetSlot,
        label: isEmpty ? `${code} · (Empty)` : `${code} · ${name || `Patch ${code}`}`,
      };
    },
    makeNonRamOrigin: (kind, label) => ({ kind, slot: null, label }),
    getDefaultInitialOrigin: (bank) => {
      const addr0 = slotToHardwareAddress(bank.groupId, 0);
      const s0 = bank.slots[0];
      return {
        patch: s0.patch,
        origin: {
          kind: 'ram',
          slot: addr0.fullSlot,
          label: `${addr0.code} · ${s0.name || `Patch ${addr0.code}`}`,
        },
      };
    },
  },

  patch: {
    createDefault: () => createInitPatch('saw'),
    clone: clonePatch,
    isModified: (patch, cleanPatch) => JSON.stringify(patch) !== JSON.stringify(cleanPatch),
    getName: (patch) => patch.name || '',
    setName: (patch, name) => { patch.name = name; },
    isEmptyName: isEmptySentinelName,
    prepareHardwarePatch: (patch, { isEmpty, name }) => {
      const p = clonePatch(patch);
      p.name = isEmpty ? EMPTY_SENTINEL_NAME : name || p.name;
      return p;
    },
    encodeSingleSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, SCRATCH_SLOT);
      const tag = sanitizeFilename(patch.name || 'pro800-patch');
      return { bytes, filename: `${tag}.syx` };
    },
    encodePreviewSyx: (patch) => ({
      bytes: encodePatchSysEx(patch, SCRATCH_SLOT),
    }),
    onSingleSyxImported: (decoded, fileName) => {
      const p = clonePatch(decoded.patch);
      const label = p.name || fileName.replace(/\.(syx|bin)$/i, '');
      p.name = label;
      return {
        patch: p,
        origin: { kind: 'syx', slot: null, label: `File · ${fileName}` },
        statusMsg: `Imported "${label}" into Scratch & D99`,
      };
    },
  },

  params: {
    list: PARAMETERS,
    getId: (p) => p.key,
    getBadgeText: (p) =>
      typeof p.ccMsb === 'number'
        ? `CC${p.ccMsb}`
        : typeof p.cc === 'number'
          ? `CC${p.cc}`
          : '',
    getCompactBadgeText: (p) => String(p.cc ?? ''),
    getTooltip: (p, { badgeText, isSlider }) =>
      `${p.name}${badgeText ? ' (' + badgeText + ')' : ''}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' · Double-click to reset' : ''}`,
    formatValue: formatParamValue,
    getDefaultValue: (p, defPatch) => defPatch.params[p.key],
    getValue: (patch, key) => patch?.params?.[key],
    setValue: (patch, key, rawVal) => {
      const value = clampParam(key, rawVal);
      const changed = patch.params[key] !== value;
      patch.params[key] = value;
      return { value, changed };
    },
  },

  envelopes: [
    {
      elementId: 'env-svg-vcf',
      max: MAX_14BIT,
      color: '#48b8f0',
      getADSR: (p) => [p.params.vcfAttack, p.params.vcfDecay, p.params.vcfSustain, p.params.vcfRelease],
    },
    {
      elementId: 'env-svg-vca',
      max: MAX_14BIT,
      color: '#2fd67b',
      getADSR: (p) => [p.params.vcaAttack, p.params.vcaDecay, p.params.vcaSustain, p.params.vcaRelease],
    },
  ],

  initTemplates: [
    {
      buttonId: 'btn-init-saw',
      buttonLabel: 'Init 1-Osc Saw',
      label: 'Init 1-Osc Saw',
      title: 'Simple 1-Oscillator Sawtooth init (VCO B muted)',
      create: () => createInitPatch('saw'),
      statusMsg: 'Loaded Init 1-Osc Saw into Scratch & D99',
    },
    {
      buttonId: 'btn-init-brass',
      buttonLabel: 'Init Brass',
      label: 'Init P600 Brass',
      title: 'Detuned 2-oscillator Prophet-600 Brass template',
      create: () => createInitPatch('brass'),
      statusMsg: 'Loaded Init P600 Brass into Scratch & D99',
    },
    {
      buttonId: 'btn-init-pad',
      buttonLabel: 'Init Warm Pad',
      label: 'Init Warm Pad',
      title: 'Lush dual-PWM Pad template',
      create: () => createInitPatch('pad'),
      statusMsg: 'Loaded Init Warm Pad into Scratch & D99',
    },
  ],

  oneOscMode: {
    buttonId: 'btn-one-osc-mode',
    apply: (ctx) => {
      ctx.onParamEdit('volB', 0);
      if (ctx.state.patch.params.volA < 9000) ctx.onParamEdit('volA', 13107);
      if (!ctx.state.patch.params.sawA && !ctx.state.patch.params.triA && !ctx.state.patch.params.sqrA) {
        ctx.onParamEdit('sawA', 1);
      }
      ctx.setActionStatus('1-Osc Mode: VCO B muted (VCO A solo)', 'ok');
    },
  },

  randomize: () => {
    const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const p = createInitPatch('saw');
    const pr = p.params;
    const useOscB = Math.random() > 0.25;
    pr.freqA = [2048, 4096, 6144][rand(0, 2)];
    pr.volA = rand(9500, 14500);
    pr.pwA = rand(3600, 12800);
    pr.sawA = Math.random() > 0.35 ? 1 : 0;
    pr.triA = Math.random() > 0.7 ? 1 : 0;
    pr.sqrA = !pr.sawA || Math.random() > 0.55 ? 1 : 0;
    pr.freqB = useOscB ? [2048, 4096, 6144, 8192][rand(0, 3)] : 4096;
    pr.fineB = rand(7600, 8800);
    pr.volB = useOscB ? rand(7000, 13800) : 0;
    pr.pwB = rand(3600, 12800);
    pr.sawB = Math.random() > 0.35 ? 1 : 0;
    pr.triB = Math.random() > 0.75 ? 1 : 0;
    pr.sqrB = !pr.sawB || Math.random() > 0.5 ? 1 : 0;
    pr.sync = useOscB && Math.random() > 0.8 ? 1 : 0;
    pr.noise = Math.random() > 0.75 ? rand(1500, 5200) : 0;
    pr.glide = Math.random() > 0.7 ? rand(1200, 5000) : 0;
    pr.voiceSpread = Math.random() > 0.45 ? 1 : 0;
    pr.vcfCutoff = rand(3200, 11800);
    pr.vcfReso = rand(1200, 9200);
    pr.vcfEnvAmt = rand(3500, 13200);
    pr.vcfKeyTrack = rand(0, 2);
    const isPad = Math.random() > 0.65;
    pr.vcfAttack = isPad ? rand(3500, 9200) : rand(0, 1800);
    pr.vcfDecay = rand(3200, 10500);
    pr.vcfSustain = rand(2400, 10500);
    pr.vcfRelease = isPad ? rand(5500, 11000) : rand(1800, 6800);
    pr.vcaAttack = isPad ? rand(3200, 8800) : rand(0, 900);
    pr.vcaDecay = rand(3000, 9800);
    pr.vcaSustain = isPad ? rand(10000, 14800) : rand(6000, 13800);
    pr.vcaRelease = isPad ? rand(6000, 11500) : rand(1500, 6200);
    if (Math.random() > 0.45) {
      pr.lfoFreq = rand(1800, 8200);
      pr.lfoAmt = rand(1400, 5200);
      pr.lfoShape = rand(0, 3);
      pr.lfoDestPW = pr.sqrA || pr.sqrB ? 1 : 0;
      pr.lfoDestFilter = !pr.lfoDestPW ? 1 : 0;
    }
    p.name = isPad ? 'Rand Pad' : pr.sync ? 'Rand Sync' : 'Rand Poly';
    return {
      patch: p,
      originLabel: `Randomized · ${p.name}`,
      statusMsg: `Generated random patch "${p.name}" into Scratch & D99`,
    };
  },

  midi: {
    groupStoreDelayMs: 75,
    groupStoreIncludeEmpty: true,
    groupFetchTimeoutMs: 1500,
    groupFetchDelayMs: 30,

    onConnectionChange: (ctx, { midiIn, midiOut, inChanged, outChanged }) => {
      if (midiIn && midiOut && (inChanged || outChanged)) {
        ctx.sendRawMidi(encodeVersionRequest(), 'Version Request (08 00)');
      }
    },

    onPatchLoadedIntoScratch: (_ctx, patch) => {
      syncHwCcStateFromPatch(patch);
    },

    onLiveParamEdit: (ctx, key, val, { changed, fromBadge }) => {
      if (!changed && !fromBadge) return;
      sendParamLiveThrottled(ctx, key, val, { forceFull: Boolean(fromBadge) });
    },

    sendLiveScratch: (ctx, patchObj, { label = '', quiet = false } = {}) => {
      if (!ctx.state.midiOut) {
        if (!quiet) ctx.ensureMidiOut();
        return false;
      }
      const sysex = encodePatchSysEx(patchObj, SCRATCH_SLOT);
      const nameTag = patchObj.name ? ` "${normalizeHardwareName(patchObj.name)}"` : '';
      const ok = ctx.sendRawMidi(sysex, `Scratch Dump -> D99${nameTag} ${label}`.trim());
      if (!ok) return false;
      syncHwCcStateFromPatch(patchObj);
      if (pendingScratchPcTimer) clearTimeout(pendingScratchPcTimer);
      pendingScratchPcTimer = setTimeout(() => {
        pendingScratchPcTimer = null;
        selectProgramOnSynth(ctx, SCRATCH_SLOT);
      }, 45);
      return true;
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { isEmpty, isGroupStore }) => {
      const targetSlot = Math.max(0, Math.min(MAX_USER_SLOT, Math.round(Number(addr.fullSlot) || 0)));
      const code = formatSlotCode(targetSlot);
      const sysex = encodePatchSysEx(hwPatch, targetSlot);
      const desc = isGroupStore
        ? `Group Store -> ${code}${isEmpty ? ' (/empty)' : ''}`
        : `Store Patch -> ${code} "${normalizeHardwareName(hwPatch.name)}"`;
      return ctx.sendRawMidi(sysex, desc);
    },

    requestSingleFetch: (ctx, { slot }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port connected to Pro-800 MIDI OUT to Fetch', 'error');
        return;
      }
      const code = formatSlotCode(slot);
      pendingFetchSlot = slot;
      ctx.sendRawMidi(encodeRequestPatch(slot), `Fetch Patch Request ${code}`);
      ctx.setActionStatus(`Waiting for Pro-800 patch ${code}…`);
      ctx.startPendingFetchTimer(code, 2500);
    },

    selectOnSynth: (ctx, { slot }) => {
      if (selectProgramOnSynth(ctx, slot)) {
        ctx.setActionStatus(`Selected ${formatSlotCode(slot)} on Pro-800`, 'ok');
      }
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.sendRawMidi(encodeRequestPatch(addr.fullSlot), `Group Fetch Req ${addr.code}`);
    },

    matchGroupFetchReply: () => true,

    extractFetchedSlot: (decoded, addr, prevSlot) => {
      if (decoded?.empty || isEmptySentinelName(decoded?.patch?.name)) {
        return { empty: true };
      }
      const existingName = prevSlot?.name || '';
      const name = decoded.patch.name || existingName || `Patch ${addr.code}`;
      return { empty: false, patch: decoded.patch, name };
    },

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0) return false;

      if (data[0] === 0xF0) {
        const ver = decodeVersionResponse(data);
        if (ver) {
          if (dom.fwLabel) dom.fwLabel.textContent = `FW ${ver.text}`;
          ctx.logMidi('rx', `Pro-800 Firmware v${ver.text}`, data);
          const isTooOld =
            ver.major < 1 ||
            (ver.major === 1 && ver.minor < 4) ||
            (ver.major === 1 && ver.minor === 4 && ver.patch < 4);
          if (isTooOld) {
            ctx.midiHost.showBanner(
              `Detected Pro-800 firmware <strong>v${ver.text}</strong>. SysEx patch dumps work best on <strong>Firmware 1.4.4+</strong> (update via Behringer SynthTribe).`
            );
          }
          return true;
        }

        const decoded = decodePatchSysEx(data);
        if (decoded) {
          if (ctx.resolveGroupFetch(decoded)) return true;
          pendingFetchSlot = null;

          const code = formatSlotCode(decoded.slot);
          const isScratch = decoded.slot === SCRATCH_SLOT;
          const isSentinelEmpty = isEmptySentinelName(decoded.patch.name);

          if (isSentinelEmpty) {
            decoded.patch.name = '';
          } else {
            const groupIdx = findGroupSlotIndex(ctx.state.workingBank, decoded.slot);
            const existingName = groupIdx >= 0 ? ctx.state.workingBank.slots[groupIdx]?.name : '';
            if (!decoded.patch.name && existingName) decoded.patch.name = existingName;
          }

          const displayName = isSentinelEmpty
            ? '(Empty)'
            : decoded.patch.name || (isScratch ? 'Live Scratch' : `Patch ${code}`);

          ctx.logMidi(
            'rx',
            `Received ${code} "${isSentinelEmpty ? EMPTY_SENTINEL_NAME : displayName}" (fmt 0x${decoded.formatVersion.toString(16).toUpperCase()})`,
            data
          );

          const origin = isScratch
            ? { kind: 'scratch', slot: null, label: `Fetched D99 · ${displayName}` }
            : { kind: 'ram', slot: decoded.slot, label: `${code} · ${displayName}` };

          ctx.handleFetchedPatch({
            patch: decoded.patch,
            origin,
            isLiveSlot: isScratch,
            statusMsg: isScratch
              ? `Fetched live Scratch D99 ("${displayName}")`
              : isSentinelEmpty
                ? `Fetched ${code} (/empty) into Scratch & D99`
                : `Fetched ${code} ("${displayName}") into Scratch & D99`,
          });
          return true;
        }

        const ack = decodeAckSysEx(data);
        if (ack) {
          ctx.logMidi('rx', 'Write ACK (OK)', data);
          return true;
        }

        const emptyResp = decodeEmptySlotSysEx(data);
        if (emptyResp) {
          const slotNum = emptyResp.slot ?? pendingFetchSlot;
          const code = typeof slotNum === 'number' ? formatSlotCode(slotNum) : 'slot';
          ctx.logMidi('rx', `Empty/unwritten ${code} (${emptyResp.reason})`, data);
          if (ctx.resolveGroupFetch(emptyResp)) return true;
          ctx.clearPendingFetchTimer();
          pendingFetchSlot = null;
          ctx.setActionStatus(`Pro-800 ${code} is empty/unwritten in flash`, 'warn');
          return true;
        }

        ctx.logMidi('rx', `Unrecognized SysEx (${data.length}B)`, data);
        return false;
      }

      const status = data[0] & 0xF0;
      const ch = (data[0] & 0x0F) + 1;
      if (status === 0xB0 && ch === ctx.state.channel && data.length >= 3) {
        return handleIncomingCC(ctx, data[1] & 0x7F, data[2] & 0x7F);
      }
      return false;
    },
  },

  dialogs: {
    populateStaticSelects: () => {
      dom.fwLabel = document.getElementById('fw-label');
      dom.storeBankSelect = document.getElementById('store-bank-select');
      dom.storePatchSelect = document.getElementById('store-patch-select');
      dom.fetchBankSelect = document.getElementById('fetch-bank-select');
      dom.fetchPatchSelect = document.getElementById('fetch-patch-select');
      populateStorePatchOptions(0, 0);
      populateFetchPatchOptions(0, 0);
    },
    prepareStoreDialog: (ctx) => {
      const defaultSlot = isWritableOrigin(ctx.state.origin)
        ? ctx.state.origin.slot
        : getGroupInfo(ctx.state.workingBank.groupId).baseSlot;
      const { bank, patchNum } = slotToBankPatch(Math.min(MAX_USER_SLOT, defaultSlot));
      dom.storeBankSelect.value = String(bank);
      populateStorePatchOptions(bank, patchNum);
    },
    readStoreDialogTarget: () => {
      const bank = Number(dom.storeBankSelect.value) || 0;
      const patchNum = Number(dom.storePatchSelect.value) || 0;
      return { addr: { fullSlot: Math.min(MAX_USER_SLOT, bankPatchToSlot(bank, patchNum)) } };
    },
    prepareFetchDialog: (ctx) => {
      const defaultSlot = isWritableOrigin(ctx.state.origin)
        ? ctx.state.origin.slot
        : getGroupInfo(ctx.state.workingBank.groupId).baseSlot;
      const { bank, patchNum } = slotToBankPatch(defaultSlot);
      dom.fetchBankSelect.value = String(bank);
      populateFetchPatchOptions(bank, patchNum);
    },
    readFetchDialogTarget: () => {
      const slot = bankPatchToSlot(
        Number(dom.fetchBankSelect.value),
        Number(dom.fetchPatchSelect.value)
      );
      return { slot, label: formatSlotCode(slot) };
    },
    bindDialogEvents: () => {
      dom.storeBankSelect.addEventListener('change', () => {
        populateStorePatchOptions(Number(dom.storeBankSelect.value), Number(dom.storePatchSelect.value));
      });
      dom.fetchBankSelect.addEventListener('change', () => {
        populateFetchPatchOptions(Number(dom.fetchBankSelect.value), Number(dom.fetchPatchSelect.value));
      });
    },
  },
});

engine.boot();
