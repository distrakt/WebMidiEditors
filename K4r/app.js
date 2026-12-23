import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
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
} from './k4r-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const { GROUP_SIZE, RAM_GROUPS, getGroupInfo, slotToHardwareAddress, createEmptySlot, sanitizeFilename } =
  bankStoreMod;

const SLOT_KEYS = Array.from({ length: GROUP_SIZE }, (_, i) => i);

const dom = {};
let engineCtx = null;

function bindCustomDom() {
  dom.pillsS1 = document.getElementById('pills-s1');
  dom.pillsS2 = document.getElementById('pills-s2');
  dom.pillsDca1 = document.getElementById('pills-dca1');
  dom.pillsDca2 = document.getElementById('pills-dca2');
  dom.pillsVib = document.getElementById('pills-vib');
  dom.pillsLfo = document.getElementById('pills-lfo');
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
    typeof origin.bank === 'number' &&
    origin.bank >= 0 &&
    origin.bank < NUM_BANKS &&
    typeof origin.patchNum === 'number' &&
    origin.patchNum >= 0 &&
    origin.patchNum < PATCHES_PER_BANK
  );
}

function findGroupSlotIndex(bank, hwBank, patchNum) {
  if (!bank) return -1;
  const g = getGroupInfo(bank.groupId);
  if (hwBank !== g.bank) return -1;
  const idx = patchNum - g.start;
  return idx >= 0 && idx < GROUP_SIZE ? idx : -1;
}

