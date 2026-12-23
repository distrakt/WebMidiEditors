import {
  PARAMETERS,
  PARAM_BY_ID,
  clampParam,
  createBasicSound,
  encodeParamCC,
  encodeSoundDumpSysEx,
  decodeSoundDumpSysEx,
  encodeSoundDumpRequest,
  encodeEnableAllMIDI,
  encodeProgramChange,
} from './max-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const {
  RAM_SLOT_MIN,
  RAM_SLOT_MAX,
  RAM_SLOT_COUNT,
  SCRATCH_RAM_SLOT,
  cloneParams,
  createEmptySlot,
  sanitizeFilename,
} = bankStoreMod;

const MAX_RANGE_INFO = { shortLabel: '80–98', label: '80–98', count: RAM_SLOT_COUNT };
const SLOT_KEYS = Array.from({ length: RAM_SLOT_COUNT }, (_, i) => RAM_SLOT_MIN + i);
const enabledMidiOutIds = new Set();
const dom = {};

function isWritableOrigin(origin) {
  return (
    origin?.kind === 'ram' &&
    typeof origin.slot === 'number' &&
    origin.slot >= RAM_SLOT_MIN &&
    origin.slot <= RAM_SLOT_MAX
  );
}

function ensureMaxMidiEnabled(ctx) {
  if (!ctx.state.midiOut) return;
  if (enabledMidiOutIds.has(ctx.state.midiOut.id)) return;
  if (ctx.sendRawMidi(encodeEnableAllMIDI(), 'Enable All MIDI Send/Receives (auto)')) {
    enabledMidiOutIds.add(ctx.state.midiOut.id);
  }
}

