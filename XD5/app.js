import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  SCRATCH_SLOT,
  PARAMETERS,
  PARAM_BY_KEY,
  formatSlotCode,
  formatFixedKey,
  createInitPatch,
  clonePatch,
  writeNameToBytes,
  getParamValue,
  setParamValue,
  encodeParamSysEx,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeWriteStatusSysEx,
  encodeRequestPatch,
  encodeProgramChange,
  toHex,
} from './xd5-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createMultiModeEditor } from '../common/editor-engine.js';
import { createKitDriver } from './kit-driver.js';

const {
  RAM_GROUPS,
  getGroupInfo,
  getGroupSlotCount,
  slotToHardwareAddress,
  createEmptySlot,
  sanitizeFilename,
} = bankStoreMod;

const CONTAINER_MAP = {
  'hero|s1-mute': 'hdr-s1-mute',
  'hero|s2-mute': 'hdr-s2-mute',
  'deep-s34|s3-mute': 'hdr-s3-mute',
  'deep-s34|s4-mute': 'hdr-s4-mute',
  'hero|s1-main': 'ctrl-s1',
  'hero|s2-main': 'ctrl-s2',
  'hero|dca1': 'ctrl-dca1',
  'hero|dca2': 'ctrl-dca2',
  'hero|voice': 'ctrl-voice',
  'hero|abend-main': 'ctrl-abend-main',
  'hero|abend-src': 'ctrl-abend-src',
  'hero|dcf1-main': 'ctrl-dcf1',
  'hero|dcf1-env': 'ctrl-dcf1-env',
  'deep-s34|s3-main': 'ctrl-dd-s3',
  'deep-s34|s4-main': 'ctrl-dd-s4',
  'deep-s34|dca3': 'ctrl-dd-dca3',
  'deep-s34|dca4': 'ctrl-dd-dca4',
  'deep-s34|s3-extra': 'ctrl-dd-s3-extra',
  'deep-s34|s4-extra': 'ctrl-dd-s4-extra',
  'deep-s34|dcf2-main': 'ctrl-dd-dcf2',
  'deep-s34|dcf2-env': 'ctrl-dd-dcf2-env',
  'deep-src-extra|s1-extra': 'ctrl-dd-s1-extra',
  'deep-src-extra|s2-extra': 'ctrl-dd-s2-extra',
  'deep-src-extra|extra-common': 'ctrl-dd-extra-common',
};

const dom = {};
let engineCtx = null;

function bindCustomDom() {
  dom.pillsS1 = document.getElementById('pills-s1');
  dom.pillsS2 = document.getElementById('pills-s2');
  dom.pillsDca1 = document.getElementById('pills-dca1');
  dom.pillsDca2 = document.getElementById('pills-dca2');
  dom.pillsDcf1 = document.getElementById('pills-dcf1');
  dom.deepSummaryBadge = document.getElementById('deep-summary-badge');
  dom.tabBtnS34 = document.getElementById('tab-btn-s34');
  dom.sourceSubpanels = [1, 2, 3, 4].map((n) => ({
    src: document.getElementById(`subpanel-s${n}`),
    dca: document.getElementById(`subpanel-dca${n}`),
    extra: document.getElementById(`subpanel-s${n}-extra`),
  }));
}

function getActiveChannel() {
  return engineCtx?.state?.channel || Number(document.getElementById('midi-channel')?.value) || 1;
}

function isWritableOrigin(origin) {
  return (
    origin?.kind === 'ram' &&
    typeof origin.slotIndex === 'number' &&
    origin.slotIndex >= 0 &&
    origin.slotIndex < SCRATCH_SLOT
  );
}

function findGroupSlotIndex(bank, slotIndex) {
  if (!bank || typeof slotIndex !== 'number' || slotIndex < 0 || slotIndex >= SCRATCH_SLOT) return -1;
  const g = getGroupInfo(bank.groupId);
  const idx = slotIndex - g.baseSlot;
  return idx >= 0 && idx < g.count ? idx : -1;
}

function formatParamValue(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

function populatePatchSelectForBank(selectEl, bankIdx, { includeScratch = false, selectedPatch = 0 } = {}) {
  const maxP = bankIdx === NUM_BANKS - 1 && !includeScratch ? PATCHES_PER_BANK - 2 : PATCHES_PER_BANK - 1;
  selectEl.innerHTML = '';
  for (let p = 0; p <= maxP; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    const code = formatSlotCode(bankIdx, p);
    const isScr = bankIdx === NUM_BANKS - 1 && p === PATCHES_PER_BANK - 1;
    opt.textContent = isScr ? `${code} (Scratch)` : code;
    selectEl.appendChild(opt);
  }
  selectEl.value = String(Math.max(0, Math.min(maxP, selectedPatch)));
}

// ==================== HERO STATUS PILLS ====================
function renderStatusPills(ctx, container, pills) {
  if (!container) return;
  container.innerHTML = '';
  for (const pill of pills) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `status-pill${pill.tone === 'cyan' ? ' tone-cyan' : ''}`;
    btn.textContent = pill.label;
    btn.title = pill.title || `Open Deep Dive (${pill.label})`;
    btn.addEventListener('click', () => ctx.openDeepDiveTab(pill.tab));
    container.appendChild(btn);
  }
}