function formatParamValue(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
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

function hasSourceExtraMods(gv, n) {
  return (
    gv(`s${n}lvlprs`) !== 50 ||
    gv(`s${n}lvlks`) !== 50 ||
    gv(`s${n}tmvelon`) !== 50 ||
    gv(`s${n}tmveloff`) !== 50 ||
    gv(`s${n}tmks`) !== 50
  );
}

function refreshHeroPillsAndSummary(ctx, active = ctx.displayedPatch()) {
  const gv = (key) => getParamValue(active, PARAM_BY_KEY.get(key));
  const srcMode = gv('sourcemode'); // 0=Normal, 1=Twin, 2=Double
  const s3Active = srcMode === 2 && gv('s3mute') === 1 && gv('s3level') > 0;
  const s4Active = srcMode === 2 && gv('s4mute') === 1 && gv('s4level') > 0;

  // Dim muted Source + paired DCA + Extras subpanels, and dim Fixed Key slider when Fixed Key is off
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
  if (gv('s1delay') > 0) {
    pS1.push({ label: `DLY ${gv('s1delay')}`, tab: 'tab-dd-src-extra', title: 'Source 1 Start Delay > 0' });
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
  if (gv('s2delay') > 0) {
    pS2.push({ label: `DLY ${gv('s2delay')}`, tab: 'tab-dd-src-extra', title: 'Source 2 Start Delay > 0' });
  }
  if (gv('ams1s2') === 1) {
    pS2.push({ label: 'AM 1→2', tab: 'tab-dd-src-extra', title: 'Amplitude Modulation S1 → S2 active' });
  }
  renderStatusPills(ctx, dom.pillsS2, pS2);

  const pDca1 = [];
  if (hasSourceExtraMods(gv, 1)) {
    pDca1.push({ label: 'MODS', tab: 'tab-dd-src-extra', title: 'S1 DCA Pressure/KS/Time mods active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsDca1, pDca1);

  const pDca2 = [];
  if (hasSourceExtraMods(gv, 2)) {
    pDca2.push({ label: 'MODS', tab: 'tab-dd-src-extra', title: 'S2 DCA Pressure/KS/Time mods active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsDca2, pDca2);

  const pVib = [];
  const autoBendOn = gv('abtime') > 0 && gv('abdepth') !== 50;
  if (autoBendOn) {
    pVib.push({ label: 'A.BEND', tab: 'tab-dd-mod-extra', tone: 'cyan', title: 'Auto-Bend pitch sweep active in Deep Dive' });
  }
  if (gv('vibprs') !== 50) {
    pVib.push({ label: 'PRS→VIB', tab: 'tab-dd-mod-extra', title: 'Pressure → Vibrato active in Deep Dive' });
  }
  if (gv('presfreq') !== 50) {
    pVib.push({ label: 'PRS→FRQ', tab: 'tab-dd-mod-extra', title: 'Pressure → Pitch active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsVib, pVib);

  const pLfo = [];
  if (gv('lfoprs') !== 50) {
    pLfo.push({ label: 'PRS→LFO', tab: 'tab-dd-mod-extra', title: 'Pressure → LFO depth active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsLfo, pLfo);

  const pDcf1 = [];
  if (srcMode > 0) {
    pDcf1.push({
      label: srcMode === 1 ? 'TWIN · F2' : 'DBL · F2',
      tab: 'tab-dd-s34',
      tone: 'cyan',
      title: 'DCF 2 active in Twin/Double mode (Deep Dive → Sources 3 & 4 · Filter 2)',
    });
  }
  if (gv('f1cutprs') !== 50 || gv('f1cutks') !== 50) {
    pDcf1.push({ label: 'PRS/KS', tab: 'tab-dd-mod-extra', title: 'DCF 1 Pressure/KS cutoff mods active in Deep Dive' });
  }
  if (gv('f1tmvelon') !== 50 || gv('f1tmveloff') !== 50 || gv('f1tmks') !== 50) {
    pDcf1.push({ label: 'ENV MODS', tab: 'tab-dd-mod-extra', title: 'DCF 1 envelope time mods active in Deep Dive' });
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
    if (autoBendOn) bits.push('Auto-Bend');
    dom.deepSummaryBadge.textContent = bits.length > 0 ? bits.join(' · ') : 'Normal 2-Source · deep sections neutral';
  }
}

// ==================== ENGINE DRIVER ====================
const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-k4r',
    synthName: 'K4r',
    hostSynthName: 'Kawai K4 / K4r',
    filePrefix: 'k4r',
    defaultGroupLabel: 'K4r Group',
    prefsStorageKey: 'kawai-k4r-editor-prefs-v1',
    defaultChannel: 1,
    portNameMatch: /kawai|k4/i,
    readyLogMessage: 'Web MIDI SysEx access granted (Kawai K4/K4r 10H/20H/23H ready — ensure RCV EXCL = ON)',
    logCompactThreshold: 18,
    nameInputId: 'hw-name-input',
    supportsFollowKnobs: false,
    persistScratchDebounceMs: 250,
    syxInvalidMessage: 'No valid Kawai K4/K4r Single SysEx patches found (20H/21H/22H/23H)',
    auditionTooltip:
      'Send directly to Kawai K4/K4r Single Edit Buffer (23H) without overwriting Internal memory or your group',
    sysexCopyLabel: '140-byte SysEx hex',
  },

  chrome: {
    brandBadge: 'K4r',
    brandPrefix: 'KAWAI',
    brandAccent: 'K4 / K4r',
    subtitle: '16-Bit Digital Synthesizer · Web MIDI SysEx & Patch Group Editor',
    midiInTitle: 'Connect to K4/K4r MIDI OUT (for Fetch & Write ACK)',
    midiOutTitle: 'Connect to K4/K4r MIDI IN (requires System RCV EXCL = ON)',
    midiChannelTitle: 'MIDI Channel (1–16) — embedded in Kawai K4/K4r SysEx headers and used for Qwerty Play',
    initialLedDigits: 'A-1',
    patchNameTitle: 'Patch name (first 10 ASCII chars stored on K4/K4r; full name kept in your group file)',
    fetchBtnTitle: 'Fetch any Internal Single (A-1–D-16) from K4/K4r into the scratch patch',
    resendBtnTitle: 'Re-send the scratch patch to the K4/K4r Single Edit Buffer (23H)',
    storeToBtnTitle: 'Choose any Internal Single slot (A-1–D-16) to save or store the scratch patch',
    importSyxTitle: 'Import a K4/K4r Single (.syx 20H/23H) or 64-patch Block/All dump (21H/22H) into the scratch patch',
    initialStatusText: 'Ready · Edit Buffer (23H) live',
    sidebarAriaLabel: '16-Slot Patch Group Manager',
    eyebrow: 'PATCH GROUP (16 SLOTS)',
    filenamePlaceholder: 'k4r-a-1-a-16.json',
    rangeSelectTitle: 'Switch to any 16-slot Internal Single bank (Bank A–D)',
    storeBankTitle: 'Store all populated slots in this 16-slot bank to K4/K4r Internal memory (Option-click to Store Group To… a different bank)',
    fetchBankTitle: 'Fetch all 16 slots in the current bank (A–D) from K4/K4r',
    exportBankSyxTitle: 'Export populated slots in this bank as concatenated 140-byte K4/K4r .syx dumps',
    monitor: {
      byteCountText: '140 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (Edit Buffer <code>23H</code> &middot; Checksum <code>s130</code> = <code id="sysex-checksum">--</code>)',
    },
    storeDialog: {
      title: 'Store Single to K4/K4r Internal Bank',
      subtitle: 'Writes to K4/K4r Internal RAM (A-1–D-16) and updates your sidebar if inside the active 16-slot bank.',
      bankLabel: 'Bank (A–D)',
      patchLabel: 'Patch (1–16)',
      hintHtml: 'Ensure <strong>INT PROTECT = OFF</strong> and <strong>RCV EXCL = ON</strong> on the K4/K4r. Stores all 131 bytes losslessly and keeps the first 10 ASCII characters of the patch name.',
    },
    storeGroupDialog: {
      subtitle: 'Write all populated slots in this 16-slot group to any K4/K4r Internal bank (A–D).',
      hintHtml: 'Ensure Internal Memory Protect is OFF on the K4/K4r. Paces 20H writes cleanly across the 16-slot bank.',
    },
    fetchDialog: {
      title: 'Fetch from K4/K4r',
      subtitle: 'Read any Internal Single (A-1–D-16) from K4/K4r into Scratch.',
      bankLabel: 'Bank (A–D)',
      patchLabel: 'Patch (1–16)',
      selectOnlyLabel: 'Select on K4r',
      selectOnlyTitle: 'Send Program Change (0–63) to K4/K4r without changing Scratch',
    },
    archiveBrowserSubtitle: 'Audition patches straight into the K4/K4r Edit Buffer (23H) or pull favorites from .json / .syx bank dumps into your active 16-slot bank.',
    setupGuide: {
      title: 'Kawai K4 / K4r — Front-Panel Setup',
      intro: 'Check these settings in the K4/K4r SYSTEM menu before editing or storing:',
      actions: [
        '<strong>SYSTEM → RCV EXCL = ON</strong> — required for all SysEx fetch, live editing, and stores.',
        '<strong>SYSTEM → INT PROTECT = OFF</strong> — required to store patches into Internal Banks <code>A–D</code> (otherwise K4r replies <code>42H Write Protected</code>).',
        '<strong>SYSTEM → RCV CH</strong> — must match <strong>Channel</strong> in the top bar (Kawai embeds the MIDI Channel inside every SysEx header).',
      ],
      logHint: 'K4/K4r setup: SYSTEM RCV EXCL=ON · INT PROTECT=OFF (for Store) · match MIDI Channel',
    },
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'SOURCES 1 & 2 · DCA 1 & 2 (2-SOURCE HERO · 16 VOICES IN NORMAL)',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-src-mode',
            label: '1-Src Mode',
            title: 'Switch to Normal mode and solo Source 1 (mute Source 2) for clean single-wave shaping',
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
          title: 'VOICE MODE, AM & ROUTING',
          tag: 'POLYPHONY · RING MOD · SUBMIX',
          subpanels: [
            { title: 'Voice Mode & Output', items: [{ id: 'ctrl-voice' }] },
          ],
        },
        {
          role: 'lfo',
          title: 'VIBRATO, LFO & PERFORMANCE',
          tag: 'PITCH VIB · FILTER LFO · WHEEL',
          bodyClass: 'osc-tri-layout',
          subpanels: [
            { title: 'Vibrato & Pitch Bend', pillsId: 'pills-vib', items: [{ id: 'ctrl-vib' }] },
            { title: 'LFO & Mod Wheel', pillsId: 'pills-lfo', items: [{ id: 'ctrl-lfo' }] },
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
        summary: 'Deep Dive — Full 4-Source K4/K4r Engine (Sources 3 & 4, DCF 2, Pitch/KeyTrack/Mod Matrix, Auto-Bend)',
        badgeId: 'deep-summary-badge',
        badgeInitial: 'Normal 2-Source · deep sections neutral',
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
                      { id: 'subpanel-s3-extra', className: 'subpanel-osc', title: 'Source 3 — Delay, Key Track, Curves & DCA Mods', items: [{ id: 'ctrl-dd-s3-extra' }] },
                      { id: 'subpanel-s4-extra', className: 'subpanel-osc', title: 'Source 4 — Delay, Key Track, Curves & DCA Mods', items: [{ id: 'ctrl-dd-s4-extra' }] },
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
                      { title: 'DCF 2 Envelope & Time Mods', envSvgId: 'svg-dcf2', items: [{ id: 'ctrl-dd-dcf2-env' }] },
                    ],
                  },
                ],
              },
            ],
          },
          {
            id: 'tab-dd-src-extra',
            label: 'Sources 1 & 2 Extras',
            gridClass: 'deep-grid-2',
            subpanels: [
              { id: 'subpanel-s1-extra', className: 'subpanel-osc', title: 'Source 1 — Delay, Key Track, Curves & DCA Mods', items: [{ id: 'ctrl-dd-s1-extra' }] },
              { id: 'subpanel-s2-extra', className: 'subpanel-osc', title: 'Source 2 — Delay, Key Track, Curves & DCA Mods', items: [{ id: 'ctrl-dd-s2-extra' }] },
            ],
          },
          {
            id: 'tab-dd-mod-extra',
            label: 'Auto-Bend, Pressure & DCF 1 Extras',
            gridClass: 'deep-grid-3',
            subpanels: [
              { title: 'Pitch Auto-Bend', items: [{ id: 'ctrl-dd-autobend' }] },
              { title: 'Aftertouch (Pressure) Routing', items: [{ id: 'ctrl-dd-pres' }] },
              { className: 'subpanel-filter', title: 'DCF 1 Extra Modulations', items: [{ id: 'ctrl-dd-dcf1-extra' }] },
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
      const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${g.shortLabel}.syx`;
      return {
        filename,
        statusMessage: `Exported K4r SysEx group (${bytes.length} bytes) -> ${filename}`,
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
        : { digits: 'EDT', badge: o?.kind === 'editbuf' ? 'BUF' : 'SCR', badgeClass: 'rom' },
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
      const code = formatSlotCode(addr.bank, addr.patchNum);
      return {
        kind: 'ram',
        bank: addr.bank,
        patchNum: addr.patchNum,
        label: name ? `${code} · ${name}` : code,
      };
    },
    makeNonRamOrigin: (kind, label) => ({ kind, bank: null, patchNum: null, label }),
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
          label: name0 ? `${addr0.code} · ${name0}` : addr0.code,
        },
      };
    },
  },

  patch: {
    createDefault: () => createInitPatch('saw'),
    clone: clonePatch,
    isModified: (patch, cleanPatch) => {
      if ((patch.name || '') !== (cleanPatch.name || '')) return true;
      for (let i = 0; i < 130; i++) {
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
      const bank = isWritableOrigin(origin) ? origin.bank : 0;
      const num = isWritableOrigin(origin) ? origin.patchNum : 0;
      const bytes = encodePatchSysEx(patch, bank, num, { channel: getActiveChannel(), toEditBuffer: false });
      const slug = sanitizeFilename(patch.name || 'k4r-patch');
      return { bytes, filename: `k4r-${formatSlotCode(bank, num)}-${slug}.syx` };
    },
    encodePreviewSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, 0, 0, { channel: getActiveChannel(), toEditBuffer: true });
      return {
        bytes,
        byteCountText: `${bytes.length} bytes`,
        checksumText: toHex([bytes[138]]),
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
    getId: (p) => p.key,
    getDomId: (_p, key) => `param-${key}`,
    getContainer: (p) => document.getElementById(p.container),
    getBadgeText: (p) => (p.paramNo !== null && p.paramNo !== undefined ? `P${p.paramNo}` : `s${p.byte}`),
    getTooltip: (p, { isSlider }) => {
      const loc = p.paramNo !== null && p.paramNo !== undefined ? `Param #${p.paramNo} (s${p.byte})` : `Byte s${p.byte} (23H dump)`;
      return `${loc}: ${p.name}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' · Double-click to reset' : ''}`;
    },
    formatValue: formatParamValue,
    getDefaultValue: (p, defPatch) => getParamValue(defPatch, p),
    getValue: (patch, key) => getParamValue(patch, PARAM_BY_KEY.get(key)),
    setValue: (patch, key, rawVal) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return null;
      const prevVal = getParamValue(patch, def);
      const value = setParamValue(patch, def, rawVal);
      return { value, changed: prevVal !== value };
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
    { buttonId: 'btn-init-saw', label: 'Init Saw', title: 'Clean 1-Source Sawtooth init (Normal 16-voice mode)', create: () => createInitPatch('saw') },
    { buttonId: 'btn-init-brass', label: 'Init Brass', title: '2-Source detuned Poly Brass init', create: () => createInitPatch('brass') },
    { buttonId: 'btn-init-pad', label: 'Init Pad', title: '2-Source Strings + Syn Voice Pad with LFO filter shimmer', create: () => createInitPatch('pad') },
  ],

  oneOscMode: {
    buttonId: 'btn-one-src-mode',
    apply: (ctx) => {
      ctx.onParamEdit('sourcemode', 0, { isFinal: true });
      ctx.onParamEdit('s1mute', 1, { isFinal: true });
      ctx.onParamEdit('s2mute', 0, { isFinal: true });
      ctx.onParamEdit('s2level', 0, { isFinal: true });
      ctx.setActionStatus('1-Src Mode: Normal mode, soloed Source 1', 'ok');
    },
  },

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const pick = (arr) => arr[randInt(0, arr.length - 1)];
    const patch = createInitPatch('saw');
    patch.name = `RND ${String(randInt(100, 999))}`;
    const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

    // Musical 2-source Normal mode patch (blend Cyclic + Multi/Block/Rev waves)
    const cyclicWave = () => randInt(9, 95);
    const tonalPcmWave = () => randInt(139, 255);
    set('sourcemode', 0);
    set('s1mute', 1);
    set('s1wave', Math.random() < 0.6 ? cyclicWave() : tonalPcmWave());
    set('s1coarse', pick([12, 24, 24, 24, 36]));
    set('s1fine', randInt(44, 56));
    set('s1level', randInt(78, 100));
    set('s1attack', randInt(0, 36));
    set('s1decay', randInt(24, 72));
    set('s1sustain', randInt(45, 100));
    set('s1release', randInt(18, 60));
    set('s1lvlvel', randInt(50, 74));

    set('s2mute', 1);
    set('s2wave', Math.random() < 0.5 ? cyclicWave() : tonalPcmWave());
    set('s2coarse', pick([12, 24, 24, 31, 36]));
    set('s2fine', randInt(42, 58));
    set('s2level', randInt(55, 95));
    set('s2attack', randInt(0, 44));
    set('s2decay', randInt(20, 76));
    set('s2sustain', randInt(30, 95));
    set('s2release', randInt(18, 62));
    set('s2lvlvel', randInt(50, 74));

    set('ams1s2', Math.random() < 0.18 ? 1 : 0);
    set('f1cutoff', randInt(26, 86));
    set('f1res', randInt(0, 4));
    set('f1envdep', randInt(56, 92));
    set('f1cutvel', randInt(50, 72));
    set('f1lfosw', Math.random() < 0.3 ? 1 : 0);
    set('f1attack', randInt(0, 38));
    set('f1decay', randInt(22, 74));
    set('f1sustain', randInt(18, 76));
    set('f1release', randInt(20, 62));

    set('lfoshape', randInt(0, 3));
    set('lfospeed', randInt(20, 62));
    set('lfodep', Math.random() < 0.4 ? 50 : randInt(56, 72));
    set('lfodelay', randInt(0, 28));
    writeNameToBytes(patch.bytes, patch.name);

    return {
      patch,
      originLabel: `Random · ${patch.name}`,
      statusMsg: `Generated musical random patch "${patch.name}"`,
    };
  },

  midi: {
    editThrottleMs: 28,
    groupStoreDelayMs: 140,
    groupFetchTimeoutMs: 1200,
    groupFetchDelayMs: 120,
    groupFetchRetries: 2,
    groupFetchRetryDelayMs: 220,

    onLiveParamEdit: (ctx, key, val, { isFinal, fromBadge }) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return;
      const ch = ctx.state.channel;

      // s14 source mutes have no 10H parameter number in Kawai K4/K4r -> send 23H Edit Buffer Dump
      if (def.paramNo === null || def.paramNo === undefined) {
        ctx.scheduleLiveEdit(
          'editbuf:mute',
          () => encodePatchSysEx(ctx.state.patch, 0, 0, { channel: ch, toEditBuffer: true }),
          `Edit Buffer (23H) ${def.name} = ${formatParamValue(def, val)}`,
          `${ctx.state.patch.bytes[14]}`,
          true
        );
        return;
      }

      ctx.scheduleLiveEdit(
        `p:${def.key}`,
        () => encodeParamSysEx(ctx.state.patch, def, ch),
        `Param 10H #${def.paramNo} ${def.name} = ${formatParamValue(def, val)}`,
        val,
        isFinal || fromBadge
      );
    },

    sendLiveScratch: (ctx, patchObj, { label = '', quiet = false } = {}) => {
      if (!ctx.state.midiOut) {
        if (!quiet) ctx.ensureMidiOut();
        return false;
      }
      const sysex = encodePatchSysEx(patchObj, 0, 0, {
        channel: ctx.state.channel,
        toEditBuffer: true,
      });
      const desc = label
        ? `Edit Buffer (23H) — ${label}`
        : `Edit Buffer (23H) "${patchObj.name || 'Init'}"`;
      if (!ctx.sendRawMidi(sysex, desc)) return false;
      ctx.clearEditThrottle();
      if (!quiet) ctx.setActionStatus(`Sent "${patchObj.name || 'patch'}" to K4r Edit Buffer (23H)`, 'ok');
      return true;
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isGroupStore }) => {
      if (addr.bank < 0 || addr.bank >= NUM_BANKS || addr.patchNum < 0 || addr.patchNum >= PATCHES_PER_BANK) {
        return false;
      }
      const code = formatSlotCode(addr.bank, addr.patchNum);
      const sysex = encodePatchSysEx(hwPatch, addr.bank, addr.patchNum, {
        channel: ctx.state.channel,
        toEditBuffer: false,
      });
      const prefix = isGroupStore ? 'Group Store 20H ->' : 'Store 20H ->';
      return ctx.sendRawMidi(
        sysex,
        `${prefix} ${code} ${isEmpty ? '(empty/Init)' : `"${name || 'Init'}"`}`
      );
    },

    requestSingleFetch: (ctx, { bank, patchNum }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (K4r MIDI OUT) to Fetch', 'error');
        return;
      }
      const code = formatSlotCode(bank, patchNum);
      ctx.sendRawMidi(
        encodeRequestPatch(bank, patchNum, { channel: ctx.state.channel }),
        `00H Request Single ${code}`
      );
      ctx.setActionStatus(`Waiting for ${code} from K4/K4r…`);
      ctx.startPendingFetchTimer(code, 2500);
    },

    selectOnSynth: (ctx, { bank, patchNum }) => {
      const msg = encodeProgramChange(ctx.state.channel, bank, patchNum);
      ctx.sendRawMidi(msg, `Program Change -> ${formatSlotCode(bank, patchNum)}`);
      ctx.setActionStatus(`Selected ${formatSlotCode(bank, patchNum)} on K4/K4r (Scratch unchanged)`, 'ok');
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.sendRawMidi(
        encodeRequestPatch(addr.bank, addr.patchNum, { channel: ctx.state.channel }),
        `Group Fetch Req ${addr.code}`
      );
    },

    matchGroupFetchReply: (decoded, addr) =>
      Boolean(decoded && !decoded.isEditBuffer && decoded.bank === addr.bank && decoded.patchNum === addr.patchNum),

    extractFetchedSlot: (decoded, addr) => ({
      empty: false,
      patch: decoded.patch,
      name: decoded.patch.name || `Patch ${addr.code}`,
    }),

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xf8) return false;

      if (data[0] === 0xf0) {
        const single = decodePatchSysEx(data);
        if (single) {
          const cksumNote = single.checksumOk ? '' : ' [checksum mismatch]';
          const code = formatSlotCode(single.bank, single.patchNum);
          const label = single.isEditBuffer
            ? `Edit Buffer "${single.patch.name}"${cksumNote}`
            : `Single ${code} "${single.patch.name}"${cksumNote}`;
          ctx.logMidi('rx', `Received ${single.isEditBuffer ? '23H' : '20H'} ${label}`, data);

          if (ctx.resolveGroupFetch(single)) return true;

          const origin = single.isEditBuffer
            ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${single.patch.name ? ' · ' + single.patch.name : ''}` }
            : { kind: 'ram', bank: single.bank, patchNum: single.patchNum, label: `${code}${single.patch.name ? ' · ' + single.patch.name : ''}` };

          ctx.handleFetchedPatch({
            patch: single.patch,
            origin,
            isLiveSlot: single.isEditBuffer,
            checksumOk: single.checksumOk,
            statusMsg: `Fetched ${label} into Scratch`,
          });
          return true;
        }

        const ack = decodeWriteStatusSysEx(data);
        if (ack) {
          ctx.logMidi('rx', `K4/K4r ${ack.message}`, data);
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
            : `Multi ${formatSlotCode(Math.floor((pc - 64) / 16), (pc - 64) % 16)}`;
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
        const label = `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, PATCHES_PER_BANK - 1)})`;
        const opt1 = document.createElement('option');
        opt1.value = String(b);
        opt1.textContent = label;
        dom.storeBankSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(b);
        opt2.textContent = label;
        dom.fetchBankSelect.appendChild(opt2);
      }
      for (let p = 0; p < PATCHES_PER_BANK; p++) {
        const label = String(p + 1);
        const opt1 = document.createElement('option');
        opt1.value = String(p);
        opt1.textContent = label;
        dom.storePatchSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(p);
        opt2.textContent = label;
        dom.fetchPatchSelect.appendChild(opt2);
      }
    },
    prepareStoreDialog: (ctx) => {
      dom.storeBankSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0);
      dom.storePatchSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0);
    },
    readStoreDialogTarget: () => ({
      addr: {
        bank: Number(dom.storeBankSelect.value) || 0,
        patchNum: Number(dom.storePatchSelect.value) || 0,
      },
    }),
    prepareFetchDialog: (ctx) => {
      dom.fetchBankSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0);
      dom.fetchPatchSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0);
    },
    readFetchDialogTarget: () => {
      const bank = Number(dom.fetchBankSelect.value) || 0;
      const patchNum = Number(dom.fetchPatchSelect.value) || 0;
      return { bank, patchNum, label: formatSlotCode(bank, patchNum) };
    },
  },

  ui: {
    buildCustomControls: (ctx) => {
      engineCtx = ctx;
      bindCustomDom();
      document.getElementById('midi-channel')?.addEventListener('change', () => {
        ctx.refreshSysExPreview();
      });
    },
    syncCustomControls: (ctx, active) => {
      refreshHeroPillsAndSummary(ctx, active);
    },
  },
});

engine.boot();
