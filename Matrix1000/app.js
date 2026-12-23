import {
  OPCODE_SINGLE_PATCH,
  OPCODE_EDIT_BUFFER,
  MOD_SOURCES,
  MOD_DESTINATIONS,
  PARAMETERS,
  PARAM_BY_BYTE,
  clampParam,
  createInitPatch,
  clonePatch,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeParamEdit,
  encodeModEdit,
  encodeSetBank,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeProgramChange,
} from './matrix1000-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const { GROUP_SIZE, RAM_GROUPS, getGroupInfo, slotToHardwareAddress, createEmptySlot } = bankStoreMod;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const formatPatch3 = (bank, num) => String(bank * 100 + num).padStart(3, '0');

let pendingFetchBank = 0;
const modUpdaters = [];
const dom = {};

function isWritableOrigin(origin) {
  return (
    origin?.kind === 'ram' &&
    typeof origin.bank === 'number' &&
    origin.bank >= 0 &&
    origin.bank <= 1 &&
    typeof origin.patchNum === 'number' &&
    origin.patchNum >= 0 &&
    origin.patchNum <= 99
  );
}

function findGroupSlotIndex(bank, hwBank, patchNum) {
  if (!bank) return -1;
  const g = getGroupInfo(bank.groupId);
  if (hwBank === g.bank && patchNum >= g.start && patchNum < g.start + GROUP_SIZE) {
    return patchNum - g.start;
  }
  return -1;
}

function updateModCountBadge(patch) {
  const count = patch.mods.filter((m) => m.src > 0 && m.dst > 0 && m.amt !== 0).length;
  dom.modActiveCount.textContent = `${count} active mod ${count === 1 ? 'bus' : 'buses'}`;
}