const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-max',
    synthName: 'MAX',
    hostSynthName: 'Sequential Circuits MAX',
    filePrefix: 'max',
    defaultGroupLabel: 'MAX Group',
    prefsStorageKey: 'sci-max-midi-editor-v1',
    defaultChannel: 3,
    logCompactThreshold: 40,
    supportsRanges: false,
    supportsStoreToRange: false,
    syxInvalidMessage: 'No valid MAX/Six-Trak SysEx patches found in file',
    auditionTooltip: 'Send directly to MAX scratch slot (#99) without altering your working group',
    sysexCopyLabel: '37-byte SysEx hex',
  },

  chrome: {
    brandBadge: 'SCI',
    brandPrefix: 'SEQUENTIAL CIRCUITS',
    brandAccent: 'MAX',
    subtitle: '6-Voice Analog Synthesizer · MIDI SysEx & CC Editor',
    midiInTitle: 'Connect to MAX MIDI OUT (for Fetch / Dump Receive)',
    midiOutTitle: 'Connect to MAX MIDI IN',
    midiChannelTitle: 'MIDI Basic Channel (MAX defaults to Channel 3 on power-up)',
    initialLedDigits: '80',
    originTitle: 'Where the current scratch patch was loaded from (uses synth slot #99 for live editing; user slots only change when you Store)',
    patchNameTitle: 'Patch name (saved in your group file; MAX hardware does not store patch names)',
    fetchBtnTitle: 'Fetch any preset (00–99) from MAX into the scratch patch, or select a hardware ROM sound',
    resendBtnTitle: 'Re-send the scratch patch to MAX (uses scratch slot #99)',
    storeToBtnTitle: 'Choose a writable user slot (80–98; #99 is used for the scratch patch)',
    extraUtilityButtons: [
      { id: 'btn-enable-midi', label: 'Enable MIDI (7E)', title: 'Tell MAX to enable live MIDI send/receive' },
    ],
    importSyxTitle: 'Import a single or multi-patch MAX .syx file into the scratch patch',
    sidebarAriaLabel: 'Patch Group Manager (Slots 80–98)',
    eyebrow: 'PATCH GROUP (80–98)',
    filenamePlaceholder: 'max-80-98.json',
    storeBankTitle: 'Store populated user slots (80–98) to MAX',
    fetchBankTitle: 'Fetch user slots 80–98 from MAX',
    exportBankSyxTitle: 'Export all 19 slots (80–98) as a .syx file',
    reservedNote: {
      text: 'Slot #99 used for scratch patch · MAX RAM clears on power-off — Save your group to disk.',
      title: 'Slot #99 is used for the scratch patch. MAX RAM (80–99) clears on power-off.',
    },
    monitor: {
      byteCountText: '37 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (MAX ID <code>08H</code> &middot; Slot <code id="sysex-slot-label">99</code>)',
    },
    storeDialog: {
      picker: '1d',
      title: 'Store Patch to MAX',
      subtitle: 'Saves to your sidebar group and optionally stores to MAX user slots (80–98).',
      slotLabel: 'Destination Slot (80–98)',
      hintHtml: 'Slot #99 is used for the scratch patch. Note: MAX RAM (80–99) is volatile and clears on power-off — Save your group file to reload later.',
    },
    fetchDialog: {
      picker: '1d',
      title: 'Fetch Preset from MAX',
      subtitle: 'Read any ROM (00–79) or User (80–99) sound from MAX MIDI OUT into Scratch.',
      slotLabel: 'Preset on MAX (00–99)',
      selectOnlyLabel: 'Select on MAX',
      selectOnlyTitle: 'Send MIDI Program Change to audition this preset on MAX without changing Scratch',
    },
    archiveBrowserSubtitle: 'Audition old patches in MAX scratch slot (#99) or pull favorites into your active patch group.',
    setupGuide: {
      title: 'Sequential Circuits MAX — MIDI Setup',
      intro: 'Quick checks for editing and storing patches on your MAX (or Six-Trak):',
      actions: [
        '<strong>MIDI Channel</strong> — set <strong>Channel</strong> in the top bar to match the voice channel on your MAX (default <code>1</code>).',
      ],
      notes: [
        '<strong>SysEx Auto-Enable</strong> — the editor automatically transmits <code>7EH</code> on connect to unlock SysEx.',
        '<strong>Volatile User RAM (#80–#98)</strong> — MAX user RAM clears on power-off, so save your Patch Group to disk (<code>.json</code>) before powering down.',
        '<strong>Borrowed Scratch Slot (#99)</strong> — live auditioning, Resend, and Compare write temporarily to slot <code>#99</code>.',
      ],
      logHint: 'MAX setup: match MIDI Channel · 7EH auto-sent · #80–#98 volatile RAM · #99 Scratch',
    },
    stashTitle: 'Archive Group & Start Fresh',
    stashSubtitle: "Saves a dated snapshot to your local Group Archive, optionally saves a backup copy to disk, and clears slots 80–98.",
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'OSCILLATOR',
          tag: 'PARAMS #02–#16',
          bodyClass: 'osc-layout',
          subpanels: [
            {
              title: 'Pitch & Waveforms',
              items: [
                { section: 'oscillator', group: 'pitch' },
                { section: 'oscillator', group: 'waves-toggles', layout: 'switches' },
                { section: 'oscillator', group: 'waves-sliders' },
                { section: 'oscillator', group: 'mod', layout: 'switches' },
              ],
            },
            {
              title: 'Oscillator Envelope',
              envSvgId: 'env-svg-osc',
              items: [{ section: 'oscillator', group: 'env' }],
            },
          ],
        },
        {
          role: 'lfo',
          title: 'LFO',
          tag: 'PARAMS #17–#19',
          subpanels: [
            {
              title: 'Low-Frequency Oscillator',
              items: [
                { section: 'lfo', group: 'main' },
                {
                  kind: 'note',
                  html: 'LFO routes via <strong>Osc Freq LFO</strong> (#05), <strong>PW LFO</strong> (#16), and <strong>Filter LFO</strong> (#29). External Mod Wheel adds to Prog Amount.',
                },
              ],
            },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER & MIXER',
          tag: 'PARAMS #20–#31',
          bodyClass: 'filter-layout',
          subpanels: [
            {
              title: 'Mixer & 24dB/Oct Low-Pass',
              items: [
                { section: 'filter', group: 'core' },
                { section: 'filter', group: 'mod', className: 'param-list compact-gap' },
              ],
            },
            {
              title: 'Filter Envelope',
              envSvgId: 'env-svg-filter',
              items: [{ section: 'filter', group: 'env' }],
            },
          ],
        },
        {
          role: 'amp',
          title: 'AMPLIFIER',
          tag: 'PARAMS #32–#36',
          subpanels: [
            {
              title: 'VCA Envelope & Output',
              envSvgId: 'env-svg-amp',
              items: [
                { section: 'amplifier', group: 'env' },
                { kind: 'divider' },
                { section: 'amplifier', group: 'output' },
              ],
            },
          ],
        },
      ],
    },
  },

  bankStore: {
    module: bankStoreMod,
    getSlotKeys: () => SLOT_KEYS,
    getSlot: (bank, s) => bank.slots[s],
    setSlot: (bank, s, slot) => { bank.slots[s] = slot; },
    makeBlankSlot: (s) => createEmptySlot(s, false),
    getSlotPatch: (slot) => slot.params,
    setSlotPatch: (slot, params) => { slot.params = params; },
    getSyxExportInfo: (bank, bytes) => {
      const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-80-98.syx`;
      return {
        filename,
        statusMessage: `Exported 19-slot SysEx group (${bytes.length} bytes) -> ${filename}`,
      };
    },
  },

  addressing: {
    ranges: null,
    getRangeInfo: () => MAX_RANGE_INFO,
    getSlotMeta: (_bank, s) => ({
      numText: String(s),
      archiveNumText: String(s),
      code: `#${s}`,
      addr: { slot: s },
    }),
    isWritableOrigin,
    formatOriginCode: (o) => `#${o.slot}`,
    formatOriginLed: (o) => {
      if (o?.kind === 'ram' && typeof o.slot === 'number') {
        return { digits: String(o.slot).padStart(2, '0'), badge: 'USR', badgeClass: 'ram' };
      }
      if (o?.kind === 'rom' && typeof o.slot === 'number') {
        return { digits: String(o.slot).padStart(2, '0'), badge: 'ROM', badgeClass: 'rom' };
      }
      return { digits: '--', badge: 'SCR', badgeClass: 'scr' };
    },
    originToAddress: (o) => ({ slot: o.slot }),
    originToGroupSlotKey: (_bank, o) => (isWritableOrigin(o) ? o.slot : null),
    addressToGroupSlotKey: (_bank, addr) =>
      addr.slot >= RAM_SLOT_MIN && addr.slot <= RAM_SLOT_MAX ? addr.slot : null,
    addressToOrigin: (addr, name) => ({
      kind: 'ram',
      slot: addr.slot,
      label: name ? `#${addr.slot} · ${name}` : `#${addr.slot}`,
    }),
    makeNonRamOrigin: (kind, label) => ({ kind, slot: null, label }),
    getDefaultInitialOrigin: (bank) => {
      const s80 = bank.slots[RAM_SLOT_MIN];
      return {
        patch: s80.params,
        patchName: s80.name || '',
        origin: {
          kind: 'ram',
          slot: RAM_SLOT_MIN,
          label: s80.name ? `#${RAM_SLOT_MIN} · ${s80.name}` : `#${RAM_SLOT_MIN}`,
        },
      };
    },
  },

  patch: {
    separateName: true,
    createDefault: () => createBasicSound('saw'),
    clone: cloneParams,
    isModified: (patch, cleanPatch, patchName, cleanPatchName) =>
      patchName !== cleanPatchName || PARAMETERS.some((p) => patch[p.id] !== cleanPatch[p.id]),
    getName: (_patch, statePatchName) => statePatchName || '',
    setName: () => {},
    encodeSingleSyx: (patch, origin, patchName) => {
      const slotNum = isWritableOrigin(origin) ? origin.slot : RAM_SLOT_MIN;
      const bytes = encodeSoundDumpSysEx(slotNum, patch);
      const suffix = patchName ? `-${sanitizeFilename(patchName)}` : '';
      return {
        bytes,
        filename: `sci-max-patch-${String(slotNum).padStart(2, '0')}${suffix}.syx`,
      };
    },
    encodePreviewSyx: (patch, origin) => {
      const targetSlot = isWritableOrigin(origin) ? origin.slot : SCRATCH_RAM_SLOT;
      return {
        bytes: encodeSoundDumpSysEx(targetSlot, patch),
        slotLabel: String(targetSlot),
      };
    },
    onSingleSyxImported: (decoded, fileName) => {
      const baseName = fileName.replace(/\.syx$/i, '').slice(0, 40);
      return {
        patch: decoded.patch,
        patchName: baseName,
        origin: { kind: 'file', slot: null, label: fileName.slice(0, 28) },
        statusMsg: `Imported ${fileName} into Scratch`,
      };
    },
  },

  params: {
    list: PARAMETERS,
    getId: (p) => p.id,
    getContainer: (p) => {
      if (p.section === 'oscillator' && p.group === 'waves') {
        const sub = p.type === 'toggle' ? 'waves-toggles' : 'waves-sliders';
        return document.querySelector(`[data-section="oscillator"][data-group="${sub}"]`);
      }
      return document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`);
    },
    getBadgeText: (p) => `#${String(p.id).padStart(2, '0')}`,
    formatValue: (p, val) => {
      if (p.formatValue) return p.formatValue(val);
      if (p.options) return p.options[val] ?? String(val);
      return String(val).padStart(2, '0');
    },
    getDefaultValue: (p, defPatch) => defPatch[p.id],
    getValue: (patch, id) => patch?.[id],
    setValue: (patch, id, rawVal) => {
      const value = clampParam(id, rawVal);
      const changed = patch[id] !== value;
      patch[id] = value;
      return { value, changed };
    },
  },

  envelopes: [
    { elementId: 'env-svg-osc', max: 15, color: '#f05a3e', getADSR: (p) => [p[8], p[9], p[10], p[11], Boolean(p[7])] },
    { elementId: 'env-svg-filter', max: 15, color: '#48b8f0', getADSR: (p) => [p[25], p[26], p[27], p[28], Boolean(p[24])] },
    { elementId: 'env-svg-amp', max: 15, color: '#2fd67b', getADSR: (p) => [p[32], p[33], p[34], p[35], false] },
  ],

  initTemplates: [
    {
      buttonId: 'btn-init-saw',
      label: 'Init Saw',
      patchName: 'Init Saw',
      title: 'Load Basic Sound #1 (Unfiltered Sawtooth) into the scratch patch',
      create: () => createBasicSound('saw'),
      statusMsg: 'Loaded Basic Sound #1 (Sawtooth) into Scratch',
    },
    {
      buttonId: 'btn-init-pulse',
      label: 'Init Pulse',
      patchName: 'Init Pulse',
      title: 'Load Basic Sound #2 (50% Pulse / Square) into the scratch patch',
      create: () => createBasicSound('pulse'),
      statusMsg: 'Loaded Basic Sound #2 (50% Pulse) into Scratch',
    },
  ],

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const p = {};
    for (const param of PARAMETERS) {
      p[param.id] = randInt(param.min, param.max);
    }
    p[2] = [12, 24, 24, 36][randInt(0, 3)];
    p[3] = Math.random() < 0.7 ? 0 : randInt(0, 6);
    if (!p[12] && !p[13] && !p[14]) p[12] = 1;
    p[15] = randInt(8, 55);
    p[20] = Math.random() < 0.8 ? randInt(0, 8) : randInt(0, 24);
    p[21] = randInt(32, 120);
    p[22] = randInt(0, 48);
    p[32] = randInt(0, 7);
    p[34] = randInt(4, 15);
    p[35] = randInt(0, 8);
    p[36] = randInt(11, 15);
    return {
      patch: p,
      patchName: 'Random Patch',
      originLabel: 'Random Patch',
      statusMsg: 'Generated random patch in Scratch',
    };
  },

  midi: {
    editThrottleMs: 15,
    groupStoreDelayMs: 45,
    groupFetchTimeoutMs: 1200,
    groupFetchDelayMs: 20,

    onLiveParamEdit: (ctx, paramId, val, { isFinal }) => {
      ensureMaxMidiEnabled(ctx);
      const p = PARAM_BY_ID.get(paramId);
      ctx.scheduleLiveEdit(
        `p:${paramId}`,
        () => encodeParamCC(ctx.state.channel, paramId, val),
        `CC #${paramId} ${p.shortName} = ${val}`,
        val,
        isFinal
      );
    },

    sendLiveScratch: (ctx, patchObj, { label = 'Scratch' } = {}) => {
      if (!ctx.state.midiOut) return false;
      ensureMaxMidiEnabled(ctx);
      const sysex = encodeSoundDumpSysEx(SCRATCH_RAM_SLOT, patchObj);
      if (!ctx.sendRawMidi(sysex, `Live Scratch Dump -> #${SCRATCH_RAM_SLOT} (${label})`)) {
        return false;
      }
      setTimeout(() => {
        if (!ctx.state.midiOut) return;
        ctx.sendRawMidi(
          encodeProgramChange(ctx.state.channel, SCRATCH_RAM_SLOT),
          `Program Change -> #${SCRATCH_RAM_SLOT} (activate Scratch)`
        );
      }, 55);
      ctx.clearEditThrottle();
      return true;
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isScratchStore, isGroupStore }) => {
      if (addr.slot < RAM_SLOT_MIN || addr.slot > RAM_SLOT_MAX) return false;
      const sysex = encodeSoundDumpSysEx(addr.slot, hwPatch);
      if (isGroupStore) {
        ctx.state.midiOut.send(sysex);
        return true;
      }
      const ok = ctx.sendRawMidi(
        sysex,
        `Store Patch -> #${addr.slot} ${isEmpty ? '(empty/Init)' : `"${name || 'Untitled'}"`}`
      );
      if (!ok) return false;
      if (isScratchStore) {
        setTimeout(() => {
          if (!ctx.state.midiOut) return;
          ctx.sendRawMidi(
            encodeProgramChange(ctx.state.channel, addr.slot),
            `Program Change -> #${addr.slot}`
          );
        }, 55);
      }
      return true;
    },

    afterGroupStore: (ctx) => {
      ctx.sendScratchLive(ctx.state.patch, { label: ctx.state.origin.label, quiet: true });
    },

    requestSingleFetch: (ctx, { preset }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (MAX MIDI OUT) to Fetch', 'error');
        return;
      }
      const pStr = String(preset).padStart(2, '0');
      if (!ctx.sendRawMidi(encodeSoundDumpRequest(preset), `SysEx Dump Request -> Preset #${pStr}`)) {
        return;
      }
      ctx.setActionStatus(`Waiting for Preset #${pStr} from MAX…`);
      ctx.startPendingFetchTimer(`Sound Dump #${pStr}`, 2500);
    },

    selectOnSynth: (ctx, { preset }) => {
      ensureMaxMidiEnabled(ctx);
      const pStr = String(preset).padStart(2, '0');
      ctx.sendRawMidi(
        encodeProgramChange(ctx.state.channel, preset),
        `Program Change -> #${pStr}`
      );
      ctx.setActionStatus(`Selected Preset #${pStr} on MAX`, 'ok');
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.state.midiOut.send(encodeSoundDumpRequest(addr.slot));
    },

    matchGroupFetchReply: (decoded, addr) => decoded.preset === addr.slot,

    extractFetchedSlot: (decoded, addr, prevSlot) => ({
      empty: false,
      patch: decoded.patch,
      name: prevSlot?.name || `MAX #${addr.slot}`,
    }),

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xF8) return false;

      if (data[0] === 0xF0) {
        const decoded = decodeSoundDumpSysEx(data);
        if (decoded) {
          const srcLabel = decoded.deviceId === 0x05 ? 'Six-Trak' : 'MAX';
          const pStr = String(decoded.preset).padStart(2, '0');
          ctx.logMidi('rx', `Received ${srcLabel} Sound Dump #${pStr} (${data.length} bytes)`, data);

          if (ctx.resolveGroupFetch(decoded)) return true;

          const isUserRam = decoded.preset >= RAM_SLOT_MIN && decoded.preset <= RAM_SLOT_MAX;
          const existingName = isUserRam
            ? ctx.state.workingBank.slots[decoded.preset]?.name || ''
            : '';
          const origin = isUserRam
            ? {
                kind: 'ram',
                slot: decoded.preset,
                label: existingName ? `#${pStr} · ${existingName}` : `${srcLabel} #${pStr}`,
              }
            : decoded.preset === SCRATCH_RAM_SLOT
              ? { kind: 'scratch', slot: null, label: `${srcLabel} Scratch #99` }
              : { kind: 'rom', slot: decoded.preset, label: `${srcLabel} ROM #${pStr}` };

          ctx.handleFetchedPatch({
            patch: decoded.patch,
            patchName: existingName || `${srcLabel} #${pStr}`,
            origin,
            isLiveSlot: decoded.preset === SCRATCH_RAM_SLOT,
            statusMsg: `Fetched Preset #${pStr} from ${srcLabel} into Scratch`,
          });
          return true;
        }
        ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
        return false;
      }

      if ((data[0] & 0xF0) === 0xC0 && data.length >= 2) {
        const p = data[1] & 0x7F;
        const ch = (data[0] & 0x0F) + 1;
        ctx.logMidi('rx', `Program Change Ch ${ch} -> #${String(p).padStart(2, '0')}`, data);
      }
      return false;
    },
  },

  dialogs: {
    populateStaticSelects: (_ctx, el) => {
      dom.storeSlotSelect = document.getElementById('store-slot-select');
      dom.fetchPresetSelect = document.getElementById('fetch-preset-select');

      for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
        const opt1 = document.createElement('option');
        opt1.value = String(s);
        opt1.textContent = `#${s}`;
        dom.storeSlotSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(s);
        opt2.textContent = `#${s}`;
        el.browserDestSlot.appendChild(opt2);
      }

      const ramGroup = document.createElement('optgroup');
      ramGroup.label = 'User (80–99)';
      for (let p = 80; p <= 99; p++) {
        const opt = document.createElement('option');
        opt.value = String(p);
        opt.textContent = p === SCRATCH_RAM_SLOT ? '99 — User (Live Scratch)' : `${p} — User`;
        ramGroup.appendChild(opt);
      }
      dom.fetchPresetSelect.appendChild(ramGroup);

      const romGroup = document.createElement('optgroup');
      romGroup.label = 'Factory ROM (00–79)';
      for (let p = 0; p <= 79; p++) {
        const opt = document.createElement('option');
        opt.value = String(p);
        opt.textContent = `${String(p).padStart(2, '0')} — ROM`;
        romGroup.appendChild(opt);
      }
      dom.fetchPresetSelect.appendChild(romGroup);
    },

    populateBrowserDest: (ctx, el) => {
      const bank = ctx.state.workingBank;
      for (const opt of dom.storeSlotSelect.options) {
        const num = Number(opt.value);
        const s = bank.slots[num];
        opt.textContent = s.name ? `#${num} · ${s.name}` : `#${num}${s.empty ? ' (empty)' : ''}`;
      }
      for (const opt of el.browserDestSlot.options) {
        const num = Number(opt.value);
        const s = bank.slots[num];
        opt.textContent = s.name ? `#${num} (${s.name})` : `#${num}`;
      }
    },

    prepareStoreDialog: (ctx, el) => {
      let defSlot = RAM_SLOT_MIN;
      if (isWritableOrigin(ctx.state.origin)) {
        defSlot = ctx.state.origin.slot;
      } else {
        for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
          if (ctx.state.workingBank.slots[s].empty) {
            defSlot = s;
            break;
          }
        }
      }
      dom.storeSlotSelect.value = String(defSlot);
      if (!ctx.state.patchName) {
        el.storeNameInput.value = ctx.state.workingBank.slots[defSlot]?.name || '';
      }
    },

    readStoreDialogTarget: () => ({ addr: { slot: Number(dom.storeSlotSelect.value) } }),

    prepareFetchDialog: (ctx) => {
      if (typeof ctx.state.origin.slot === 'number') {
        dom.fetchPresetSelect.value = String(ctx.state.origin.slot);
      }
    },

    readFetchDialogTarget: () => {
      const preset = Number(dom.fetchPresetSelect.value);
      return { preset, label: `Preset #${String(preset).padStart(2, '0')}` };
    },

    bindDialogEvents: (ctx, el) => {
      dom.storeSlotSelect.addEventListener('change', () => {
        if (!ctx.state.patchName) {
          const slotNum = Number(dom.storeSlotSelect.value);
          el.storeNameInput.value = ctx.state.workingBank.slots[slotNum]?.name || '';
        }
      });
    },
  },

  ui: {
    bindCustomEvents: (ctx) => {
      dom.btnEnableMidi = document.getElementById('btn-enable-midi');
      dom.btnEnableMidi.addEventListener('click', () => {
        if (!ctx.ensureMidiOut()) return;
        if (ctx.sendRawMidi(encodeEnableAllMIDI(), 'Enable All MIDI Send/Receives (F0 01 7E F7)')) {
          enabledMidiOutIds.add(ctx.state.midiOut.id);
          ctx.setActionStatus('Sent Enable All MIDI (7E) to MAX', 'ok');
        }
      });
    },
  },
});

engine.boot();