function refreshHeroPillsAndSummary(ctx, active = ctx.displayedPatch()) {
  const gv = (key) => getParamValue(active, PARAM_BY_KEY.get(key));
  const srcMode = gv('sourcemode'); // 0=One, 1=Twin, 2=Double
  const s3Active = srcMode === 2 && gv('s3mute') === 1 && gv('s3level') > 0;
  const s4Active = srcMode === 2 && gv('s4mute') === 1 && gv('s4level') > 0;

  // Dim muted Source + paired DCA + Extras subpanels, and dim Fixed Key pitch when off
  if (dom.sourceSubpanels) {
    dom.sourceSubpanels.forEach((pair, idx) => {
      const n = idx + 1;
      const muted = gv(`s${n}mute`) === 0;
      pair.src?.classList.toggle('subpanel-muted', muted);
      pair.dca?.classList.toggle('subpanel-muted', muted);
      pair.extra?.classList.toggle('subpanel-muted', muted);
      ctx.paramControls.setDimmed(`s${n}fix`, gv(`s${n}keytrack`) === 0);
    });
  }

  const pS1 = [];
  if (gv('s1keytrack') === 1) {
    pS1.push({
      label: `FIX ${formatFixedKey(gv('s1fix'))}`,
      tab: 'tab-dd-src-extra',
      tone: 'cyan',
      title: 'Source 1 Fixed Key is ON (Deep Dive → Sources 1 & 2 Extras)',
    });
  }
  if (s3Active || s4Active) {
    const lbl = s3Active && s4Active ? 'S3+S4' : s3Active ? 'S3 ON' : 'S4 ON';
    pS1.push({ label: lbl, tab: 'tab-dd-s34', tone: 'cyan', title: 'Double mode Sources 3/4 active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsS1, pS1);

  const pS2 = [];
  if (gv('s2keytrack') === 1) {
    pS2.push({
      label: `FIX ${formatFixedKey(gv('s2fix'))}`,
      tab: 'tab-dd-src-extra',
      tone: 'cyan',
      title: 'Source 2 Fixed Key is ON (Deep Dive → Sources 1 & 2 Extras)',
    });
  }
  if (gv('ams1s2') === 1) {
    pS2.push({ label: 'AM 1→2', tab: 'tab-dd-src-extra', title: 'Amplitude Modulation S1 → S2 active' });
  }
  renderStatusPills(ctx, dom.pillsS2, pS2);

  const pDca1 = [];
  if (gv('s1velcurve') !== 0) {
    pDca1.push({ label: `CRV ${gv('s1velcurve') + 1}`, tab: 'tab-dd-src-extra', title: 'Source 1 Velocity Curve in Deep Dive' });
  }
  if (gv('s1veldecay') !== 50) {
    pDca1.push({ label: 'VEL→DCY', tab: 'tab-dd-src-extra', title: 'Source 1 OnVel → Decay active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsDca1, pDca1);

  const pDca2 = [];
  if (gv('s2velcurve') !== 0) {
    pDca2.push({ label: `CRV ${gv('s2velcurve') + 1}`, tab: 'tab-dd-src-extra', title: 'Source 2 Velocity Curve in Deep Dive' });
  }
  if (gv('s2veldecay') !== 50) {
    pDca2.push({ label: 'VEL→DCY', tab: 'tab-dd-src-extra', title: 'Source 2 OnVel → Decay active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsDca2, pDca2);

  const pDcf1 = [];
  if (srcMode > 0) {
    pDcf1.push({
      label: srcMode === 1 ? 'TWIN · F2' : 'DBL · F2',
      tab: 'tab-dd-s34',
      tone: 'cyan',
      title: 'DCF 2 active in Twin/Double mode (Deep Dive → Sources 3 & 4 · Filter 2)',
    });
  }
  renderStatusPills(ctx, dom.pillsDcf1, pDcf1);

  if (dom.tabBtnS34) {
    dom.tabBtnS34.textContent =
      s3Active || s4Active || srcMode > 0
        ? 'Sources 3 & 4 · Filter 2 (Active)'
        : 'Sources 3 & 4 · Filter 2';
  }
  if (dom.deepSummaryBadge) {
    const bits = [];
    if (srcMode === 1) bits.push('Twin · DCF 2');
    if (srcMode === 2) bits.push(s3Active || s4Active ? 'Double · S3/S4 · DCF 2' : 'Double · DCF 2');
    if (gv('ams3s4') === 1) bits.push('AM S3→S4');
    if (gv('s1keytrack') === 1 || gv('s2keytrack') === 1) bits.push('Fixed Key');
    dom.deepSummaryBadge.textContent = bits.length > 0 ? bits.join(' · ') : 'One 2-Source · deep sections neutral';
  }
}

// ==================== ENGINE DRIVER ====================
const singleDriver = {
  meta: {
    windowName: 'webmidi-editor-xd5',
    synthName: 'XD-5',
    hostSynthName: 'Kawai XD-5',
    filePrefix: 'xd5',
    defaultGroupLabel: 'XD-5 Group',
    prefsStorageKey: 'kawai-xd5-editor-prefs-v1',
    defaultChannel: 1,
    portNameMatch: /kawai|xd-?5/i,
    readyLogMessage: 'Web MIDI SysEx access granted (Kawai XD-5 10H/20H ready — ensure INT PROTECT = OFF & RCV EXCL = ON)',
    logCompactThreshold: 18,
    nameInputId: 'hw-name-input',
    supportsFollowKnobs: false,
    persistScratchDebounceMs: 250,
    syxInvalidMessage: 'No valid Kawai XD-5 Single SysEx patches found (20H/21H/22H)',
    auditionTooltip:
      'Send to Kawai XD-5 borrowed Scratch slot D-16 (20H + PC 63) without overwriting A-1–D-15 or your group',
    sysexCopyLabel: '104-byte SysEx hex',
    groupStoreSuccessNote: ' (requires INT PROTECT = OFF)',
  },

  chrome: {
    brandBadge: 'XD-5',
    brandPrefix: 'KAWAI',
    brandAccent: 'XD-5',
    subtitle: '16-Bit Digital Percussion Synthesizer · Web MIDI SysEx & Patch Group Editor',
    midiInTitle: 'Connect to XD-5 MIDI OUT (for Fetch & Write ACK)',
    midiOutTitle: 'Connect to XD-5 MIDI IN (requires INT PROTECT = OFF & RCV EXCL = ON)',
    midiChannelTitle: 'MIDI Channel (1–16) — embedded in Kawai XD-5 SysEx headers and used for Qwerty Play',
    initialLedDigits: 'A-1',
    patchNameTitle: 'Patch name (first 10 ASCII chars stored on XD-5; full name kept in your group file)',
    fetchBtnTitle: 'Fetch any Internal Single (A-1–D-16) from XD-5 into the scratch patch',
    resendBtnTitle: 'Re-send the scratch patch to the XD-5 borrowed Scratch slot D-16 (20H + PC 63)',
    storeToBtnTitle: 'Choose any writable Internal Single slot (A-1–D-15) to save or store the scratch patch',
    importSyxTitle: 'Import a Kawai XD-5 Single (.syx 20H) or 64-Single Block/All dump (21H/22H) into the scratch patch',
    initialStatusText: 'Ready · Live edits via 10H + D-16 Scratch',
    sidebarAriaLabel: 'Single Patch Group Manager',
    eyebrow: 'PATCH GROUP (A–D)',
    filenamePlaceholder: 'xd5-a1-16.json',
    rangeSelectTitle: 'Switch to any Internal Single bank (Bank A–C: 16 slots; Bank D: 15 slots + D-16 Scratch)',
    reservedNote: {
      text: 'Slot D-16 reserved as live Scratch',
      title: 'XD-5 has no dedicated Edit Buffer dump (23H), so Resend, Compare, Init, Audition, and Mute edits use borrowed slot D-16 (PC 63)',
    },
    storeBankTitle: 'Store all populated slots in this bank to XD-5 Internal memory (Option-click to Store Group To… a different bank)',
    fetchBankTitle: 'Fetch all slots in the current bank (A–D) from XD-5',
    exportBankSyxTitle: 'Export populated slots in this bank as concatenated 104-byte Kawai XD-5 .syx dumps',
    monitor: {
      byteCountText: '104 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (D-16 Scratch <code>20H</code> &middot; Checksum <code>s94</code> = <code id="sysex-checksum">--</code>)',
    },
    storeDialog: {
      title: 'Store Single to XD-5 Internal Bank',
      subtitle: 'Writes to XD-5 Internal RAM (A-1–D-15; D-16 is reserved as live Scratch) and updates your sidebar if inside the active bank.',
      bankLabel: 'Bank (A–D)',
      patchLabel: 'Patch (1–16 / 1–15 in D)',
      hintHtml: 'Ensure <strong>INT PROTECT = OFF</strong> and <strong>RCV EXCL = ON</strong> on the XD-5. Stores all 95 Single bytes losslessly and keeps the first 10 ASCII characters of the patch name.',
    },
    storeGroupDialog: {
      subtitle: 'Write all populated slots in this group to any XD-5 Internal bank (A–D; D-16 stays reserved as Scratch).',
      hintHtml: 'Ensure INT PROTECT = OFF on the XD-5. Paces 20H writes cleanly across the bank.',
    },
    fetchDialog: {
      title: 'Fetch Single from XD-5',
      subtitle: 'Read any Internal Single (A-1–D-16, including D-16 Scratch) from XD-5 into Scratch.',
      bankLabel: 'Bank (A–D)',
      patchLabel: 'Patch (1–16)',
      selectOnlyLabel: 'Select on XD-5',
      selectOnlyTitle: 'Send Program Change (0–63) to XD-5 without changing Scratch',
    },
    archiveBrowserSubtitle: 'Audition patches via borrowed Scratch slot D-16 or pull favorites from .json / .syx bank dumps into your active bank.',
    setupGuide: {
      title: 'Kawai XD-5 — Front-Panel Setup',
      intro: 'Check these settings in the XD-5 SYSTEM menu before editing or storing:',
      actions: [
        '<strong>SYSTEM → RCV EXCL = ON</strong> — required for SysEx fetch, live <code>10H</code> editing, and dumps.',
        '<strong>SYSTEM → INT PROTECT = OFF</strong> — required for storing patches <em>and</em> for live <code>D-16</code> Scratch auditioning, Compare, Init, and Mute toggles.',
        '<strong>SYSTEM → RCV CH</strong> — must match <strong>Channel</strong> in the top bar (Kawai embeds the MIDI Channel inside every SysEx header).',
        '<strong>SINGLE / KIT Mode</strong> — flip between <strong>Single</strong> and <strong>Kit</strong> in the top bar (sends the matching Program Change automatically).',
      ],
      notes: [
        '<strong>Borrowed Scratch Slots (D-16 &amp; K16)</strong> — the XD-5 has no dedicated Edit Buffer dump (<code>23H</code>), so Single uses <code>D-16</code> (PC 63) and Kit uses <code>K16</code> (PC 79) for live Resend, Compare, Init, and Audition.',
      ],
      logHint: 'XD-5 setup: SYSTEM RCV EXCL=ON · INT PROTECT=OFF (req for D-16/K16 Scratch) · match MIDI Channel',
    },
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'SOURCES 1 & 2 · DCA 1 & 2 (2-SOURCE DRUM HERO)',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-src-mode',
            label: '1-Src Mode',
            title: 'Switch to One mode and solo Source 1 (mute Source 2) for clean single-wave drum shaping',
          },
          subpanels: [
            { id: 'subpanel-s1', className: 'subpanel-osc', title: 'Source 1 (S1 → DCF 1)', pillsId: 'pills-s1', headerSlotId: 'hdr-s1-mute', items: [{ id: 'ctrl-s1' }] },
            { id: 'subpanel-s2', className: 'subpanel-osc', title: 'Source 2 (S2 → DCF 1)', pillsId: 'pills-s2', headerSlotId: 'hdr-s2-mute', items: [{ id: 'ctrl-s2' }] },
            { id: 'subpanel-dca1', className: 'subpanel-amp', title: 'DCA 1 Envelope (S1)', pillsId: 'pills-dca1', envSvgId: 'svg-dca1', items: [{ id: 'ctrl-dca1' }] },
            { id: 'subpanel-dca2', className: 'subpanel-amp', title: 'DCA 2 Envelope (S2)', pillsId: 'pills-dca2', envSvgId: 'svg-dca2', items: [{ id: 'ctrl-dca2' }] },
          ],
        },
        {
          role: 'fx',
          title: 'VOICE MODE, AM & OUTPUT ROUTING',
          tag: 'ONE/TWIN/DBL · RING MOD · SUBMIX A–H',
          subpanels: [
            { title: 'Voice Mode & Output', items: [{ id: 'ctrl-voice' }] },
          ],
        },
        {
          role: 'lfo',
          title: 'PITCH AUTO-BEND & TRANSIENT DELAY',
          tag: 'DRUM PITCH PUNCH · S1/S2 FLAM DELAY',
          bodyClass: 'osc-tri-layout',
          subpanels: [
            { title: 'Pitch Auto-Bend Envelope', items: [{ id: 'ctrl-abend-main' }] },
            { title: 'S1 & S2 Delay / Auto-Bend Switch', items: [{ id: 'ctrl-abend-src' }] },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER 1 & FILTER ENV (DCF 1)',
          tag: 'DIGITAL LOW-PASS FILTER',
          bodyClass: 'filter-layout',
          subpanels: [
            { title: 'Digital Filter 1 (DCF 1)', pillsId: 'pills-dcf1', items: [{ id: 'ctrl-dcf1' }] },
            { title: 'DCF 1 Envelope', envSvgId: 'svg-dcf1', items: [{ id: 'ctrl-dcf1-env' }] },
          ],
        },
      ],
      deepDive: {
        summary: 'Deep Dive — Full 4-Source XD-5 Engine (Sources 3 & 4, DCF 2, Fixed Key, Vel Curves, OnVel→Decay, AM S3→S4)',
        badgeId: 'deep-summary-badge',
        badgeInitial: 'One 2-Source · deep sections neutral',
        tabs: [
          {
            id: 'tab-dd-s34',
            buttonId: 'tab-btn-s34',
            label: 'Sources 3 & 4 · Filter 2',
            blocks: [
              {
                kind: 'grid',
                className: 'synth-grid',
                blocks: [
                  {
                    kind: 'module',
                    titleId: 'mod-dd-s34-title',
                    role: 'osc',
                    title: 'SOURCES 3 & 4 · DCA 3 & 4 (DOUBLE MODE)',
                    bodyClass: 'osc-tri-layout',
                    subpanels: [
                      { id: 'subpanel-s3', className: 'subpanel-osc', title: 'Source 3 (S3 → DCF 2)', headerSlotId: 'hdr-s3-mute', items: [{ id: 'ctrl-dd-s3' }] },
                      { id: 'subpanel-s4', className: 'subpanel-osc', title: 'Source 4 (S4 → DCF 2)', headerSlotId: 'hdr-s4-mute', items: [{ id: 'ctrl-dd-s4' }] },
                      { id: 'subpanel-dca3', className: 'subpanel-amp', title: 'DCA 3 Envelope (S3)', envSvgId: 'svg-dca3', items: [{ id: 'ctrl-dd-dca3' }] },
                      { id: 'subpanel-dca4', className: 'subpanel-amp', title: 'DCA 4 Envelope (S4)', envSvgId: 'svg-dca4', items: [{ id: 'ctrl-dd-dca4' }] },
                      { id: 'subpanel-s3-extra', className: 'subpanel-osc', title: 'Source 3 — Delay, Auto-Bend, Fixed Key & Curves', items: [{ id: 'ctrl-dd-s3-extra' }] },
                      { id: 'subpanel-s4-extra', className: 'subpanel-osc', title: 'Source 4 — Delay, Auto-Bend, Fixed Key & Curves', items: [{ id: 'ctrl-dd-s4-extra' }] },
                    ],
                  },
                  {
                    kind: 'module',
                    titleId: 'mod-dd-dcf2-title',
                    role: 'filter',
                    title: 'FILTER 2 & FILTER ENV (DCF 2)',
                    tag: 'TWIN / DOUBLE MODE',
                    bodyClass: 'filter-layout',
                    subpanels: [
                      { title: 'Digital Filter 2 (DCF 2)', items: [{ id: 'ctrl-dd-dcf2' }] },
                      { title: 'DCF 2 Envelope', envSvgId: 'svg-dcf2', items: [{ id: 'ctrl-dd-dcf2-env' }] },
                    ],
                  },
                ],
              },
            ],
          },
          {
            id: 'tab-dd-src-extra',
            label: 'Sources 1 & 2 Extras · AM S3→S4',
            gridClass: 'deep-grid-3',
            subpanels: [
              { id: 'subpanel-s1-extra', className: 'subpanel-osc', title: 'Source 1 — Fixed Key, Vel Curve & OnVel→Decay', items: [{ id: 'ctrl-dd-s1-extra' }] },
              { id: 'subpanel-s2-extra', className: 'subpanel-osc', title: 'Source 2 — Fixed Key, Vel Curve & OnVel→Decay', items: [{ id: 'ctrl-dd-s2-extra' }] },
              { className: 'subpanel-fx', title: 'Double Mode Ring Mod', items: [{ id: 'ctrl-dd-extra-common' }] },
            ],
          },
        ],
      },
    },
  },

  bankStore: {
    module: bankStoreMod,
    getSlotKeys: (bank) => Array.from({ length: getGroupSlotCount(bank?.groupId ?? 0) }, (_, i) => i),
    getSlot: (bank, i) => bank.slots[i],
    setSlot: (bank, i, slot) => { bank.slots[i] = slot; },
    makeBlankSlot: () => createEmptySlot(null),
    getSlotPatch: (slot) => slot.patch,
    setSlotPatch: (slot, patch) => { slot.patch = patch; },
    getSyxExportInfo: (bank, bytes) => {
      const g = getGroupInfo(bank.groupId);
      const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${g.shortLabel}.syx`;
      return {
        filename,
        statusMessage: `Exported XD-5 SysEx group (${bytes.length} bytes) -> ${filename}`,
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
    formatOriginCode: (o) => formatSlotCode(o.bank, o.patchNum),
    formatOriginLed: (o) =>
      isWritableOrigin(o)
        ? { digits: formatSlotCode(o.bank, o.patchNum), badge: 'INT', badgeClass: 'ram' }
        : { digits: 'D16', badge: 'SCR', badgeClass: 'rom' },
    originToAddress: (o) => ({ bank: o.bank, patchNum: o.patchNum, slotIndex: o.slotIndex }),
    originToGroupSlotKey: (bank, o) => {
      const idx = findGroupSlotIndex(bank, o.slotIndex);
      return idx >= 0 ? idx : null;
    },
    addressToGroupSlotKey: (bank, addr) => {
      const idx = findGroupSlotIndex(bank, addr.slotIndex);
      return idx >= 0 ? idx : null;
    },
    addressToOrigin: (addr, name) => {
      const code = formatSlotCode(addr.bank, addr.patchNum);
      return {
        kind: 'ram',
        bank: addr.bank,
        patchNum: addr.patchNum,
        slotIndex: addr.slotIndex,
        label: name ? `${code} · ${name}` : code,
      };
    },
    makeNonRamOrigin: (kind, label) => ({ kind, bank: null, patchNum: null, slotIndex: null, label }),
    getDefaultInitialOrigin: (bank) => {
      const addr0 = slotToHardwareAddress(bank.groupId, 0);
      const s0 = bank.slots[0];
      const name0 = s0.name || s0.patch.name;
      return {
        patch: s0.patch,
        origin: {
          kind: 'ram',
          bank: addr0.bank,
          patchNum: addr0.patchNum,
          slotIndex: addr0.slotIndex,
          label: name0 ? `${addr0.code} · ${name0}` : addr0.code,
        },
      };
    },
  },

  patch: {
    createDefault: () => createInitPatch('kick'),
    clone: clonePatch,
    isModified: (patch, cleanPatch) => {
      if ((patch.name || '') !== (cleanPatch.name || '')) return true;
      for (let i = 0; i < 94; i++) {
        if (patch.bytes[i] !== cleanPatch.bytes[i]) return true;
      }
      return false;
    },
    getName: (patch) => patch.name || '',
    setName: (patch, name) => {
      patch.name = name;
      writeNameToBytes(patch.bytes, name || 'Init');
    },
    encodeSingleSyx: (patch, origin) => {
      const slotIndex = isWritableOrigin(origin) ? origin.slotIndex : 0;
      const bank = Math.floor(slotIndex / PATCHES_PER_BANK);
      const num = slotIndex % PATCHES_PER_BANK;
      const bytes = encodePatchSysEx(patch, slotIndex, { channel: getActiveChannel() });
      const slug = sanitizeFilename(patch.name || 'xd5-patch');
      return { bytes, filename: `xd5-${formatSlotCode(bank, num)}-${slug}.syx` };
    },
    encodePreviewSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, SCRATCH_SLOT, { channel: getActiveChannel() });
      return {
        bytes,
        byteCountText: `${bytes.length} bytes`,
        checksumText: toHex([bytes[102]]),
      };
    },
    onSingleSyxImported: (decoded, fileName) => {
      const p = clonePatch(decoded.patch);
      return {
        patch: p,
        origin: {
          kind: 'file',
          bank: null,
          patchNum: null,
          slotIndex: null,
          label: `${fileName.slice(0, 22)}${p.name ? ' · ' + p.name : ''}`,
        },
        statusMsg: `Imported "${p.name || fileName}" into Scratch`,
      };
    },
  },

  params: {
    list: PARAMETERS,
    getId: (p) => p.key,
    getDomId: (_p, key) => `param-${key}`,
    getContainer: (p) => document.getElementById(CONTAINER_MAP[`${p.section}|${p.group}`]),
    getBadgeText: (p) => (p.paramNo !== null && p.paramNo !== undefined ? `P${p.paramNo}` : `s${p.byte}`),
    getTooltip: (p, { isSlider }) => {
      const loc = p.paramNo !== null && p.paramNo !== undefined ? `Param #${p.paramNo} (s${p.byte})` : `Byte s${p.byte} (D-16 dump)`;
      return `${loc}: ${p.name}${p.description ? ' — ' + p.description : ''}${isSlider ? ' · Double-click to reset' : ''}`;
    },
    formatValue: formatParamValue,
    getDefaultValue: (p, defPatch) => getParamValue(defPatch, p),
    getValue: (patch, key) => getParamValue(patch, PARAM_BY_KEY.get(key)),
    setValue: (patch, key, rawVal) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return null;
      return setParamValue(patch, def, rawVal);
    },
    onAfterEdit: (ctx) => {
      refreshHeroPillsAndSummary(ctx);
    },
  },

  envelopes: [
    {
      elementId: 'svg-dca1',
      max: 100,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('s1attack')),
        getParamValue(p, PARAM_BY_KEY.get('s1decay')),
        getParamValue(p, PARAM_BY_KEY.get('s1sustain')),
        getParamValue(p, PARAM_BY_KEY.get('s1release')),
      ],
    },
    {
      elementId: 'svg-dca2',
      max: 100,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('s2attack')),
        getParamValue(p, PARAM_BY_KEY.get('s2decay')),
        getParamValue(p, PARAM_BY_KEY.get('s2sustain')),
        getParamValue(p, PARAM_BY_KEY.get('s2release')),
      ],
    },
    {
      elementId: 'svg-dcf1',
      max: 100,
      color: '#38bdf8',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('f1attack')),
        getParamValue(p, PARAM_BY_KEY.get('f1decay')),
        getParamValue(p, PARAM_BY_KEY.get('f1sustain')),
        getParamValue(p, PARAM_BY_KEY.get('f1release')),
      ],
    },
    {
      elementId: 'svg-dca3',
      max: 100,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('s3attack')),
        getParamValue(p, PARAM_BY_KEY.get('s3decay')),
        getParamValue(p, PARAM_BY_KEY.get('s3sustain')),
        getParamValue(p, PARAM_BY_KEY.get('s3release')),
      ],
    },
    {
      elementId: 'svg-dca4',
      max: 100,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('s4attack')),
        getParamValue(p, PARAM_BY_KEY.get('s4decay')),
        getParamValue(p, PARAM_BY_KEY.get('s4sustain')),
        getParamValue(p, PARAM_BY_KEY.get('s4release')),
      ],
    },
    {
      elementId: 'svg-dcf2',
      max: 100,
      color: '#38bdf8',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('f2attack')),
        getParamValue(p, PARAM_BY_KEY.get('f2decay')),
        getParamValue(p, PARAM_BY_KEY.get('f2sustain')),
        getParamValue(p, PARAM_BY_KEY.get('f2release')),
      ],
    },
  ],

  initTemplates: [
    { buttonId: 'btn-init-kick', label: 'Init Kick', title: 'Punchy Dry Kick + Sub Woofer with subtle pitch Auto-Bend', create: () => createInitPatch('kick') },
    { buttonId: 'btn-init-snare', label: 'Init Snare', title: 'Twin-mode 7 Maple Snare + filtered White Noise', create: () => createInitPatch('snare') },
    { buttonId: 'btn-init-perc', label: 'Init Perc', title: 'Conga Open + Wood Block percussion layer', create: () => createInitPatch('perc') },
  ],

  oneOscMode: {
    buttonId: 'btn-one-src-mode',
    apply: (ctx) => {
      ctx.onParamEdit('sourcemode', 0, { isFinal: true });
      ctx.onParamEdit('s1mute', 1, { isFinal: true });
      ctx.onParamEdit('s2mute', 0, { isFinal: true });
      ctx.onParamEdit('s2level', 0, { isFinal: true });
      ctx.setActionStatus('1-Src Mode: One mode, soloed Source 1', 'ok');
    },
  },

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const patch = createInitPatch('perc');
    patch.name = `RND ${String(randInt(100, 999))}`;
    const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

    set('sourcemode', Math.random() < 0.65 ? 0 : 1);
    set('s1mute', 1);
    set('s1wave', randInt(41, 115)); // Kick/Snare/Tom/HH/Cym/Perc/Ind ROM drum waves
    set('s1coarse', randInt(16, 32));
    set('s1fine', randInt(40, 60));
    set('s1level', randInt(82, 100));
    set('s1attack', randInt(0, 8));
    set('s1decay', randInt(28, 72));
    set('s1sustain', 0);
    set('s1release', randInt(20, 56));
    set('s1veldepth', randInt(58, 84));

    set('s2mute', 1);
    set('s2wave', Math.random() < 0.5 ? randInt(41, 115) : randInt(188, 232));
    set('s2coarse', randInt(14, 34));
    set('s2fine', randInt(35, 65));
    set('s2level', randInt(35, 80));
    set('s2delay', Math.random() < 0.3 ? randInt(2, 16) : 0);
    set('s2attack', randInt(0, 12));
    set('s2decay', randInt(20, 66));
    set('s2sustain', 0);
    set('s2release', randInt(16, 48));

    set('ams1s2', Math.random() < 0.2 ? 1 : 0);
    set('abtime', Math.random() < 0.55 ? randInt(6, 26) : 0);
    set('abdepth', randInt(36, 74));
    set('s1abendsw', 1);
    set('f1cutoff', randInt(60, 100));
    set('f1reso', randInt(0, 4));
    set('f1envdep', randInt(42, 74));
    set('f1decay', randInt(22, 60));
    set('f2cutoff', randInt(60, 100));
    set('f2reso', randInt(0, 3));

    return {
      patch,
      originLabel: `Random · ${patch.name}`,
      statusMsg: `Generated random XD-5 percussion patch (${patch.name})`,
    };
  },

  midi: {
    editThrottleMs: 28,
    groupStoreDelayMs: 110,
    groupFetchTimeoutMs: 1800,
    groupFetchDelayMs: 85,
    groupFetchRetries: 2,
    groupFetchRetryDelayMs: 220,

    sendLiveScratch: (ctx, patchObj, { label = 'Scratch', quiet = false } = {}) => {
      if (!ctx.state.midiOut) return false;
      const syx = encodePatchSysEx(patchObj, SCRATCH_SLOT, { channel: ctx.state.channel });
      const ok1 = ctx.sendRawMidi(syx, quiet ? null : `20H D-16 Scratch Dump — ${label}`);
      if (quiet && ok1) ctx.logMidi('tx', `20H D-16 Scratch (${label})`, syx);
      const pc = encodeProgramChange(ctx.state.channel, SCRATCH_SLOT);
      const ok2 = ctx.sendRawMidi(pc, quiet ? null : `Program Change -> D-16 Scratch (PC 63)`);
      return ok1 && ok2;
    },

    onLiveParamEdit: (ctx, key, value, { isFinal }) => {
      const p = PARAM_BY_KEY.get(key);
      if (!p) return;
      // Source mute bits (s14) have no 10H Parameter Send number -> send via 20H to D-16 Scratch
      if (p.paramNo === null || p.paramNo === undefined) {
        const syx = encodePatchSysEx(ctx.state.patch, SCRATCH_SLOT, { channel: ctx.state.channel });
        ctx.sendRawMidi(syx, `${p.shortName} = ${formatParamValue(p, value)} (20H D-16 Scratch)`);
        ctx.sendRawMidi(encodeProgramChange(ctx.state.channel, SCRATCH_SLOT), null);
        return;
      }
      const desc = `10H P${p.paramNo} ${p.shortName} = ${formatParamValue(p, value)}`;
      ctx.scheduleLiveEdit(
        key,
        () => encodeParamSysEx(ctx.state.channel, p, value),
        desc,
        String(value),
        isFinal
      );
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isGroupStore }) => {
      if (!ctx.state.midiOut) return false;
      const code = formatSlotCode(addr.bank, addr.patchNum);
      const syx = encodePatchSysEx(hwPatch, addr.slotIndex, { channel: ctx.state.channel });
      const prefix = isGroupStore ? 'Group Store 20H ->' : 'Store 20H ->';
      return ctx.sendRawMidi(
        syx,
        `${prefix} ${code} ${isEmpty ? '(empty/Init)' : `"${name || 'Init'}"`}`
      );
    },

    requestSingleFetch: (ctx, { bank, patchNum, slotIndex }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a From Synth port (XD-5 MIDI OUT) to Fetch', 'error');
        return;
      }
      const code = formatSlotCode(bank, patchNum);
      const idx = slotIndex ?? bank * PATCHES_PER_BANK + patchNum;
      ctx.sendRawMidi(encodeRequestPatch(idx, { channel: ctx.state.channel }), `00H Request Single ${code}`);
      ctx.setActionStatus(`Waiting for ${code} from XD-5…`);
      ctx.startPendingFetchTimer(code, 2500);
    },

    selectOnSynth: (ctx, { bank, patchNum, slotIndex }) => {
      const idx = slotIndex ?? bank * PATCHES_PER_BANK + patchNum;
      const pc = encodeProgramChange(ctx.state.channel, idx);
      ctx.sendRawMidi(pc, `Program Change -> ${formatSlotCode(bank, patchNum)} (PC ${idx})`);
      ctx.setActionStatus(`Selected ${formatSlotCode(bank, patchNum)} on XD-5 (Scratch unchanged)`, 'ok');
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.sendRawMidi(
        encodeRequestPatch(addr.slotIndex, { channel: ctx.state.channel }),
        `Group Fetch Req ${addr.code}`
      );
    },

    matchGroupFetchReply: (decoded, addr) =>
      Boolean(decoded && decoded.slotIndex === addr.slotIndex),

    extractFetchedSlot: (decoded, addr) => ({
      empty: false,
      patch: decoded.patch,
      name: decoded.patch.name || `Single ${addr.code}`,
    }),

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xf8) return false;

      if (data[0] === 0xf0) {
        const single = decodePatchSysEx(data);
        if (single) {
          const cksumNote = single.checksumOk ? '' : ' [checksum mismatch]';
          const code = formatSlotCode(single.bank, single.patchNum);
          const isScratch = single.slotIndex === SCRATCH_SLOT;
          const label = isScratch
            ? `D-16 Scratch "${single.patch.name}"${cksumNote}`
            : `Single ${code} "${single.patch.name}"${cksumNote}`;
          ctx.logMidi('rx', `Received 20H ${label}`, data);

          if (ctx.resolveGroupFetch(single)) return true;

          const origin = isScratch
            ? { kind: 'scratch', bank: null, patchNum: null, slotIndex: null, label: `Fetched D-16${single.patch.name ? ' · ' + single.patch.name : ''}` }
            : { kind: 'ram', bank: single.bank, patchNum: single.patchNum, slotIndex: single.slotIndex, label: `${code}${single.patch.name ? ' · ' + single.patch.name : ''}` };

          ctx.handleFetchedPatch({
            patch: single.patch,
            origin,
            isLiveSlot: isScratch,
            checksumOk: single.checksumOk,
            statusMsg: `Fetched ${label} into Scratch`,
          });
          return true;
        }

        const ack = decodeWriteStatusSysEx(data);
        if (ack) {
          ctx.logMidi('rx', `XD-5 ${ack.message}`, data);
          if (ack.kind === 'protect' || ack.kind === 'error' || ack.kind === 'nocard') {
            ctx.setActionStatus(ack.message, 'error');
          }
          return true;
        }

        ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
        return false;
      }

      if ((data[0] & 0xf0) === 0xc0 && data.length >= 2) {
        const ch = (data[0] & 0x0f) + 1;
        const pc = data[1] & 0x7f;
        const label =
          pc < 64
            ? `Single ${formatSlotCode(Math.floor(pc / 16), pc % 16)}`
            : pc < 80
              ? `Int Kit ${pc - 63}`
              : pc < 96
                ? `Ext Kit ${pc - 79}`
                : `PC ${pc}`;
        ctx.logMidi('rx', `Program Change Ch ${ch} -> ${label}`, data);
      }
      return false;
    },
  },

  dialogs: {
    populateStaticSelects: () => {
      dom.storeBankSelect = document.getElementById('store-bank-select');
      dom.storePatchSelect = document.getElementById('store-patch-select');
      dom.fetchBankSelect = document.getElementById('fetch-bank-select');
      dom.fetchPatchSelect = document.getElementById('fetch-patch-select');

      for (let b = 0; b < NUM_BANKS; b++) {
        const isLast = b === NUM_BANKS - 1;
        const labelStore = isLast
          ? `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, 14)})`
          : `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, 15)})`;
        const labelFetch = `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, 15)})`;

        const opt1 = document.createElement('option');
        opt1.value = String(b);
        opt1.textContent = labelStore;
        dom.storeBankSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(b);
        opt2.textContent = labelFetch;
        dom.fetchBankSelect.appendChild(opt2);
      }
      populatePatchSelectForBank(dom.storePatchSelect, 0, { includeScratch: false, selectedPatch: 0 });
      populatePatchSelectForBank(dom.fetchPatchSelect, 0, { includeScratch: true, selectedPatch: 0 });
    },
    bindDialogEvents: () => {
      dom.storeBankSelect.addEventListener('change', () => {
        const b = Number(dom.storeBankSelect.value) || 0;
        populatePatchSelectForBank(dom.storePatchSelect, b, {
          includeScratch: false,
          selectedPatch: Number(dom.storePatchSelect.value) || 0,
        });
      });
      dom.fetchBankSelect.addEventListener('change', () => {
        const b = Number(dom.fetchBankSelect.value) || 0;
        populatePatchSelectForBank(dom.fetchPatchSelect, b, {
          includeScratch: true,
          selectedPatch: Number(dom.fetchPatchSelect.value) || 0,
        });
      });
    },
    prepareStoreDialog: (ctx) => {
      const b = isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0;
      const p = isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0;
      dom.storeBankSelect.value = String(b);
      populatePatchSelectForBank(dom.storePatchSelect, b, { includeScratch: false, selectedPatch: p });
    },
    readStoreDialogTarget: () => {
      const bank = Number(dom.storeBankSelect.value) || 0;
      const maxP = bank === NUM_BANKS - 1 ? PATCHES_PER_BANK - 2 : PATCHES_PER_BANK - 1;
      const patchNum = Math.min(maxP, Number(dom.storePatchSelect.value) || 0);
      return {
        addr: {
          bank,
          patchNum,
          slotIndex: bank * PATCHES_PER_BANK + patchNum,
        },
      };
    },
    prepareFetchDialog: (ctx) => {
      const b = isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0;
      const p = isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0;
      dom.fetchBankSelect.value = String(b);
      populatePatchSelectForBank(dom.fetchPatchSelect, b, { includeScratch: true, selectedPatch: p });
    },
    readFetchDialogTarget: () => {
      const bank = Number(dom.fetchBankSelect.value) || 0;
      const patchNum = Number(dom.fetchPatchSelect.value) || 0;
      return {
        bank,
        patchNum,
        slotIndex: bank * PATCHES_PER_BANK + patchNum,
        label: formatSlotCode(bank, patchNum),
      };
    },
  },

  ui: {
    buildCustomControls: (ctx) => {
      engineCtx = ctx;
      bindCustomDom();
    },
    syncCustomControls: (ctx, active) => {
      refreshHeroPillsAndSummary(ctx, active);
    },
    onModeEnter: async (ctx, payload) => {
      if (payload && typeof payload.loadSingleSlot === 'number') {
        const slotIdx = Math.max(0, Math.min(SCRATCH_SLOT - 1, payload.loadSingleSlot));
        const bankIdx = Math.floor(slotIdx / PATCHES_PER_BANK);
        const patchNum = slotIdx % PATCHES_PER_BANK;
        const code = formatSlotCode(bankIdx, patchNum);
        const bank = ctx.state.workingBank;
        if (bank && bank.groupId === bankIdx && bank.slots?.[patchNum] && !bank.slots[patchNum].empty) {
          await ctx.selectGroupSlot(patchNum, { sendToSynth: true });
          ctx.setActionStatus(`Loaded Single ${code} from Kit ${payload.fromKitNote || ''}`.trim(), 'ok');
          return;
        }
        if (ctx.state.midiOut) {
          const req = encodeRequestPatch(slotIdx, { channel: getActiveChannel() });
          ctx.sendRawMidi(req, `00H Request Single ${code} (from Kit)`);
          ctx.startPendingFetchTimer(`Single ${code}`, 2400);
          ctx.setActionStatus(`Requested Single ${code} from XD-5…`);
          return;
        }
        ctx.setActionStatus(`Single ${code} is not in the loaded bank — switch Range or Fetch ${code}`);
        return;
      }
      if (ctx.state.midiOut) {
        const ch = getActiveChannel();
        const targetIdx =
          isWritableOrigin(ctx.state.origin) && !ctx.state.scratchDirty
            ? ctx.state.origin.slotIndex
            : SCRATCH_SLOT;
        ctx.sendRawMidi(
          encodeProgramChange(ch, targetIdx),
          `Switch XD-5 to Single ${formatSlotCode(Math.floor(targetIdx / 16), targetIdx % 16)} (PC ${targetIdx})`
        );
      }
    },
  },
};

function resolveSinglePatchName(slotIdx) {
  const bank = engineCtx?.state?.workingBank;
  if (bank) {
    const g = getGroupInfo(bank.groupId);
    const localIdx = slotIdx - g.baseSlot;
    if (localIdx >= 0 && localIdx < g.count) {
      const slot = bank.slots?.[localIdx];
      if (slot && !slot.empty) {
        return slot.name || slot.patch?.name || '';
      }
    }
  }
  return '';
}

const kitDriver = createKitDriver({ getSingleName: resolveSinglePatchName });

const app = createMultiModeEditor({
  shared: {
    meta: singleDriver.meta,
    chrome: singleDriver.chrome,
  },
  modes: [
    {
      id: 'single',
      label: 'Single',
      idPrefix: '',
      title: 'Single percussion voice synthesizer (A-1–D-15 + D-16 Scratch)',
      driver: singleDriver,
    },
    {
      id: 'kit',
      label: 'Kit',
      idPrefix: 'kit',
      title: '88-Key Drum Kit & Output Patch editor (K01–K15 + K16 Scratch)',
      driver: kitDriver,
    },
  ],
});

app.boot();