function buildModMatrixControls(ctx) {
  dom.modActiveCount = document.getElementById('mod-active-count');
  dom.modMatrixRows = document.getElementById('mod-matrix-rows');
  dom.modMatrixRows.innerHTML = '';

  for (let path = 0; path < 10; path++) {
    const row = document.createElement('div');
    row.className = 'mod-bus-row';

    const num = document.createElement('span');
    num.className = 'mod-bus-num';
    num.textContent = `M${path}`;

    const srcSel = document.createElement('select');
    srcSel.setAttribute('aria-label', `Mod Bus ${path} Source`);
    MOD_SOURCES.forEach((name, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${String(idx).padStart(2, '0')} ${name}`;
      srcSel.appendChild(opt);
    });

    const amtCell = document.createElement('div');
    amtCell.className = 'mod-amt-cell';
    const amtSlider = document.createElement('input');
    amtSlider.type = 'range';
    amtSlider.className = 'max-slider';
    amtSlider.min = '-63';
    amtSlider.max = '63';
    amtSlider.step = '1';
    const amtVal = document.createElement('span');
    amtVal.className = 'param-value';
    amtCell.append(amtSlider, amtVal);

    const dstSel = document.createElement('select');
    dstSel.setAttribute('aria-label', `Mod Bus ${path} Destination`);
    MOD_DESTINATIONS.forEach((name, idx) => {
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${String(idx).padStart(2, '0')} ${name}`;
      dstSel.appendChild(opt);
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-mini';
    clearBtn.textContent = '×';
    clearBtn.title = `Clear Mod Bus ${path}`;

    const syncBus = (mod) => {
      srcSel.value = String(mod.src);
      dstSel.value = String(mod.dst);
      amtSlider.value = String(mod.amt);
      amtSlider.style.setProperty('--pct', `${((mod.amt + 63) / 126) * 100}%`);
      amtVal.textContent = mod.amt > 0 ? `+${mod.amt}` : String(mod.amt);
      row.classList.toggle('active', mod.src > 0 && mod.dst > 0 && mod.amt !== 0);
    };

    const onModChange = (mod, isFinal) => {
      if (ctx.state.comparingOriginal) {
        syncBus(ctx.displayedPatch().mods[path]);
        return;
      }
      const cur = ctx.state.patch.mods[path];
      const changed = cur.src !== mod.src || cur.amt !== mod.amt || cur.dst !== mod.dst;
      ctx.state.patch.mods[path] = { ...mod };
      syncBus(mod);
      updateModCountBadge(ctx.state.patch);
      ctx.refreshSysExPreview();

      if (changed) ctx.markScratchChanged();
      if (ctx.state.midiOut && (changed || isFinal)) {
        const keyVal = `${mod.src}:${mod.amt}:${mod.dst}`;
        ctx.scheduleLiveEdit(
          `m:${path}`,
          () => encodeModEdit(path, mod.src, mod.amt, mod.dst),
          `Mod M${path}: ${MOD_SOURCES[mod.src]} (${mod.amt}) -> ${MOD_DESTINATIONS[mod.dst]}`,
          keyVal,
          isFinal
        );
      }
    };

    const emitChange = (isFinal) =>
      onModChange(
        { src: Number(srcSel.value), amt: Number(amtSlider.value), dst: Number(dstSel.value) },
        isFinal
      );

    srcSel.addEventListener('change', () => { emitChange(true); srcSel.blur(); });
    dstSel.addEventListener('change', () => { emitChange(true); dstSel.blur(); });
    amtSlider.addEventListener('input', () => emitChange(false));
    amtSlider.addEventListener('change', () => emitChange(true));
    amtSlider.addEventListener('dblclick', () => { amtSlider.value = '0'; emitChange(true); });
    clearBtn.addEventListener('click', () => onModChange({ src: 0, amt: 0, dst: 0 }, true));

    row.append(num, srcSel, amtCell, dstSel, clearBtn);
    dom.modMatrixRows.appendChild(row);
    modUpdaters[path] = syncBus;
  }
}

const SLOT_KEYS = Array.from({ length: GROUP_SIZE }, (_, i) => i);

const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-matrix1000',
    synthName: 'Matrix-1000',
    hostSynthName: 'Oberheim Matrix-1000',
    filePrefix: 'matrix1000',
    defaultGroupLabel: 'Matrix Group',
    prefsStorageKey: 'oberheim-m1000-editor-prefs-v1',
    defaultChannel: 1,
    logCompactThreshold: 16,
    nameInputId: 'hw-name-input',
    syxInvalidMessage: 'No valid 275-byte Matrix-1000 / Matrix-6 SysEx patches found',
    auditionTooltip:
      'Send directly to Matrix-1000 Edit Buffer (0DH) without modifying user slots or your working group',
    sysexCopyLabel: '275-byte SysEx hex',
    groupStoreSuccessNote: ' (ensure Memory Protect is OFF)',
  },

  chrome: {
    brandBadge: 'M1K',
    brandPrefix: 'OBERHEIM',
    brandAccent: 'MATRIX-1000',
    subtitle: '6-Voice Analog Synthesizer · Web MIDI Voice & Patch Group Editor',
    midiInTitle: 'Connect to Matrix-1000 MIDI OUT (for Fetch)',
    midiOutTitle: 'Connect to Matrix-1000 MIDI IN',
    midiChannelTitle: 'MIDI Basic Channel (Matrix-1000 defaults to Channel 1 / OMNI)',
    initialLedDigits: '000',
    patchNameTitle: 'Patch name (saved in your group file; Matrix-1000 hardware does not store patch names)',
    fetchBtnTitle: "Fetch any patch (000–999) or Matrix-1000's live edit buffer into the scratch patch",
    resendBtnTitle: "Re-send the scratch patch to Matrix-1000's live edit buffer",
    storeToBtnTitle: 'Choose any writable user slot (000–199) to save or store the scratch patch',
    importSyxTitle: 'Import a single or multi-patch Matrix-1000/6 .syx file into the scratch patch',
    sidebarAriaLabel: '20-Slot Patch Group Manager',
    eyebrow: 'PATCH GROUP (20 SLOTS)',
    filenamePlaceholder: 'matrix1000-000-019.json',
    rangeSelectTitle: 'Switch to a Matrix-1000 user range (000–199) and fetch its patches',
    storeBankTitle: 'Store populated slots to the current range on Matrix-1000 (Option-click to Store Group To… a different range; Memory Protect must be OFF)',
    fetchBankTitle: 'Fetch all 20 slots in the current range from Matrix-1000',
    exportBankSyxTitle: 'Export all 20 slots in this group as a .syx file',
    monitor: {
      byteCountText: '275 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (Edit Buffer <code>0DH</code> &middot; Checksum <code id="sysex-checksum">--</code>)',
    },
    storeDialog: {
      title: 'Store Patch to Matrix-1000',
      subtitle: 'Writes to Matrix-1000 user slots (000–199) and updates the sidebar if inside your active 20-slot group.',
      bankLabel: 'User Bank (0–1)',
      bankOptions: [
        { value: '0', label: 'Bank 0 (000–099)' },
        { value: '1', label: 'Bank 1 (100–199)' },
      ],
      patchLabel: 'Patch (00–99)',
      hintHtml: 'Matrix-1000 hardware does not retain patch names — names are kept in your group file. Ensure <strong>Memory Protect (Ext. Funct. #6)</strong> is OFF to store to hardware.',
    },
    storeGroupDialog: {
      subtitle: 'Write all 20 slots in this patch group to any Matrix-1000 user range (000–199).',
      hintHtml: 'Overwrites the chosen 20-slot range on Matrix-1000. Ensure <strong>Memory Protect (Ext. Funct. #6)</strong> is OFF.',
    },
    fetchDialog: {
      title: 'Fetch from Matrix-1000',
      subtitle: 'Read any preset (000–999) or the live Edit Buffer into Scratch.',
      bankLabel: 'Bank (0–9)',
      patchLabel: 'Patch (00–99)',
      selectOnlyLabel: 'Select on M-1000',
      selectOnlyTitle: 'Select this Bank & Patch on Matrix-1000 without changing Scratch',
      editBufTitle: 'Request current active Edit Buffer (04H type=4)',
    },
    archiveBrowserSubtitle: 'Audition old patches straight into the Matrix-1000 Edit Buffer (0DH) or pull favorites into your active 20-slot patch group.',
    setupGuide: {
      title: 'Oberheim Matrix-1000 — Front-Panel Setup',
      intro: 'Check these settings on your Matrix-1000 before storing patches:',
      actions: [
        '<strong>Memory Protect = OFF</strong> — required to store patches into User Banks <code>0–1</code> (<code>#000–#199</code>).',
        '<strong>MIDI Channel</strong> — set <strong>Channel</strong> in the top bar to match your Matrix-1000 (or leave the synth in Omni mode).',
      ],
      notes: [
        '<strong>User vs. ROM Banks</strong> — Banks <code>0–1</code> (<code>#000–#199</code>) are user-writable; Banks <code>2–9</code> (<code>#200–#999</code>) are read-only ROM.',
      ],
      logHint: 'Matrix-1000 setup: Memory Protect = OFF for Bank 0–1 stores · match MIDI Channel',
    },
    stashTitle: 'Archive Group & Start Fresh 20',
    stashSubtitle: 'Saves a dated snapshot to your local Group Archive, optionally saves a backup copy to disk, and starts a fresh 20-slot patch group.',
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'OSCILLATORS (DCO 1 & DCO 2)',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-osc-mode',
            label: '1-Osc Mode',
            title: 'Set Osc Mix full left / DCO 1 only (hw 63) for simple MAX-style single-oscillator editing',
          },
          subpanels: [
            { title: 'DCO 1', items: [{ section: 'osc', group: 'dco1' }] },
            { title: 'DCO 2 & Noise', items: [{ section: 'osc', group: 'dco2' }] },
            { title: 'Mix, Sync, Glide & Voicing', span: true, items: [{ section: 'osc', group: 'mix', layout: 'grid2' }] },
          ],
        },
        {
          role: 'lfo',
          title: 'LFOs & QUICK MOD',
          tag: 'VIBRATO & PWM',
          subpanels: [
            { title: 'LFO 1 → Pitch', items: [{ section: 'lfo', group: 'lfo1' }] },
            { title: 'LFO 2 → Pulse Width', items: [{ section: 'lfo', group: 'lfo2' }] },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER & FILTER ENV (ENV 1)',
          tag: '24dB/OCT CURTIS VCF',
          bodyClass: 'filter-layout',
          subpanels: [
            { title: 'Low-Pass Filter & FM', items: [{ section: 'filter', group: 'core' }] },
            { title: 'Filter Envelope (Env 1)', envSvgId: 'env-svg-env1', items: [{ section: 'filter', group: 'env1' }] },
          ],
        },
        {
          role: 'amp',
          title: 'AMPLIFIER (VCA & ENV 2)',
          tag: 'DYNAMICS & LEVEL',
          subpanels: [
            {
              title: 'Amp Envelope (Env 2)',
              envSvgId: 'env-svg-env2',
              items: [
                { section: 'amp', group: 'env2' },
                { kind: 'divider' },
                { section: 'amp', group: 'output' },
              ],
            },
          ],
        },
      ],
      deepDive: {
        summary: 'Deep Dive — 10-Bus Mod Matrix, Env 3, Ramps, Tracking Gen & All Hardware Parameters',
        badgeId: 'mod-active-count',
        badgeInitial: '0 active mod buses',
        tabs: [
          {
            id: 'modmatrix',
            label: 'Mod Matrix (10 Buses)',
            blocks: [
              {
                kind: 'table',
                headerClass: 'mod-matrix-header',
                columns: ['Path', 'Source', 'Amount (−63 .. +63)', 'Destination', ''],
                rowsId: 'mod-matrix-rows',
                rowsClass: 'mod-matrix-rows',
              },
            ],
          },
          {
            id: 'deep-env',
            label: 'Env 3 & Env Modes',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Envelope 3 (Assignable / VCF FM)', envSvgId: 'env-svg-env3', items: [{ section: 'deep-env', group: 'env3' }] },
              { title: 'Env 1 & Env 2 Advanced (Delay, Amp, Velocity, Trigger)', items: [{ section: 'deep-env', group: 'env12' }] },
            ],
          },
          {
            id: 'deep-lfo',
            label: 'LFO Details & Ramps',
            gridClass: 'deep-grid-3',
            subpanels: [
              { title: 'LFO 1 Advanced', items: [{ section: 'deep-lfo', group: 'lfo1' }] },
              { title: 'LFO 2 Advanced', items: [{ section: 'deep-lfo', group: 'lfo2' }] },
              { title: 'Ramp 1 & Ramp 2', items: [{ section: 'deep-lfo', group: 'ramps' }] },
            ],
          },
          {
            id: 'deep-extra',
            label: 'Tracking Gen & Routing',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: '5-Point Tracking Generator', items: [{ section: 'deep-extra', group: 'track' }] },
              { title: 'Fixed Modulations, Click, Lag & Pressure', items: [{ section: 'deep-extra', group: 'routing' }] },
            ],
          },
        ],
      },
    },
  },

  bankStore: {
    module: bankStoreMod,
    getSlotKeys: () => SLOT_KEYS,
    getSlot: (bank, i) => bank.slots[i],
    setSlot: (bank, i, slot) => { bank.slots[i] = slot; },
    makeBlankSlot: (i) => createEmptySlot(i, null),
    getSlotPatch: (slot) => slot.patch,
    setSlotPatch: (slot, patch) => { slot.patch = patch; },
    getSyxExportInfo: (bank, bytes) => {
      const g = getGroupInfo(bank.groupId);
      const rangeTag = `${formatPatch3(g.bank, g.start)}-${formatPatch3(g.bank, g.start + 19)}`;
      const filename = `${bankStoreMod.sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${rangeTag}.syx`;
      return {
        filename,
        statusMessage: `Exported 20-slot SysEx (${bytes.length} bytes) -> ${filename}`,
      };
    },
  },

  addressing: {
    ranges: RAM_GROUPS,
    getRangeInfo: (bank) => getGroupInfo(bank?.groupId ?? 0),
    getSlotMeta: (bank, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      return {
        numText: fullStr,
        archiveNumText: String(i + 1).padStart(2, '0'),
        code: `#${fullStr}`,
        addr,
      };
    },
    isWritableOrigin,
    formatOriginCode: (o) => `#${formatPatch3(o.bank, o.patchNum)}`,
    formatOriginLed: (o) => {
      if (o?.kind === 'ram' && typeof o.bank === 'number' && typeof o.patchNum === 'number') {
        return { digits: formatPatch3(o.bank, o.patchNum), badge: 'USR', badgeClass: 'ram' };
      }
      if (o?.kind === 'rom' && typeof o.bank === 'number' && typeof o.patchNum === 'number') {
        return { digits: formatPatch3(o.bank, o.patchNum), badge: 'ROM', badgeClass: 'rom' };
      }
      return { digits: '---', badge: 'SCR', badgeClass: 'scr' };
    },
    originToAddress: (o) => ({ bank: o.bank, patchNum: o.patchNum }),
    originToGroupSlotKey: (bank, o) => {
      const idx = findGroupSlotIndex(bank, o.bank, o.patchNum);
      return idx >= 0 ? idx : null;
    },
    addressToGroupSlotKey: (bank, addr) => {
      const idx = findGroupSlotIndex(bank, addr.bank, addr.patchNum);
      return idx >= 0 ? idx : null;
    },
    addressToOrigin: (addr, name) => {
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      return {
        kind: 'ram',
        bank: addr.bank,
        patchNum: addr.patchNum,
        label: name ? `#${fullStr} · ${name}` : `#${fullStr}`,
      };
    },
    makeNonRamOrigin: (kind, label) => ({ kind, bank: null, patchNum: null, label }),
    getDefaultInitialOrigin: (bank) => {
      const addr = slotToHardwareAddress(bank.groupId, 0);
      const s0 = bank.slots[0];
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      const name = s0.name || s0.patch.name;
      return {
        patch: s0.patch,
        origin: {
          kind: 'ram',
          bank: addr.bank,
          patchNum: addr.patchNum,
          label: name ? `#${fullStr} · ${name}` : `#${fullStr}`,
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
    encodeSingleSyx: (patch, origin) => {
      const num = isWritableOrigin(origin) ? origin.patchNum : 0;
      const bank = isWritableOrigin(origin) ? origin.bank : 0;
      const bytes = encodePatchSysEx(patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: num });
      const slug = bankStoreMod.sanitizeFilename(patch.name || 'patch');
      return { bytes, filename: `m1000-${formatPatch3(bank, num)}-${slug}.syx` };
    },
    encodePreviewSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, { opcode: OPCODE_EDIT_BUFFER });
      return {
        bytes,
        checksumText: `${bytes[273].toString(16).toUpperCase().padStart(2, '0')}H`,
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
          label: `${fileName.slice(0, 22)}${p.name ? ' · ' + p.name : ''}`,
        },
        statusMsg: `Imported "${p.name || fileName}" into Scratch`,
      };
    },
  },

  params: {
    list: PARAMETERS,
    getId: (p) => p.byte,
    getDomId: (p) => `param-b${p.byte}`,
    getBadgeText: (p) => `#${String(p.param).padStart(2, '0')}`,
    formatValue: (p, val) => {
      if (p.formatValue) return p.formatValue(val);
      if (p.options) return p.options[val] ?? String(val);
      return String(val).padStart(2, '0');
    },
    getDefaultValue: (p, defPatch) => defPatch.params[p.byte],
    getValue: (patch, byteIdx) => patch?.params?.[byteIdx],
    setValue: (patch, byteIdx, rawVal) => {
      const def = PARAM_BY_BYTE.get(byteIdx);
      if (!def) return null;
      const value = clampParam(def, rawVal);
      const changed = patch.params[byteIdx] !== value;
      patch.params[byteIdx] = value;
      return { value, changed };
    },
  },

  envelopes: [
    { elementId: 'env-svg-env1', max: 63, color: '#48b8f0', getADSR: (p) => [p.params[51], p.params[52], p.params[53], p.params[54]] },
    { elementId: 'env-svg-env2', max: 63, color: '#2fd67b', getADSR: (p) => [p.params[60], p.params[61], p.params[62], p.params[63]] },
    { elementId: 'env-svg-env3', max: 63, color: '#ff9f24', getADSR: (p) => [p.params[69], p.params[70], p.params[71], p.params[72]] },
  ],

  initTemplates: [
    {
      buttonId: 'btn-init-saw',
      buttonLabel: 'Init 1-Osc Saw',
      label: 'Init 1-Osc Saw',
      title: 'MAX-style single-oscillator Sawtooth init (Mix = DCO 1 only)',
      create: () => createInitPatch('saw'),
    },
    {
      buttonId: 'btn-init-brass',
      buttonLabel: 'Init Brass',
      label: 'Init 2-Osc Brass',
      title: 'Detuned 2-oscillator Oberheim Brass template',
      create: () => createInitPatch('brass'),
    },
    {
      buttonId: 'btn-init-pad',
      buttonLabel: 'Init PWM Pad',
      label: 'Init PWM Pad',
      title: 'Lush dual-PWM Pad template',
      create: () => createInitPatch('pad'),
    },
  ],

  oneOscMode: {
    buttonId: 'btn-one-osc-mode',
    apply: (ctx) => {
      ctx.onParamEdit(20, 63, { isFinal: true });
      if (ctx.state.patch.params[13] === 0) ctx.onParamEdit(13, 2, { isFinal: true });
      ctx.setActionStatus('1-Osc Mode: Mix = DCO 1 only (hw 63)', 'ok');
    },
  },

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const patch = createInitPatch('saw');
    patch.name = `RND ${String(randInt(100, 999))}`;
    const p = patch.params;
    p[9] = [12, 24, 24, 36][randInt(0, 3)];
    p[10] = randInt(0, 48);
    p[11] = randInt(12, 52);
    p[13] = [1, 2, 2, 3][randInt(0, 3)];
    p[14] = [12, 24, 24, 31, 36][randInt(0, 4)];
    p[15] = randInt(0, 48);
    p[16] = randInt(12, 52);
    p[18] = [1, 2, 2, 3, 6][randInt(0, 4)];
    p[19] = randInt(-10, 10);
    p[20] = Math.random() < 0.35 ? 63 : randInt(18, 46);
    p[25] = Math.random() < 0.8 ? 0 : randInt(1, 2);
    p[32] = Math.random() < 0.7 ? 0 : randInt(4, 28);
    p[26] = randInt(28, 108);
    p[27] = randInt(0, 44);
    p[30] = Math.random() < 0.55 ? 0 : randInt(4, 36);
    p[90] = randInt(-20, 56);
    p[51] = randInt(0, 24);
    p[52] = randInt(8, 44);
    p[53] = randInt(0, 48);
    p[54] = randInt(6, 36);
    p[60] = randInt(0, 18);
    p[61] = randInt(10, 44);
    p[62] = randInt(24, 63);
    p[63] = randInt(8, 36);
    p[35] = randInt(12, 46);
    p[86] = Math.random() < 0.6 ? 0 : randInt(-8, 8);
    p[88] = p[86];
    p[42] = randInt(8, 34);
    p[87] = Math.random() < 0.5 ? 0 : randInt(-30, 30);
    p[89] = -p[87];
    p[92] = randInt(0, 32);
    return {
      patch,
      originLabel: `Random · ${patch.name}`,
      statusMsg: `Generated musical random patch "${patch.name}"`,
    };
  },

  midi: {
    editThrottleMs: 35,
    groupStoreDelayMs: 120,
    groupFetchTimeoutMs: 1500,
    groupFetchDelayMs: 30,

    onLiveParamEdit: (ctx, byteIdx, val, { isFinal }) => {
      const def = PARAM_BY_BYTE.get(byteIdx);
      if (!def) return;
      ctx.scheduleLiveEdit(
        `p:${def.param}`,
        () => encodeParamEdit(def.param, val),
        `Param #${def.param} ${def.shortName} = ${val}`,
        val,
        isFinal
      );
    },

    sendLiveScratch: (ctx, patchObj, { label = '', quiet = false } = {}) => {
      if (!ctx.state.midiOut) {
        if (!quiet) ctx.ensureMidiOut();
        return false;
      }
      const sysex = encodePatchSysEx(patchObj, { opcode: OPCODE_EDIT_BUFFER });
      const desc = label
        ? `SysEx Edit Buffer (0DH) — ${label}`
        : `SysEx Edit Buffer (0DH) "${patchObj.name || 'UNTITLED'}"`;
      if (!ctx.sendRawMidi(sysex, desc)) return false;
      ctx.clearEditThrottle();
      if (!quiet) ctx.setActionStatus(`Sent "${patchObj.name || 'patch'}" to Matrix-1000 Edit Buffer`, 'ok');
      return true;
    },

    prepareGroupStore: async (ctx, rangeInfo) => {
      ctx.state.midiOut.send(encodeSetBank(rangeInfo.bank));
      await sleep(45);
    },

    storeSlotToHardware: async (ctx, addr, hwPatch, { name, isEmpty, isScratchStore, isGroupStore }) => {
      if (addr.bank < 0 || addr.bank > 1 || addr.patchNum < 0 || addr.patchNum > 99) return false;
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      if (!isGroupStore) {
        ctx.sendRawMidi(encodeSetBank(addr.bank), `Set Bank ${addr.bank}`);
        await sleep(45);
      }
      const sysex = encodePatchSysEx(hwPatch, { opcode: OPCODE_SINGLE_PATCH, patchNum: addr.patchNum });
      if (isGroupStore) {
        ctx.state.midiOut.send(sysex);
        return true;
      }
      const ok = ctx.sendRawMidi(
        sysex,
        `Store Patch -> #${fullStr} ${isEmpty ? '(empty/Init)' : `"${name || 'UNTITLED'}"`}`
      );
      if (!ok) return false;
      await sleep(50);
      if (isScratchStore) {
        ctx.sendRawMidi(encodeProgramChange(ctx.state.channel, addr.patchNum), `Program Change -> #${fullStr}`);
      } else {
        ctx.sendScratchLive(ctx.state.patch, { label: ctx.state.origin.label, quiet: true });
      }
      return true;
    },

    afterGroupStore: (ctx) => {
      ctx.sendScratchLive(ctx.state.patch, { label: ctx.state.origin.label, quiet: true });
    },

    requestSingleFetch: async (ctx, { bank, patchNum }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch', 'error');
        return;
      }
      pendingFetchBank = bank;
      const fullStr = formatPatch3(bank, patchNum);
      ctx.sendRawMidi(encodeSetBank(bank), `Set Bank ${bank}`);
      await sleep(40);
      ctx.sendRawMidi(encodeRequestPatch(patchNum), `Request Patch #${fullStr}`);
      ctx.setActionStatus(`Waiting for Patch #${fullStr} from Matrix-1000…`);
      ctx.startPendingFetchTimer(`Patch #${fullStr}`, 2500);
    },

    requestEditBufferFetch: (ctx) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch Edit Buffer', 'error');
        return;
      }
      ctx.sendRawMidi(encodeRequestEditBuffer(), 'Request Edit Buffer (04H type=4)');
      ctx.setActionStatus('Waiting for Edit Buffer from Matrix-1000…');
      ctx.startPendingFetchTimer('Edit Buffer', 2500);
    },

    selectOnSynth: async (ctx, { bank, patchNum }) => {
      ctx.sendRawMidi(encodeSetBank(bank), `Set Bank ${bank}`);
      await sleep(35);
      ctx.sendRawMidi(encodeProgramChange(ctx.state.channel, patchNum), `Program Change -> #${formatPatch3(bank, patchNum)}`);
      ctx.setActionStatus(`Selected #${formatPatch3(bank, patchNum)} on Matrix-1000`, 'ok');
    },

    prepareGroupFetch: async (ctx, rangeInfo) => {
      pendingFetchBank = rangeInfo.bank;
      ctx.state.midiOut.send(encodeSetBank(rangeInfo.bank));
      await sleep(45);
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.state.midiOut.send(encodeRequestPatch(addr.patchNum));
    },

    matchGroupFetchReply: (decoded, addr) => !decoded.isEditBuffer && decoded.patchNum === addr.patchNum,

    extractFetchedSlot: (decoded, addr, prevSlot) => {
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      const name = decoded.patch.name || prevSlot?.name || `Patch ${fullStr}`;
      return { empty: false, patch: decoded.patch, name };
    },

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xF8) return false;

      if (data[0] === 0xF0) {
        const decoded = decodePatchSysEx(data);
        if (decoded) {
          const cksumNote = decoded.checksumOk ? '' : ' [checksum mismatch]';
          const bank = pendingFetchBank;
          const fullStr = formatPatch3(bank, decoded.patchNum);
          const label = decoded.isEditBuffer
            ? `Edit Buffer "${decoded.patch.name}"${cksumNote}`
            : `Patch #${fullStr} "${decoded.patch.name}"${cksumNote}`;
          ctx.logMidi('rx', `Received ${label}`, data);

          if (ctx.resolveGroupFetch(decoded)) return true;

          let resolvedName = decoded.patch.name;
          if (!decoded.isEditBuffer && bank <= 1 && !resolvedName) {
            const localIdx = findGroupSlotIndex(ctx.state.workingBank, bank, decoded.patchNum);
            if (localIdx >= 0 && ctx.state.workingBank.slots[localIdx]?.name) {
              resolvedName = ctx.state.workingBank.slots[localIdx].name;
              decoded.patch.name = resolvedName;
            }
          }

          const origin = decoded.isEditBuffer
            ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${resolvedName ? ' · ' + resolvedName : ''}` }
            : bank <= 1
              ? { kind: 'ram', bank, patchNum: decoded.patchNum, label: `#${fullStr}${resolvedName ? ' · ' + resolvedName : ''}` }
              : { kind: 'rom', bank, patchNum: decoded.patchNum, label: `ROM #${fullStr}${resolvedName ? ' · ' + resolvedName : ''}` };

          ctx.handleFetchedPatch({
            patch: decoded.patch,
            origin,
            isLiveSlot: decoded.isEditBuffer,
            checksumOk: decoded.checksumOk,
            statusMsg: `Fetched ${label} into Scratch`,
          });
          return true;
        }
        ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
        return false;
      }

      if ((data[0] & 0xF0) === 0xC0 && data.length >= 2) {
        const p = data[1] & 0x7F;
        const ch = (data[0] & 0x0F) + 1;
        ctx.logMidi('rx', `Program Change Ch ${ch} -> ${String(p).padStart(2, '0')}`, data);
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

      for (let b = 0; b <= 9; b++) {
        const opt = document.createElement('option');
        opt.value = String(b);
        opt.textContent = b <= 1 ? `Bank ${b} (User ${b}00–${b}99)` : `Bank ${b} (ROM ${b}00–${b}99)`;
        dom.fetchBankSelect.appendChild(opt);
      }
      for (let p = 0; p <= 99; p++) {
        const str = String(p).padStart(2, '0');
        const opt1 = document.createElement('option');
        opt1.value = String(p);
        opt1.textContent = str;
        dom.storePatchSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(p);
        opt2.textContent = str;
        dom.fetchPatchSelect.appendChild(opt2);
      }
    },
    prepareStoreDialog: (ctx) => {
      let defBank = 0;
      let defNum = 0;
      if (isWritableOrigin(ctx.state.origin)) {
        defBank = ctx.state.origin.bank;
        defNum = ctx.state.origin.patchNum;
      } else {
        const emptyIdx = ctx.state.workingBank.slots.findIndex((s) => s.empty);
        const addr = slotToHardwareAddress(ctx.state.workingBank.groupId, emptyIdx >= 0 ? emptyIdx : 0);
        defBank = addr.bank;
        defNum = addr.patchNum;
      }
      dom.storeBankSelect.value = String(defBank);
      dom.storePatchSelect.value = String(defNum);
    },
    readStoreDialogTarget: () => ({
      addr: { bank: Number(dom.storeBankSelect.value), patchNum: Number(dom.storePatchSelect.value) },
    }),
    prepareFetchDialog: (ctx) => {
      if (typeof ctx.state.origin.bank === 'number') dom.fetchBankSelect.value = String(ctx.state.origin.bank);
      if (typeof ctx.state.origin.patchNum === 'number') dom.fetchPatchSelect.value = String(ctx.state.origin.patchNum);
    },
    readFetchDialogTarget: () => {
      const bank = Number(dom.fetchBankSelect.value);
      const patchNum = Number(dom.fetchPatchSelect.value);
      return { bank, patchNum, label: `Patch #${formatPatch3(bank, patchNum)}` };
    },
  },

  ui: {
    buildCustomControls: buildModMatrixControls,
    syncCustomControls: (_ctx, displayedPatch) => {
      displayedPatch.mods.forEach((m, i) => {
        if (modUpdaters[i]) modUpdaters[i](m);
      });
      updateModCountBadge(displayedPatch);
    },
  },
});

engine.boot();
