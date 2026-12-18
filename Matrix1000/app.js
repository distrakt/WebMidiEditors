import {
  OPCODE_SINGLE_PATCH,
  OPCODE_EDIT_BUFFER,
  MOD_SOURCES,
  MOD_DESTINATIONS,
  PARAMETERS,
  PARAM_BY_BYTE,
  clampParam,
  normalizeHardwareName,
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
  toHex,
} from './matrix1000-midi.js';
import {
  GROUP_SIZE,
  RAM_GROUPS,
  todayDateString,
  getGroupInfo,
  slotToHardwareAddress,
  createEmptySlot,
  createEmptyBank,
  countPopulatedSlots,
  loadWorkingBank,
  saveWorkingBank,
  loadScratchState,
  saveScratchState,
  loadArchiveBanks,
  addBankToArchive,
  deleteArchiveBank,
  serializeBankJson,
  parseBankJson,
  encodeBankSysEx,
  decodeMultiSysEx,
  bankFromSysExPatches,
  sanitizeFilename,
  supportsFileSystemAccess,
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  writeTextToHandle,
  pickOpenBankFile,
  pickSaveBankFile,
  triggerDownload,
} from './bank-store.js';
import { createKeyboardController } from '../common/kbd-play.js';
import { renderEnvelopeSvg, createMidiLogger } from '../common/ui-helpers.js';
import { createUnsavedDialog } from '../common/dialogs.js';

// ==================== APPLICATION STATE ====================
const STORAGE_KEY = 'oberheim-m1000-editor-prefs-v1';

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 1, // Matrix-1000 defaults to Channel 1 / OMNI
  kbdPlay: true,
  kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
  sidebarOpen: true,

  pendingFetchTimer: null,
  pendingFetchBank: 0,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,

  // Disconnected Scratch Buffer (never overwrites stored slots until Store)
  patch: createInitPatch('saw'),
  cleanPatch: createInitPatch('saw'),
  origin: { kind: 'ram', bank: 0, patchNum: 0, label: 'RAM #000 · INIT SAW' },
  scratchDirty: false,
  comparingOriginal: false,

  // 20-slot RAM group bank state
  workingBank: null,
  archives: [],
  sessionRefBanks: [],
  selectedBrowserBankId: null,
  activeFileHandle: null,
  activeFileName: '',
  fileDirty: false,
  copiedSlot: null,
  pendingStoreResolve: null,
};

const controlUpdaters = new Map();
const stashedParamEdits = new Map(); // byteIdx -> user's edited value (for grey-green reclaim)
const modUpdaters = [];
let kbdController = null;
let promptUnsaved = null;

// Gentle SysEx pacing for Matrix-1000's 6809 CPU
const editThrottle = new Map();
const EDIT_MIN_INTERVAL_MS = 35;

// ==================== DOM REFERENCES ====================
const el = {
  midiIn: document.getElementById('midi-in'),
  midiOut: document.getElementById('midi-out'),
  midiChannel: document.getElementById('midi-channel'),
  btnRefreshMidi: document.getElementById('btn-refresh-midi'),
  midiStatus: document.getElementById('midi-status'),
  midiBanner: document.getElementById('midi-banner'),

  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  workspaceLayout: document.getElementById('workspace-layout'),
  ledPresetNum: document.getElementById('led-preset-num'),
  ledPresetType: document.getElementById('led-preset-type'),
  originLabel: document.getElementById('origin-label'),
  originDirty: document.getElementById('origin-dirty'),
  hwNameInput: document.getElementById('hw-name-input'),
  btnFetchFrom: document.getElementById('btn-fetch-from'),
  btnResend: document.getElementById('btn-resend'),
  btnStoreOrigin: document.getElementById('btn-store-origin'),
  storeOriginLabel: document.getElementById('store-origin-label'),
  btnStoreTo: document.getElementById('btn-store-to'),

  btnCompareScratch: document.getElementById('btn-compare-scratch'),
  btnRevertScratch: document.getElementById('btn-revert-scratch'),
  synthGrid: document.querySelector('.synth-grid'),
  deepDrawer: document.getElementById('deep-drawer'),
  btnTestNote: document.getElementById('btn-test-note'),
  chkKbdPlay: document.getElementById('chk-kbd-play'),
  kbdToggleLabel: document.querySelector('.kbd-toggle'),
  kbdOctLabel: document.getElementById('kbd-oct-label'),
  btnOctDown: document.getElementById('btn-oct-down'),
  btnOctUp: document.getElementById('btn-oct-up'),
  btnInitSaw: document.getElementById('btn-init-saw'),
  btnInitBrass: document.getElementById('btn-init-brass'),
  btnInitPad: document.getElementById('btn-init-pad'),
  btnRandomize: document.getElementById('btn-randomize'),
  btnImportSyx: document.getElementById('btn-import-syx'),
  btnExportSyx: document.getElementById('btn-export-syx'),
  fileImportSyx: document.getElementById('file-import-syx'),
  actionStatus: document.getElementById('action-status'),

  btnOneOscMode: document.getElementById('btn-one-osc-mode'),
  envSvgEnv1: document.getElementById('env-svg-env1'),
  envSvgEnv2: document.getElementById('env-svg-env2'),
  envSvgEnv3: document.getElementById('env-svg-env3'),

  modActiveCount: document.getElementById('mod-active-count'),
  modMatrixRows: document.getElementById('mod-matrix-rows'),

  // Sidebar
  bankSidebar: document.getElementById('bank-sidebar'),
  bankSlotCount: document.getElementById('bank-slot-count'),
  bankNameInput: document.getElementById('bank-name-input'),
  ramGroupSelect: document.getElementById('ram-group-select'),
  bankFileStatus: document.getElementById('bank-file-status'),
  btnSendBank: document.getElementById('btn-send-bank'),
  btnFetchBank: document.getElementById('btn-fetch-bank'),
  bankProgress: document.getElementById('bank-progress'),
  bankProgressBar: document.getElementById('bank-progress-bar'),
  bankProgressText: document.getElementById('bank-progress-text'),
  bankSlotList: document.getElementById('bank-slot-list'),
  btnCopySlot: document.getElementById('btn-copy-slot'),
  btnPasteSlot: document.getElementById('btn-paste-slot'),
  btnClearSlot: document.getElementById('btn-clear-slot'),
  btnBankOpen: document.getElementById('btn-bank-open'),
  btnBankSave: document.getElementById('btn-bank-save'),
  btnBankSaveAs: document.getElementById('btn-bank-save-as'),
  btnBankExportSyx: document.getElementById('btn-bank-export-syx'),
  btnStashNew: document.getElementById('btn-stash-new'),
  btnOpenArchive: document.getElementById('btn-open-archive'),
  archiveCount: document.getElementById('archive-count'),
  fileOpenBank: document.getElementById('file-open-bank'),

  sysexChecksum: document.getElementById('sysex-checksum'),
  sysexHexPreview: document.getElementById('sysex-hex-preview'),
  btnCopySysex: document.getElementById('btn-copy-sysex'),
  btnClearLog: document.getElementById('btn-clear-log'),
  midiLog: document.getElementById('midi-log'),

  // Store / Fetch / Unsaved dialogs
  storeDialog: document.getElementById('store-dialog'),
  storeForm: document.getElementById('store-form'),
  storeBankSelect: document.getElementById('store-bank-select'),
  storePatchSelect: document.getElementById('store-patch-select'),
  storeNameInput: document.getElementById('store-name-input'),
  btnStoreCancel: document.getElementById('btn-store-cancel'),

  storeGroupDialog: document.getElementById('store-group-dialog'),
  storeGroupForm: document.getElementById('store-group-form'),
  storeGroupRangeSelect: document.getElementById('store-group-range-select'),
  btnStoreGroupCancel: document.getElementById('btn-store-group-cancel'),

  fetchDialog: document.getElementById('fetch-dialog'),
  fetchBankSelect: document.getElementById('fetch-bank-select'),
  fetchPatchSelect: document.getElementById('fetch-patch-select'),
  btnFetchClose: document.getElementById('btn-fetch-close'),
  btnFetchSelectOnly: document.getElementById('btn-fetch-select-only'),
  btnFetchEditbuf: document.getElementById('btn-fetch-editbuf'),
  btnFetchConfirm: document.getElementById('btn-fetch-confirm'),

  unsavedDialog: document.getElementById('unsaved-dialog'),

  // Archive / Borrow dialog
  bankBrowserDialog: document.getElementById('bank-browser-dialog'),
  btnCloseBrowser: document.getElementById('btn-close-browser'),
  browserDestSlot: document.getElementById('browser-dest-slot'),
  btnBrowserOpenFile: document.getElementById('btn-browser-open-file'),
  fileBrowserRef: document.getElementById('file-browser-ref'),
  browserBankList: document.getElementById('browser-bank-list'),
  browserSelectedTitle: document.getElementById('browser-selected-title'),
  browserSelectedMeta: document.getElementById('browser-selected-meta'),
  btnBrowserLoadWhole: document.getElementById('btn-browser-load-whole'),
  btnBrowserDelete: document.getElementById('btn-browser-delete'),
  browserPatchList: document.getElementById('browser-patch-list'),

  // Stash dialog
  stashDialog: document.getElementById('stash-dialog'),
  stashForm: document.getElementById('stash-form'),
  stashArchiveName: document.getElementById('stash-archive-name'),
  stashNextName: document.getElementById('stash-next-name'),
  chkStashDownload: document.getElementById('chk-stash-download'),
  btnStashCancel: document.getElementById('btn-stash-cancel'),
};

// ==================== PREFS & LOGGING ====================
function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        midiInName: state.midiIn?.name ?? '',
        midiOutName: state.midiOut?.name ?? '',
        channel: state.channel,
        kbdPlay: state.kbdPlay,
        kbdBaseNote: state.kbdBaseNote,
        sidebarOpen: state.sidebarOpen,
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function persistScratch() {
  saveScratchState({
    patch: state.patch,
    cleanPatch: state.cleanPatch,
    origin: state.origin,
    dirty: state.scratchDirty,
  });
}

function setActionStatus(text, tone = '') {
  el.actionStatus.textContent = text;
  el.actionStatus.className = `toast-slot ${tone}`.trim();
}

function setMidiStatus(text, level = 'warn') {
  el.midiStatus.className = `status-pill status-${level}`;
  el.midiStatus.querySelector('.status-text').textContent = text;
}

function showBanner(html) {
  el.midiBanner.innerHTML = html;
  el.midiBanner.classList.remove('hidden');
}

function hideBanner() {
  el.midiBanner.classList.add('hidden');
}

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 16 });

function formatPatch3(bank, num) {
  return String(bank * 100 + num).padStart(3, '0');
}

function isWritableOrigin() {
  return (
    state.origin?.kind === 'ram' &&
    typeof state.origin.bank === 'number' &&
    state.origin.bank >= 0 &&
    state.origin.bank <= 1 &&
    typeof state.origin.patchNum === 'number' &&
    state.origin.patchNum >= 0 &&
    state.origin.patchNum <= 99
  );
}

/**
 * Return slot index (0..19) in the active working group if (bank, patchNum) falls inside it, else -1.
 */
function findGroupSlotIndex(bank, patchNum) {
  if (!state.workingBank) return -1;
  const g = getGroupInfo(state.workingBank.groupId);
  if (bank === g.bank && patchNum >= g.start && patchNum < g.start + GROUP_SIZE) {
    return patchNum - g.start;
  }
  return -1;
}

function isPatchModified() {
  return JSON.stringify(state.patch) !== JSON.stringify(state.cleanPatch);
}

// ==================== STATIC SELECTS & CONTROL BUILDERS ====================
function populateStaticSelects() {
  for (let ch = 1; ch <= 16; ch++) {
    const opt = document.createElement('option');
    opt.value = String(ch);
    opt.textContent = ch === 1 ? '1 (def)' : String(ch);
    el.midiChannel.appendChild(opt);
  }

  for (let b = 0; b <= 9; b++) {
    const opt = document.createElement('option');
    opt.value = String(b);
    opt.textContent = b <= 1 ? `Bank ${b} (RAM ${b}00–${b}99)` : `Bank ${b} (ROM ${b}00–${b}99)`;
    el.fetchBankSelect.appendChild(opt);
  }

  for (let p = 0; p <= 99; p++) {
    const str = String(p).padStart(2, '0');
    const opt1 = document.createElement('option');
    opt1.value = String(p);
    opt1.textContent = str;
    el.storePatchSelect.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = String(p);
    opt2.textContent = str;
    el.fetchPatchSelect.appendChild(opt2);
  }

  for (const g of RAM_GROUPS) {
    const opt = document.createElement('option');
    opt.value = String(g.id);
    opt.textContent = g.label;
    el.ramGroupSelect.appendChild(opt);

    const opt2 = document.createElement('option');
    opt2.value = String(g.id);
    opt2.textContent = g.label;
    el.storeGroupRangeSelect.appendChild(opt2);
  }

  for (let i = 0; i < GROUP_SIZE; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `Slot ${String(i + 1).padStart(2, '0')}`;
    el.browserDestSlot.appendChild(opt);
  }
}

function formatParamValue(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val).padStart(2, '0');
}

function updateParamBadge(p, badgeEl, displayedVal) {
  if (!badgeEl) return;
  const cleanVal = state.cleanPatch?.params?.[p.byte];
  if (state.comparingOriginal) {
    const edited = state.patch?.params?.[p.byte] !== cleanVal;
    badgeEl.classList.remove('modified');
    badgeEl.classList.toggle('reverted', edited);
    badgeEl.title = edited ? 'Viewing original value (Compare mode)' : '';
    return;
  }
  const isDiff = displayedVal !== cleanVal;
  const hasStash = !isDiff && stashedParamEdits.has(p.byte);
  badgeEl.classList.toggle('modified', isDiff);
  badgeEl.classList.toggle('reverted', hasStash);
  if (isDiff) {
    badgeEl.title = `Modified (orig ${formatParamValue(p, cleanVal)}) — click badge to revert`;
  } else if (hasStash) {
    badgeEl.title = `At original — click badge to reclaim edit (${formatParamValue(p, stashedParamEdits.get(p.byte))})`;
  } else {
    badgeEl.title = '';
  }
}

function toggleParamAB(byteIdx) {
  if (state.comparingOriginal) return;
  const p = PARAM_BY_BYTE.get(byteIdx);
  if (!p) return;
  const cleanVal = state.cleanPatch.params[byteIdx];
  const curVal = state.patch.params[byteIdx];

  if (curVal !== cleanVal) {
    stashedParamEdits.set(byteIdx, curVal);
    onUserParamChange(byteIdx, cleanVal, true, { keepStash: true });
    setActionStatus(`${p.shortName}: original (${formatParamValue(p, cleanVal)}) — click badge to reclaim`);
  } else if (stashedParamEdits.has(byteIdx)) {
    const reclaimed = stashedParamEdits.get(byteIdx);
    stashedParamEdits.delete(byteIdx);
    onUserParamChange(byteIdx, reclaimed, true, { keepStash: false });
    setActionStatus(`${p.shortName}: reclaimed edit (${formatParamValue(p, reclaimed)})`);
  }
}

function wireParamBadge(badgeEl, byteIdx) {
  if (!badgeEl) return;
  badgeEl.addEventListener('click', (e) => {
    if (!badgeEl.classList.contains('modified') && !badgeEl.classList.contains('reverted')) return;
    e.preventDefault();
    e.stopPropagation();
    toggleParamAB(byteIdx);
  });
}

function buildParameterControls() {
  const defaultPatch = createInitPatch('saw');

  for (const p of PARAMETERS) {
    const container = document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`);
    if (!container) continue;

    const numTag = `#${String(p.param).padStart(2, '0')}`;

    if (p.control === 'slider') {
      const row = document.createElement('div');
      row.className = 'param-slider-row';
      row.title = `${numTag} ${p.name}${p.hint ? ' — ' + p.hint : ''} (Double-click to reset)`;

      const labelRow = document.createElement('div');
      labelRow.className = 'param-label-row';

      const nameSpan = document.createElement('label');
      nameSpan.className = 'param-name';
      nameSpan.htmlFor = `param-b${p.byte}`;
      nameSpan.innerHTML = `<span class="param-num">${numTag}</span><span>${p.shortName}</span>`;
      const badgeEl = nameSpan.querySelector('.param-num');
      wireParamBadge(badgeEl, p.byte);

      const valSpan = document.createElement('span');
      valSpan.className = 'param-value';

      labelRow.append(nameSpan, valSpan);

      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'max-slider';
      input.id = `param-b${p.byte}`;
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = '1';

      const toSlider = (hwVal) => (p.invertSlider ? p.max + p.min - hwVal : hwVal);
      const fromSlider = (slVal) => (p.invertSlider ? p.max + p.min - slVal : slVal);

      const syncSlider = (val) => {
        const sl = toSlider(val);
        input.value = String(sl);
        const pct = p.max === p.min ? 0 : ((sl - p.min) / (p.max - p.min)) * 100;
        input.style.setProperty('--pct', `${pct}%`);
        valSpan.textContent = formatParamValue(p, val);
        updateParamBadge(p, badgeEl, val);
      };

      input.addEventListener('input', () => onUserParamChange(p.byte, fromSlider(Number(input.value)), false));
      input.addEventListener('change', () => onUserParamChange(p.byte, fromSlider(Number(input.value)), true));
      input.addEventListener('dblclick', () => onUserParamChange(p.byte, defaultPatch.params[p.byte], true));

      row.append(labelRow, input);
      container.appendChild(row);
      controlUpdaters.set(p.byte, syncSlider);
    } else if (p.control === 'toggle') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toggle-btn';
      btn.title = `${numTag} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;
      btn.innerHTML = `
        <span class="toggle-left">
          <span class="param-num">${numTag}</span>
          <span>${p.shortName}</span>
        </span>
        <span class="toggle-led" aria-hidden="true"></span>
      `;
      const badgeEl = btn.querySelector('.param-num');
      wireParamBadge(badgeEl, p.byte);
      const syncToggle = (val) => {
        btn.setAttribute('aria-pressed', val ? 'true' : 'false');
        updateParamBadge(p, badgeEl, val);
      };
      btn.addEventListener('click', () => onUserParamChange(p.byte, state.patch.params[p.byte] ? 0 : 1, true));
      container.appendChild(btn);
      controlUpdaters.set(p.byte, syncToggle);
    } else if (p.control === 'bitmask') {
      const row = document.createElement('div');
      row.className = 'bitmask-row';
      row.title = `${numTag} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;

      const lbl = document.createElement('span');
      lbl.className = 'param-name';
      lbl.innerHTML = `<span class="param-num">${numTag}</span><span>${p.shortName}</span>`;
      const badgeEl = lbl.querySelector('.param-num');
      wireParamBadge(badgeEl, p.byte);

      const btnWrap = document.createElement('div');
      btnWrap.className = 'bitmask-buttons';

      const buttons = p.options.map((optLabel, bitIdx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'toggle-btn';
        b.innerHTML = `<span>${optLabel}</span><span class="toggle-led" aria-hidden="true"></span>`;
        b.addEventListener('click', () => {
          const cur = state.patch.params[p.byte] ?? 0;
          onUserParamChange(p.byte, cur ^ (1 << bitIdx), true);
        });
        btnWrap.appendChild(b);
        return b;
      });

      const syncBits = (val) => {
        buttons.forEach((b, bitIdx) => b.setAttribute('aria-pressed', (val & (1 << bitIdx)) ? 'true' : 'false'));
        updateParamBadge(p, badgeEl, val);
      };

      row.append(lbl, btnWrap);
      container.appendChild(row);
      controlUpdaters.set(p.byte, syncBits);
    } else if (p.control === 'segmented') {
      const row = document.createElement('div');
      row.className = 'param-segmented-row';
      row.title = `${numTag} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;

      const lbl = document.createElement('span');
      lbl.className = 'param-name';
      lbl.innerHTML = `<span class="param-num">${numTag}</span><span>${p.shortName}</span>`;
      const badgeEl = lbl.querySelector('.param-num');
      wireParamBadge(badgeEl, p.byte);

      const group = document.createElement('div');
      group.className = 'segmented-control';
      group.setAttribute('role', 'group');

      const buttons = p.options.map((optLabel, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.textContent = optLabel;
        b.addEventListener('click', () => onUserParamChange(p.byte, idx, true));
        group.appendChild(b);
        return b;
      });

      const syncSeg = (val) => {
        buttons.forEach((b, idx) => b.setAttribute('aria-pressed', idx === val ? 'true' : 'false'));
        updateParamBadge(p, badgeEl, val);
      };

      row.append(lbl, group);
      container.appendChild(row);
      controlUpdaters.set(p.byte, syncSeg);
    } else if (p.control === 'select') {
      const row = document.createElement('div');
      row.className = 'param-select-row';
      row.title = `${numTag} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;

      const lbl = document.createElement('label');
      lbl.className = 'param-name';
      lbl.htmlFor = `param-b${p.byte}`;
      lbl.innerHTML = `<span class="param-num">${numTag}</span><span>${p.shortName}</span>`;
      const badgeEl = lbl.querySelector('.param-num');
      wireParamBadge(badgeEl, p.byte);

      const sel = document.createElement('select');
      sel.className = 'param-select';
      sel.id = `param-b${p.byte}`;
      const startIdx = p.minOptionIndex ?? 0;
      for (let i = startIdx; i < p.options.length; i++) {
        const opt = document.createElement('option');
        opt.value = String(i);
        opt.textContent = p.options[i];
        sel.appendChild(opt);
      }

      const syncSel = (val) => {
        sel.value = String(val);
        updateParamBadge(p, badgeEl, val);
      };
      sel.addEventListener('change', () => { onUserParamChange(p.byte, Number(sel.value), true); sel.blur(); });

      row.append(lbl, sel);
      container.appendChild(row);
      controlUpdaters.set(p.byte, syncSel);
    }
  }
}

function buildModMatrixControls() {
  el.modMatrixRows.innerHTML = '';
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

    const emitChange = (isFinal) => {
      onUserModChange(path, {
        src: Number(srcSel.value),
        amt: Number(amtSlider.value),
        dst: Number(dstSel.value),
      }, isFinal);
    };

    srcSel.addEventListener('change', () => { emitChange(true); srcSel.blur(); });
    dstSel.addEventListener('change', () => { emitChange(true); dstSel.blur(); });
    amtSlider.addEventListener('input', () => emitChange(false));
    amtSlider.addEventListener('change', () => emitChange(true));
    amtSlider.addEventListener('dblclick', () => { amtSlider.value = '0'; emitChange(true); });
    clearBtn.addEventListener('click', () => onUserModChange(path, { src: 0, amt: 0, dst: 0 }, true));

    row.append(num, srcSel, amtCell, dstSel, clearBtn);
    el.modMatrixRows.appendChild(row);
    modUpdaters[path] = syncBus;
  }
}

// ==================== SCRATCH DISPLAY & ENVELOPES ====================
function displayedPatch() {
  return state.comparingOriginal ? state.cleanPatch : state.patch;
}

function updateAllEnvelopes() {
  const p = displayedPatch().params;
  renderEnvelopeSvg(el.envSvgEnv1, p[51], p[52], p[53], p[54], 63, '#48b8f0');
  renderEnvelopeSvg(el.envSvgEnv2, p[60], p[61], p[62], p[63], 63, '#2fd67b');
  renderEnvelopeSvg(el.envSvgEnv3, p[69], p[70], p[71], p[72], 63, '#ff9f24');
}

function refreshCompareUi() {
  const active = state.comparingOriginal;
  el.btnCompareScratch.disabled = !state.scratchDirty && !active;
  el.btnCompareScratch.classList.toggle('active', active);
  el.btnCompareScratch.setAttribute('aria-pressed', String(active));
  el.btnCompareScratch.textContent = active ? 'Comparing Orig' : 'Compare';
  el.synthGrid?.classList.toggle('editor-comparing', active);
  el.deepDrawer?.classList.toggle('editor-comparing', active);
}

function toggleCompareOriginal() {
  if (!state.comparingOriginal && !state.scratchDirty) return;
  state.comparingOriginal = !state.comparingOriginal;
  syncAllControlsFromPatch();
  if (state.comparingOriginal) {
    if (state.midiOut) sendPatchToEditBuffer(state.cleanPatch, `${state.origin.label} (Compare Original)`, { quiet: true });
    setActionStatus(`Comparing original (${state.origin.label}) — click Comparing Orig to return to edits`);
  } else {
    if (state.midiOut) sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    setActionStatus('Returned to your live edits', 'ok');
  }
}

function updateOriginDisplay() {
  const o = state.origin;
  if (o.kind === 'ram' && typeof o.bank === 'number' && typeof o.patchNum === 'number') {
    el.ledPresetNum.textContent = formatPatch3(o.bank, o.patchNum);
    el.ledPresetType.textContent = 'RAM';
    el.ledPresetType.className = 'led-badge ram';
  } else if (o.kind === 'rom' && typeof o.bank === 'number' && typeof o.patchNum === 'number') {
    el.ledPresetNum.textContent = formatPatch3(o.bank, o.patchNum);
    el.ledPresetType.textContent = 'ROM';
    el.ledPresetType.className = 'led-badge rom';
  } else {
    el.ledPresetNum.textContent = '---';
    el.ledPresetType.textContent = 'SCR';
    el.ledPresetType.className = 'led-badge scr';
  }

  el.originLabel.textContent = o.label;
  el.originDirty.classList.toggle('hidden', !state.scratchDirty);
  el.btnRevertScratch.disabled = !state.scratchDirty;
  refreshCompareUi();

  if (isWritableOrigin()) {
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store to #${formatPatch3(o.bank, o.patchNum)}`;
  } else {
    el.btnStoreOrigin.classList.add('hidden');
  }

  if (document.activeElement !== el.hwNameInput) {
    el.hwNameInput.value = displayedPatch().name || '';
  }
  updateSysExPreview();
}

function updateSysExPreview() {
  const sysex = encodePatchSysEx(displayedPatch(), { opcode: OPCODE_EDIT_BUFFER });
  el.sysexChecksum.textContent = sysex[273].toString(16).toUpperCase().padStart(2, '0') + 'H';
  el.sysexHexPreview.textContent = toHex(sysex);
}

function updateModCountBadge() {
  const count = displayedPatch().mods.filter((m) => m.src > 0 && m.dst > 0 && m.amt !== 0).length;
  el.modActiveCount.textContent = `${count} active mod ${count === 1 ? 'bus' : 'buses'}`;
}

function syncAllControlsFromPatch() {
  const activePatch = displayedPatch();
  for (const p of PARAMETERS) {
    const fn = controlUpdaters.get(p.byte);
    if (fn) fn(activePatch.params[p.byte]);
  }
  activePatch.mods.forEach((m, i) => {
    if (modUpdaters[i]) modUpdaters[i](m);
  });
  updateAllEnvelopes();
  updateModCountBadge();
  updateOriginDisplay();
}

function loadIntoScratch(patchObj, origin, { sendToSynth = true } = {}) {
  state.comparingOriginal = false;
  stashedParamEdits.clear();
  state.patch = clonePatch(patchObj);
  state.cleanPatch = clonePatch(patchObj);
  state.origin = { ...origin };
  state.scratchDirty = false;
  editThrottle.clear();
  persistScratch();
  syncAllControlsFromPatch();
  renderBankSidebar();

  if (sendToSynth && state.midiOut) {
    sendPatchToEditBuffer(state.patch, origin.label, { quiet: true });
  }
}

function markScratchChanged() {
  state.scratchDirty = isPatchModified();
  updateOriginDisplay();
  persistScratch();
}

function onUserParamChange(byteIdx, rawVal, isFinal, { keepStash = false } = {}) {
  if (state.comparingOriginal) return;
  if (!keepStash) stashedParamEdits.delete(byteIdx);
  const def = PARAM_BY_BYTE.get(byteIdx);
  if (!def) return;
  const val = clampParam(def, rawVal);
  const changed = state.patch.params[byteIdx] !== val;
  state.patch.params[byteIdx] = val;

  const fn = controlUpdaters.get(byteIdx);
  if (fn) fn(val);
  updateAllEnvelopes();
  updateSysExPreview();

  if (changed) markScratchChanged();

  // Always live: send 06H silently when MIDI Out is connected
  if (state.midiOut && (changed || isFinal)) {
    scheduleLiveEdit(`p:${def.param}`, () => encodeParamEdit(def.param, val), `Param #${def.param} ${def.shortName} = ${val}`, val, isFinal);
  }
}

function onUserModChange(path, mod, isFinal) {
  const cur = state.patch.mods[path];
  const changed = cur.src !== mod.src || cur.amt !== mod.amt || cur.dst !== mod.dst;
  state.patch.mods[path] = { ...mod };
  if (modUpdaters[path]) modUpdaters[path](mod);
  updateModCountBadge();
  updateSysExPreview();

  if (changed) markScratchChanged();

  if (state.midiOut && (changed || isFinal)) {
    const keyVal = `${mod.src}:${mod.amt}:${mod.dst}`;
    scheduleLiveEdit(
      `m:${path}`,
      () => encodeModEdit(path, mod.src, mod.amt, mod.dst),
      `Mod M${path}: ${MOD_SOURCES[mod.src]} (${mod.amt}) -> ${MOD_DESTINATIONS[mod.dst]}`,
      keyVal,
      isFinal
    );
  }
}

// ==================== UNSAVED CHANGES GUARD ====================
async function guardUnsavedChanges(nextActionLabel) {
  if (!state.scratchDirty) return true;

  const writable = isWritableOrigin();
  const choice = await promptUnsaved({
    originLabel: state.origin.label,
    writableOriginLabel: writable ? `#${formatPatch3(state.origin.bank, state.origin.patchNum)}` : null,
    nextActionLabel,
  });

  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  if (choice === 'store-origin' && writable) {
    await storeScratchToRam(state.origin.bank, state.origin.patchNum, state.patch.name);
    return true;
  }
  if (choice === 'store-as') {
    return openStoreToDialogAsync();
  }
  return false;
}

// ==================== MIDI TRANSMISSION ====================
function ensureMidiOut() {
  if (!state.midiOut) {
    setActionStatus('Select a MIDI Out port first', 'error');
    return false;
  }
  return true;
}

function sendRawMidi(bytes, description) {
  if (!ensureMidiOut()) return false;
  try {
    state.midiOut.send(bytes);
    logMidi('tx', description, bytes);
    return true;
  } catch (err) {
    logMidi('err', `Send failed: ${err.message}`);
    setActionStatus(`MIDI send error: ${err.message}`, 'error');
    return false;
  }
}

function scheduleLiveEdit(throttleKey, buildBytes, description, valueSig, isFinal) {
  if (!state.midiOut) return;
  const entry = editThrottle.get(throttleKey) || { lastSentAt: 0, lastVal: null, timer: null };
  const now = performance.now();

  if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }

  if (isFinal) {
    if (entry.lastVal !== valueSig) {
      sendRawMidi(buildBytes(), description);
      entry.lastSentAt = now;
      entry.lastVal = valueSig;
    }
    editThrottle.set(throttleKey, entry);
    return;
  }

  const elapsed = now - entry.lastSentAt;
  if (elapsed >= EDIT_MIN_INTERVAL_MS && entry.lastVal !== valueSig) {
    sendRawMidi(buildBytes(), description);
    entry.lastSentAt = now;
    entry.lastVal = valueSig;
  } else {
    entry.timer = setTimeout(() => {
      entry.timer = null;
      sendRawMidi(buildBytes(), description);
      entry.lastSentAt = performance.now();
      entry.lastVal = valueSig;
    }, Math.max(8, EDIT_MIN_INTERVAL_MS - elapsed));
  }
  editThrottle.set(throttleKey, entry);
}

function sendPatchToEditBuffer(patchObj = state.patch, label = '', { quiet = false } = {}) {
  if (!state.midiOut) {
    if (!quiet) ensureMidiOut();
    return false;
  }
  const sysex = encodePatchSysEx(patchObj, { opcode: OPCODE_EDIT_BUFFER });
  const desc = label
    ? `SysEx Edit Buffer (0DH) — ${label}`
    : `SysEx Edit Buffer (0DH) "${patchObj.name || 'UNTITLED'}"`;
  if (!sendRawMidi(sysex, desc)) return false;
  editThrottle.clear();
  if (!quiet) setActionStatus(`Sent "${patchObj.name || 'patch'}" to Matrix-1000 Edit Buffer`, 'ok');
  return true;
}

async function storeScratchToRam(targetBank, targetNum, hwName = null) {
  if (targetBank < 0 || targetBank > 1 || targetNum < 0 || targetNum > 99) return false;

  if (hwName !== null) {
    state.patch.name = String(hwName).trim().slice(0, 40);
  }
  const fullStr = formatPatch3(targetBank, targetNum);

  let sentHw = false;
  if (state.midiOut) {
    sendRawMidi(encodeSetBank(targetBank), `Set Bank ${targetBank}`);
    await new Promise((r) => setTimeout(r, 40));
    const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: targetNum });
    if (sendRawMidi(sysex, `Store Patch -> RAM #${fullStr} "${state.patch.name || 'UNTITLED'}"`)) {
      sentHw = true;
      await new Promise((r) => setTimeout(r, 50));
      sendRawMidi(encodeProgramChange(state.channel, targetNum), `Program Change -> #${fullStr}`);
    }
  }

  // Update matching slot in active 20-slot sidebar group if within range
  const idx = findGroupSlotIndex(targetBank, targetNum);
  if (idx >= 0) {
    const slot = state.workingBank.slots[idx];
    slot.patch = clonePatch(state.patch);
    slot.name = state.patch.name || slot.name || `Patch ${fullStr}`;
    slot.empty = false;
    slot.synced = sentHw;
    markBankModified(true);
  }

  const label = state.patch.name ? `RAM #${fullStr} · ${state.patch.name}` : `RAM #${fullStr}`;
  state.comparingOriginal = false;
  stashedParamEdits.clear();
  state.origin = { kind: 'ram', bank: targetBank, patchNum: targetNum, label };
  state.cleanPatch = clonePatch(state.patch);
  state.scratchDirty = false;
  editThrottle.clear();

  persistScratch();
  syncAllControlsFromPatch();
  renderBankSidebar();

  setActionStatus(
    sentHw
      ? `Stored "${state.patch.name || '#' + fullStr}" to RAM #${fullStr}${idx >= 0 ? ' & bank' : ''}`
      : `Stored "${state.patch.name || '#' + fullStr}" locally${idx >= 0 ? ' in bank' : ''} (offline)`,
    'ok'
  );
  return true;
}

async function fetchPatchFromHardware(bank, patchNum) {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  state.pendingFetchBank = bank;
  const fullStr = formatPatch3(bank, patchNum);
  sendRawMidi(encodeSetBank(bank), `Set Bank ${bank}`);
  await new Promise((r) => setTimeout(r, 40));
  sendRawMidi(encodeRequestPatch(patchNum), `Request Patch #${fullStr}`);
  setActionStatus(`Waiting for Patch #${fullStr} from Matrix-1000…`);

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    setActionStatus(`No SysEx reply for #${fullStr} — check Matrix-1000 MIDI OUT -> MIDI In`, 'error');
    logMidi('err', `Timed out waiting for Patch #${fullStr}`);
  }, 2500);
}

function fetchEditBufferFromHardware() {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch Edit Buffer', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  sendRawMidi(encodeRequestEditBuffer(), 'Request Edit Buffer (04H type=4)');
  setActionStatus('Waiting for Edit Buffer from Matrix-1000…');

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    setActionStatus('No Edit Buffer reply — check MIDI In/Out cables', 'error');
    logMidi('err', 'Timed out waiting for Edit Buffer');
  }, 2500);
}

// ==================== MIDI RECEIVE ====================
function handleMidiMessage(event) {
  const data = event.data;
  if (!data || data.length === 0) return;
  if (data[0] >= 0xF8) return;

  if (data[0] === 0xF0) {
    const decoded = decodePatchSysEx(data);
    if (decoded) {
      const cksumNote = decoded.checksumOk ? '' : ' [checksum mismatch]';
      const bank = state.pendingFetchBank;
      const fullStr = formatPatch3(bank, decoded.patchNum);
      const label = decoded.isEditBuffer
        ? `Edit Buffer "${decoded.patch.name}"${cksumNote}`
        : `Patch #${fullStr} "${decoded.patch.name}"${cksumNote}`;
      logMidi('rx', `Received ${label}`, data);

      if (state.bankFetchResolver) {
        state.bankFetchResolver(decoded);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }

      // Matrix-1000 hardware strips patch names in RAM; preserve local bank slot name if known
      let resolvedName = decoded.patch.name;
      if (!decoded.isEditBuffer && bank <= 1 && !resolvedName) {
        const localIdx = findGroupSlotIndex(bank, decoded.patchNum);
        if (localIdx >= 0 && state.workingBank.slots[localIdx]?.name) {
          resolvedName = state.workingBank.slots[localIdx].name;
          decoded.patch.name = resolvedName;
        }
      }

      const origin = decoded.isEditBuffer
        ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${resolvedName ? ' · ' + resolvedName : ''}` }
        : bank <= 1
        ? { kind: 'ram', bank, patchNum: decoded.patchNum, label: `RAM #${fullStr}${resolvedName ? ' · ' + resolvedName : ''}` }
        : { kind: 'rom', bank, patchNum: decoded.patchNum, label: `ROM #${fullStr}${resolvedName ? ' · ' + resolvedName : ''}` };

      loadIntoScratch(decoded.patch, origin, { sendToSynth: !decoded.isEditBuffer });
      setActionStatus(`Fetched ${label} into Scratch`, decoded.checksumOk ? 'ok' : 'error');
      return;
    }
    logMidi('rx', `SysEx (${data.length} bytes)`, data);
    return;
  }

  if ((data[0] & 0xF0) === 0xC0 && data.length >= 2) {
    const p = data[1] & 0x7F;
    const ch = (data[0] & 0x0F) + 1;
    logMidi('rx', `Program Change Ch ${ch} -> ${String(p).padStart(2, '0')}`, data);
  }
}

// ==================== WEB MIDI SETUP ====================
function populateMidiPorts() {
  const access = state.midiAccess;
  if (!access) return;

  const prefs = loadPrefs();
  const prevInId = state.midiIn?.id || '';
  const prevOutId = state.midiOut?.id || '';

  const inputs = Array.from(access.inputs.values());
  const outputs = Array.from(access.outputs.values());

  el.midiIn.innerHTML = '<option value="">— No MIDI In —</option>';
  for (const input of inputs) {
    const opt = document.createElement('option');
    opt.value = input.id;
    opt.textContent = input.name || `MIDI Input (${input.id})`;
    el.midiIn.appendChild(opt);
  }

  el.midiOut.innerHTML = '<option value="">— No MIDI Out —</option>';
  for (const output of outputs) {
    const opt = document.createElement('option');
    opt.value = output.id;
    opt.textContent = output.name || `MIDI Output (${output.id})`;
    el.midiOut.appendChild(opt);
  }

  const matchIn =
    inputs.find((p) => p.id === prevInId) ||
    inputs.find((p) => prefs.midiInName && p.name === prefs.midiInName) ||
    null;
  const matchOut =
    outputs.find((p) => p.id === prevOutId) ||
    outputs.find((p) => prefs.midiOutName && p.name === prefs.midiOutName) ||
    null;

  selectMidiIn(matchIn?.id || '', false);
  selectMidiOut(matchOut?.id || '', false);
}

function selectMidiIn(id, shouldSave = true) {
  if (state.midiIn) state.midiIn.onmidimessage = null;
  state.midiIn = id && state.midiAccess ? state.midiAccess.inputs.get(id) || null : null;
  el.midiIn.value = state.midiIn ? state.midiIn.id : '';
  if (state.midiIn) {
    state.midiIn.onmidimessage = handleMidiMessage;
    logMidi('info', `MIDI In connected: ${state.midiIn.name}`);
  }
  updateConnectionPill();
  if (shouldSave) savePrefs();
}

function selectMidiOut(id, shouldSave = true) {
  state.midiOut = id && state.midiAccess ? state.midiAccess.outputs.get(id) || null : null;
  el.midiOut.value = state.midiOut ? state.midiOut.id : '';
  editThrottle.clear();
  if (state.midiOut) {
    logMidi('info', `MIDI Out connected: ${state.midiOut.name}`);
  }
  updateConnectionPill();
  if (shouldSave) savePrefs();
}

function updateConnectionPill() {
  if (!state.midiAccess) return;
  if (state.midiOut && state.midiIn) {
    setMidiStatus('MIDI In & Out ready', 'ok');
  } else if (state.midiOut) {
    setMidiStatus('MIDI Out ready (no In)', 'ok');
  } else if (state.midiIn) {
    setMidiStatus('MIDI In ready (no Out)', 'warn');
  } else {
    const ins = state.midiAccess.inputs.size;
    const outs = state.midiAccess.outputs.size;
    setMidiStatus(ins + outs ? `Select port (${ins} in / ${outs} out)` : 'No MIDI ports', 'warn');
  }
}

async function initWebMIDI() {
  if (!navigator.requestMIDIAccess) {
    setMidiStatus('Web MIDI unsupported', 'err');
    showBanner(
      '<strong>Web MIDI API not available in this browser.</strong> Open this page in <strong>Chrome, Edge, or Opera</strong> over <code>localhost</code> or HTTPS to connect to your Oberheim Matrix-1000.'
    );
    return;
  }

  try {
    state.midiAccess = await navigator.requestMIDIAccess({ sysex: true });
    hideBanner();
    state.midiAccess.onstatechange = () => populateMidiPorts();
    populateMidiPorts();
    logMidi('info', 'Web MIDI initialized with SysEx enabled');
  } catch (err) {
    setMidiStatus('MIDI SysEx denied', 'err');
    showBanner(
      `<strong>Web MIDI SysEx access was blocked (${err.message}).</strong> Allow MIDI + SysEx permissions and serve over <code>http://localhost</code> or HTTPS.`
    );
    logMidi('err', `requestMIDIAccess({ sysex: true }) failed: ${err.message}`);
  }
}

// ==================== MUSICAL TEMPLATES, RANDOMIZER & SYX ====================
async function applyTemplate(templateKey, label) {
  if (!(await guardUnsavedChanges(`load ${label}`))) return;
  const patch = createInitPatch(templateKey);
  loadIntoScratch(patch, { kind: 'init', bank: null, patchNum: null, label });
  setActionStatus(`Loaded ${label} into Scratch`, 'ok');
}

async function randomizePatch() {
  if (!(await guardUnsavedChanges('load a random patch'))) return;
  const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  const patch = createInitPatch('saw');
  patch.name = `RND ${String(randInt(100, 999))}`;
  const p = patch.params;

  p[9]  = [12, 24, 24, 36][randInt(0, 3)];
  p[10] = randInt(0, 48);
  p[11] = randInt(12, 52);
  p[13] = [1, 2, 2, 3][randInt(0, 3)];

  p[14] = [12, 24, 24, 31, 36][randInt(0, 4)];
  p[15] = randInt(0, 48);
  p[16] = randInt(12, 52);
  p[18] = [1, 2, 2, 3, 6][randInt(0, 4)];
  p[19] = randInt(-10, 10);

  p[20] = Math.random() < 0.35 ? 63 : randInt(18, 46); // Often 1-osc (DCO 1 = 63) or rich mix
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

  loadIntoScratch(patch, { kind: 'random', bank: null, patchNum: null, label: `Random · ${patch.name}` });
  setActionStatus(`Generated musical random patch "${patch.name}"`, 'ok');
}

function exportSingleSyx() {
  const num = isWritableOrigin() ? state.origin.patchNum : 0;
  const bank = isWritableOrigin() ? state.origin.bank : 0;
  const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: num });
  const slug = sanitizeFilename(state.patch.name || 'patch');
  const filename = `m1000-${formatPatch3(bank, num)}-${slug}.syx`;
  triggerDownload(filename, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${filename} (275 bytes)`, 'ok');
}

async function importSingleOrBankSyx(file) {
  if (!file) return;
  if (!(await guardUnsavedChanges(`import ${file.name}`))) return;
  const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
  if (patches.length === 0) {
    setActionStatus('No valid 275-byte Matrix-1000 / Matrix-6 SysEx patches found', 'error');
    return;
  }
  if (patches.length > 1) {
    const imported = bankFromSysExPatches(patches, file.name.replace(/\.syx$/i, ''), state.workingBank.groupId);
    loadBankIntoWorkspace(imported, null, '');
    setActionStatus(`Imported ${countPopulatedSlots(imported)} patches from ${file.name} into 20-slot group`, 'ok');
    return;
  }
  const p = clonePatch(patches[0].patch);
  loadIntoScratch(p, {
    kind: 'file',
    bank: null,
    patchNum: null,
    label: `${file.name.slice(0, 22)}${p.name ? ' · ' + p.name : ''}`,
  });
  setActionStatus(`Imported "${p.name || file.name}" into Scratch`, 'ok');
}

// ==================== 20-SLOT RAM GROUP MANAGER ====================
function markBankModified(dirtyOnDisk = true) {
  saveWorkingBank(state.workingBank);
  if (dirtyOnDisk) state.fileDirty = true;
  updateBankFileStatus();
}

function updateBankFileStatus() {
  const pill = el.bankFileStatus;
  if (state.activeFileName) {
    pill.textContent = `${state.fileDirty ? '● ' : ''}${state.activeFileName}`;
    pill.className = `bank-file-pill ${state.fileDirty ? 'dirty' : 'linked'}`;
    pill.title = state.fileDirty
      ? `Modified locally — click Save (Cmd/Ctrl+S) to write to ${state.activeFileName}`
      : `Saved in sync with ${state.activeFileName}`;
  } else {
    pill.textContent = state.fileDirty ? '● Local auto-save (unsaved to disk)' : 'Local auto-save';
    pill.className = `bank-file-pill ${state.fileDirty ? 'dirty' : ''}`;
  }
}

async function selectGroupSlot(slotIdx, { skipConfirm = false, sendToSynth = true } = {}) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
  const fullStr = formatPatch3(addr.bank, addr.patchNum);
  if (!skipConfirm && !(await guardUnsavedChanges(`load RAM #${fullStr}`))) return;

  const slot = state.workingBank.slots[slotIdx];
  const displayName = slot.name || slot.patch.name;
  const label = displayName ? `RAM #${fullStr} · ${displayName}` : `RAM #${fullStr}`;
  const patchToLoad = clonePatch(slot.patch);
  patchToLoad.name = displayName || '';
  loadIntoScratch(
    patchToLoad,
    { kind: 'ram', bank: addr.bank, patchNum: addr.patchNum, label },
    { sendToSynth }
  );
  setActionStatus(`Loaded ${label} into Scratch`);
}

function beginInlineSlotRename(slotIdx, rowEl) {
  const slot = state.workingBank.slots[slotIdx];
  const nameEl = rowEl.querySelector('.slot-name');
  if (!nameEl) return;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'slot-name-input';
  input.maxLength = 40;
  input.value = slot.name || slot.patch.name || '';
  input.placeholder = 'Patch name…';
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (commit) => {
    if (finished) return;
    finished = true;
    if (commit) {
      const trimmed = input.value.trim().slice(0, 40);
      slot.name = trimmed;
      slot.patch.name = trimmed;
      if (trimmed) slot.empty = false;
      slot.synced = false;
      markBankModified(true);
      const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
      if (isWritableOrigin() && state.origin.bank === addr.bank && state.origin.patchNum === addr.patchNum) {
        const fullStr = formatPatch3(addr.bank, addr.patchNum);
        state.origin.label = trimmed ? `RAM #${fullStr} · ${trimmed}` : `RAM #${fullStr}`;
        if (!state.scratchDirty) {
          state.patch.name = trimmed;
          state.cleanPatch.name = trimmed;
        }
        persistScratch();
        updateOriginDisplay();
      }
    }
    renderBankSidebar();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    e.stopPropagation();
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

function swapGroupSlots(fromIdx, toIdx) {
  if (fromIdx === toIdx) return;
  const tmp = state.workingBank.slots[fromIdx];
  state.workingBank.slots[fromIdx] = state.workingBank.slots[toIdx];
  state.workingBank.slots[toIdx] = tmp;
  state.workingBank.slots[fromIdx].synced = false;
  state.workingBank.slots[toIdx].synced = false;
  markBankModified(true);
  renderBankSidebar();
  setActionStatus(`Swapped slots ${fromIdx + 1} <-> ${toIdx + 1}`, 'ok');
}

function renderBankSidebar() {
  const bank = state.workingBank;
  if (!bank) return;

  el.bankNameInput.value = bank.name || '';
  el.ramGroupSelect.value = String(bank.groupId);
  el.bankSlotCount.textContent = `${countPopulatedSlots(bank)} / ${GROUP_SIZE}`;
  el.archiveCount.textContent = String(state.archives.length);
  updateBankFileStatus();
  el.btnPasteSlot.disabled = !state.copiedSlot;

  for (let i = 0; i < GROUP_SIZE; i++) {
    const opt = el.browserDestSlot.options[i];
    if (!opt) continue;
    const addr = slotToHardwareAddress(bank.groupId, i);
    const s = bank.slots[i];
    const lbl = s.name || s.patch.name;
    opt.textContent = lbl ? `#${formatPatch3(addr.bank, addr.patchNum)} (${lbl})` : `#${formatPatch3(addr.bank, addr.patchNum)}`;
  }

  let dragSourceIdx = null;
  const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
  el.bankSlotList.innerHTML = '';

  for (let i = 0; i < GROUP_SIZE; i++) {
    const slot = bank.slots[i];
    const addr = slotToHardwareAddress(bank.groupId, i);
    const fullStr = formatPatch3(addr.bank, addr.patchNum);
    const isActive = activeIdx === i;

    const row = document.createElement('div');
    row.className = `bank-slot-row${isActive ? ' active' : ''}${slot.empty ? ' empty' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    row.draggable = true;
    row.title = `RAM #${fullStr} — click to load into Scratch, double-click to rename, drag to swap`;

    const numEl = document.createElement('span');
    numEl.className = 'slot-num';
    numEl.textContent = fullStr;

    const nameEl = document.createElement('span');
    nameEl.className = 'slot-name';
    nameEl.textContent = slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Patch ${fullStr}`);

    const metaEl = document.createElement('span');
    metaEl.className = 'slot-meta';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'slot-rename-btn';
    renameBtn.title = `Rename #${fullStr}`;
    renameBtn.textContent = '✎';
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      beginInlineSlotRename(i, row);
    });

    const dotEl = document.createElement('span');
    dotEl.className = `slot-dot${slot.synced ? ' synced' : slot.empty ? '' : ' modified'}`;
    dotEl.title = slot.synced ? 'Synced with Matrix-1000' : slot.empty ? 'Empty slot' : 'Stored locally';

    metaEl.append(renameBtn, dotEl);
    row.append(numEl, nameEl, metaEl);

    row.addEventListener('click', () => selectGroupSlot(i));
    row.addEventListener('dblclick', (e) => { e.stopPropagation(); beginInlineSlotRename(i, row); });
    row.addEventListener('dragstart', (e) => {
      dragSourceIdx = i;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    });
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drag-over'); });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const from = dragSourceIdx ?? Number(e.dataTransfer.getData('text/plain'));
      if (from >= 0 && from < GROUP_SIZE) swapGroupSlots(from, i);
    });

    el.bankSlotList.appendChild(row);
  }
}

function setBankProgress(visible, pct = 0, text = '') {
  el.bankProgress.classList.toggle('hidden', !visible);
  el.bankProgressBar.style.width = `${pct}%`;
  el.bankProgressText.textContent = text;
}

async function sendWholeGroupToHardware() {
  if (state.bankTransferActive) return;
  if (!ensureMidiOut()) return;

  const g = getGroupInfo(state.workingBank.groupId);
  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnSendBank.disabled = true;
  el.btnFetchBank.disabled = true;

  try {
    state.midiOut.send(encodeSetBank(g.bank));
    await new Promise((r) => setTimeout(r, 45));

    for (let i = 0; i < GROUP_SIZE; i++) {
      if (state.bankTransferCancel) break;
      const slot = state.workingBank.slots[i];
      const patchNum = g.start + i;
      state.midiOut.send(encodePatchSysEx(slot.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum }));
      slot.synced = true;
      const pct = Math.round(((i + 1) / GROUP_SIZE) * 100);
      setBankProgress(true, pct, `Storing #${formatPatch3(g.bank, patchNum)} (${i + 1}/20)…`);
      await new Promise((r) => setTimeout(r, 120));
    }

    // Re-send active scratch patch to Edit Buffer so Matrix-1000 continues sounding like Scratch
    sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    logMidi('tx', `Stored 20-slot patch group ${g.label} to Matrix-1000`);
    setActionStatus(`Stored ${g.label} to Matrix-1000 (ensure Memory Protect is OFF)`, 'ok');
  } catch (err) {
    logMidi('err', `Group store error: ${err.message}`);
    setActionStatus(`Store Group failed: ${err.message}`, 'error');
  } finally {
    state.bankTransferActive = false;
    el.btnSendBank.disabled = false;
    el.btnFetchBank.disabled = false;
    setTimeout(() => setBankProgress(false), 700);
  }
}

function requestPatchAsync(patchNum, timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      state.bankFetchResolver = null;
      resolve(null);
    }, timeoutMs);

    state.bankFetchResolver = (decoded) => {
      if (settled || decoded.isEditBuffer || decoded.patchNum !== patchNum) return;
      settled = true;
      clearTimeout(timer);
      state.bankFetchResolver = null;
      resolve(decoded);
    };

    state.midiOut.send(encodeRequestPatch(patchNum));
  });
}

async function fetchWholeGroupFromHardware() {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch Group', 'error');
    return;
  }

  const g = getGroupInfo(state.workingBank.groupId);
  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnSendBank.disabled = true;
  el.btnFetchBank.textContent = 'Cancel';

  let fetched = 0;
  try {
    state.pendingFetchBank = g.bank;
    state.midiOut.send(encodeSetBank(g.bank));
    await new Promise((r) => setTimeout(r, 45));

    for (let i = 0; i < GROUP_SIZE; i++) {
      if (state.bankTransferCancel) break;
      const patchNum = g.start + i;
      const fullStr = formatPatch3(g.bank, patchNum);
      const pct = Math.round(((i + 1) / GROUP_SIZE) * 100);
      setBankProgress(true, pct, `Fetching #${fullStr} (${i + 1}/20)…`);

      const decoded = await requestPatchAsync(patchNum, 1500);
      if (decoded) {
        fetched++;
        const slot = state.workingBank.slots[i];
        const keptName = decoded.patch.name || slot.name || `Patch ${fullStr}`;
        slot.patch = clonePatch(decoded.patch);
        slot.patch.name = keptName;
        slot.name = keptName;
        slot.empty = false;
        slot.synced = true;
      }
      await new Promise((r) => setTimeout(r, 30));
    }

    if (fetched > 0) {
      saveWorkingBank(state.workingBank);
      state.fileDirty = false;
      updateBankFileStatus();
      renderBankSidebar();
      setActionStatus(
        state.bankTransferCancel
          ? `Fetch canceled (${fetched}/20 slots loaded)`
          : `Fetched ${fetched}/20 slots from ${g.label}`,
        'ok'
      );
    } else {
      setActionStatus('No SysEx responses received — check Matrix-1000 MIDI OUT -> MIDI In', 'error');
    }
  } finally {
    state.bankFetchResolver = null;
    state.bankTransferActive = false;
    state.bankTransferCancel = false;
    el.btnSendBank.disabled = false;
    el.btnFetchBank.textContent = 'Fetch Group';
    setTimeout(() => setBankProgress(false), 700);
  }
}

// ==================== STORE TO… DIALOG ====================
function openStoreToDialogAsync() {
  return new Promise((resolve) => {
    state.pendingStoreResolve = resolve;
    let defBank = 0;
    let defNum = 0;
    if (isWritableOrigin()) {
      defBank = state.origin.bank;
      defNum = state.origin.patchNum;
    } else {
      const emptyIdx = state.workingBank.slots.findIndex((s) => s.empty);
      const addr = slotToHardwareAddress(state.workingBank.groupId, emptyIdx >= 0 ? emptyIdx : 0);
      defBank = addr.bank;
      defNum = addr.patchNum;
    }
    el.storeBankSelect.value = String(defBank);
    el.storePatchSelect.value = String(defNum);
    el.storeNameInput.value = state.patch.name || '';
    el.storeDialog.showModal();
    el.storeNameInput.focus();
    el.storeNameInput.select();
  });
}

function finishStoreDialog(stored) {
  if (el.storeDialog.open) el.storeDialog.close();
  const r = state.pendingStoreResolve;
  state.pendingStoreResolve = null;
  if (r) r(stored);
}

// ==================== MUSIC DRIVE FILE I/O ====================
function loadBankIntoWorkspace(bank, fileHandle = null, fileName = '') {
  state.workingBank = bank;
  state.activeFileHandle = fileHandle;
  state.activeFileName = fileName;
  state.fileDirty = false;
  saveWorkingBank(bank);
  saveRememberedFileHandle(fileHandle);

  const firstPopulated = bank.slots.findIndex((s) => !s.empty);
  selectGroupSlot(firstPopulated >= 0 ? firstPopulated : 0, { skipConfirm: true, sendToSynth: false });
}

async function openBankFromFileObject(file, handle = null) {
  if (!file) return;
  try {
    if (/\.syx$/i.test(file.name)) {
      const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
      if (patches.length === 0) {
        setActionStatus('No valid Matrix-1000/6 SysEx patches found in file', 'error');
        return;
      }
      const bank = bankFromSysExPatches(patches, file.name.replace(/\.syx$/i, ''), state.workingBank.groupId);
      loadBankIntoWorkspace(bank, null, '');
      setActionStatus(`Loaded ${countPopulatedSlots(bank)} patches from ${file.name}`, 'ok');
    } else {
      const bank = parseBankJson(await file.text());
      loadBankIntoWorkspace(bank, handle, handle ? file.name : '');
      setActionStatus(`Opened group "${bank.name}" from ${file.name}`, 'ok');
    }
  } catch (err) {
    setActionStatus(`Could not open ${file.name}: ${err.message}`, 'error');
  }
}

async function openBankFromDisk() {
  if (!(await guardUnsavedChanges('open another group'))) return;
  if (supportsFileSystemAccess()) {
    try {
      const { handle, file } = await pickOpenBankFile();
      await openBankFromFileObject(file, /\.syx$/i.test(file.name) ? null : handle);
    } catch (err) {
      if (err.name !== 'AbortError') setActionStatus(`Open failed: ${err.message}`, 'error');
    }
  } else {
    el.fileOpenBank.click();
  }
}

async function saveBankToDisk(forceSaveAs = false) {
  const jsonText = serializeBankJson(state.workingBank);
  const suggestedName = `${sanitizeFilename(state.workingBank.name)}.m1000bank.json`;

  if (supportsFileSystemAccess()) {
    try {
      let handle = forceSaveAs ? null : state.activeFileHandle;
      if (!handle) handle = await pickSaveBankFile(suggestedName);
      await writeTextToHandle(handle, jsonText);
      state.activeFileHandle = handle;
      state.activeFileName = handle.name;
      state.fileDirty = false;
      saveRememberedFileHandle(handle);
      updateBankFileStatus();
      setActionStatus(`Saved group to ${handle.name}`, 'ok');
      return true;
    } catch (err) {
      if (err.name === 'AbortError') return false;
      setActionStatus(`Save failed: ${err.message}`, 'error');
      return false;
    }
  } else {
    triggerDownload(suggestedName, jsonText, 'application/json');
    state.fileDirty = false;
    updateBankFileStatus();
    setActionStatus(`Downloaded ${suggestedName}`, 'ok');
    return true;
  }
}

function exportWholeGroupSyx() {
  const bytes = encodeBankSysEx(state.workingBank);
  const g = getGroupInfo(state.workingBank.groupId);
  const rangeTag = `${formatPatch3(g.bank, g.start)}-${formatPatch3(g.bank, g.start + 19)}`;
  const filename = `${sanitizeFilename(state.workingBank.name)}-${rangeTag}.syx`;
  triggerDownload(filename, bytes, 'application/octet-stream');
  setActionStatus(`Exported 20-slot SysEx (${bytes.length} bytes) -> ${filename}`, 'ok');
}

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
async function openStashDialog() {
  if (!(await guardUnsavedChanges('archive this group'))) return;
  const today = todayDateString();
  const cur = (state.workingBank.name || 'Matrix Group').trim();
  el.stashArchiveName.value = /^\d{4}-\d{2}-\d{2}/.test(cur) ? cur : `${today} ${cur}`;
  el.stashNextName.value = `${today} Matrix Group`;
  el.stashDialog.showModal();
  el.stashArchiveName.focus();
  el.stashArchiveName.select();
}

async function confirmStashAndNew(e) {
  e.preventDefault();
  const archiveName = el.stashArchiveName.value.trim() || `${todayDateString()} Matrix Bank`;
  const nextName = el.stashNextName.value.trim() || `${todayDateString()} Matrix Bank`;
  const shouldDownload = el.chkStashDownload.checked;

  const { snapshot, archives } = addBankToArchive(state.workingBank, archiveName);
  state.archives = archives;
  el.stashDialog.close();

  if (shouldDownload) {
    const jsonText = serializeBankJson(snapshot);
    const filename = `${sanitizeFilename(archiveName)}.m1000bank.json`;
    if (supportsFileSystemAccess()) {
      try {
        const handle = await pickSaveBankFile(filename);
        await writeTextToHandle(handle, jsonText);
      } catch (err) {
        if (err.name !== 'AbortError') triggerDownload(filename, jsonText, 'application/json');
      }
    } else {
      triggerDownload(filename, jsonText, 'application/json');
    }
  }

  loadBankIntoWorkspace(createEmptyBank(nextName, state.workingBank.groupId), null, '');
  setActionStatus(`Archived "${archiveName}" & started fresh 20-slot group`, 'ok');
}

function getAllBrowserBanks() {
  const archived = state.archives.map((b) => ({ ...b, _source: 'archive' }));
  const external = state.sessionRefBanks.map((b) => ({ ...b, _source: 'file' }));
  return [...external, ...archived];
}

function openBankBrowserDialog() {
  const curIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : 0;
  el.browserDestSlot.value = String(curIdx >= 0 ? curIdx : 0);
  const all = getAllBrowserBanks();
  if (!state.selectedBrowserBankId || !all.some((b) => b.id === state.selectedBrowserBankId)) {
    state.selectedBrowserBankId = all[0]?.id || null;
  }
  renderBankBrowser();
  el.bankBrowserDialog.showModal();
}

function renderBankBrowser() {
  const all = getAllBrowserBanks();
  el.browserBankList.innerHTML = '';

  if (all.length === 0) {
    el.browserBankList.innerHTML =
      '<div class="browser-empty-msg">No archived groups yet.<br/>Use <strong>Archive &amp; New</strong> or <strong>Open File from Disk…</strong>.</div>';
  } else {
    for (const b of all) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `browser-bank-item${b.id === state.selectedBrowserBankId ? ' selected' : ''}`;
      const badge = b._source === 'file' ? 'Disk' : b.created || 'Archived';
      btn.innerHTML = `<span class="b-name"></span><span class="b-meta"></span>`;
      btn.querySelector('.b-name').textContent = b.name;
      btn.querySelector('.b-meta').textContent = `${badge} · ${countPopulatedSlots(b)}/20 patches`;
      btn.addEventListener('click', () => { state.selectedBrowserBankId = b.id; renderBankBrowser(); });
      el.browserBankList.appendChild(btn);
    }
  }

  const selected = all.find((b) => b.id === state.selectedBrowserBankId) || null;
  el.browserPatchList.innerHTML = '';

  if (!selected) {
    el.browserSelectedTitle.textContent = 'Select a group';
    el.browserSelectedMeta.textContent = '';
    el.btnBrowserLoadWhole.disabled = true;
    el.btnBrowserDelete.disabled = true;
    el.browserPatchList.innerHTML = '<div class="browser-empty-msg">Choose a group on the left, or open any saved file from disk.</div>';
    return;
  }

  el.browserSelectedTitle.textContent = selected.name;
  el.browserSelectedMeta.textContent = `${countPopulatedSlots(selected)}/20 populated`;
  el.btnBrowserLoadWhole.disabled = false;
  el.btnBrowserDelete.disabled = selected._source !== 'archive';

  const destIdx = Number(el.browserDestSlot.value) || 0;
  const destAddr = slotToHardwareAddress(state.workingBank.groupId, destIdx);
  const destLabel = formatPatch3(destAddr.bank, destAddr.patchNum);

  for (let i = 0; i < GROUP_SIZE; i++) {
    const slot = selected.slots[i];
    const row = document.createElement('div');
    row.className = `browser-patch-row${slot.empty ? ' empty' : ''}`;

    const num = document.createElement('span');
    num.className = 'slot-num';
    num.textContent = String(i + 1).padStart(2, '0');

    const name = document.createElement('span');
    name.className = 'slot-name';
    name.textContent = slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Slot ${i + 1}`);

    const btnAudition = document.createElement('button');
    btnAudition.type = 'button';
    btnAudition.className = 'btn btn-mini';
    btnAudition.textContent = '♪ Audition';
    btnAudition.title = 'Send directly to Matrix-1000 Edit Buffer (0DH) without modifying RAM or your working bank';
    btnAudition.addEventListener('click', () => {
      sendPatchToEditBuffer(slot.patch, `${slot.name || slot.patch.name || 'Audition'} (Borrow)`);
    });

    const btnPull = document.createElement('button');
    btnPull.type = 'button';
    btnPull.className = 'btn btn-mini btn-secondary';
    btnPull.textContent = `Pull → #${destLabel}`;
    btnPull.addEventListener('click', () => {
      const targetIdx = Number(el.browserDestSlot.value) || 0;
      const target = state.workingBank.slots[targetIdx];
      target.patch = clonePatch(slot.patch);
      target.name = slot.name || slot.patch.name || `Pulled ${i + 1}`;
      target.empty = false;
      target.synced = false;
      markBankModified(true);
      renderBankSidebar();
      const addr = slotToHardwareAddress(state.workingBank.groupId, targetIdx);
      setActionStatus(`Pulled "${target.name}" into group slot #${formatPatch3(addr.bank, addr.patchNum)}`, 'ok');
      for (let next = targetIdx + 1; next < GROUP_SIZE; next++) {
        if (state.workingBank.slots[next].empty) { el.browserDestSlot.value = String(next); break; }
      }
      renderBankBrowser();
    });

    row.append(num, name, btnAudition, btnPull);
    el.browserPatchList.appendChild(row);
  }
}

async function openReferenceBankFile(file) {
  if (!file) return;
  try {
    let bank;
    if (/\.syx$/i.test(file.name)) {
      const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
      if (patches.length === 0) {
        setActionStatus('No valid Matrix-1000/6 SysEx patches found in file', 'error');
        return;
      }
      bank = bankFromSysExPatches(patches, file.name, state.workingBank.groupId);
    } else {
      bank = parseBankJson(await file.text());
    }
    bank.id = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.sessionRefBanks.unshift(bank);
    state.selectedBrowserBankId = bank.id;
    renderBankBrowser();
    setActionStatus(`Opened reference bank "${bank.name}"`, 'ok');
  } catch (err) {
    setActionStatus(`Could not read ${file.name}: ${err.message}`, 'error');
  }
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  el.midiIn.addEventListener('change', () => { selectMidiIn(el.midiIn.value); el.midiIn.blur(); });
  el.midiOut.addEventListener('change', () => { selectMidiOut(el.midiOut.value); el.midiOut.blur(); });
  el.midiChannel.addEventListener('change', () => {
    state.channel = Number(el.midiChannel.value);
    el.midiChannel.blur();
    savePrefs();
    setActionStatus(`MIDI Channel set to ${state.channel}`);
  });
  el.btnRefreshMidi.addEventListener('click', () => {
    if (state.midiAccess) { populateMidiPorts(); setActionStatus('Refreshed MIDI ports'); }
    else initWebMIDI();
  });

  // Top toolbar actions
  el.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', state.sidebarOpen ? 'true' : 'false');
    savePrefs();
  });

  el.hwNameInput.addEventListener('input', () => {
    const clean = el.hwNameInput.value.slice(0, 40);
    if (state.patch.name !== clean) {
      state.patch.name = clean;
      markScratchChanged();
    }
  });

  el.btnResend.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    sendPatchToEditBuffer(state.patch, `Resend ${state.origin.label}`);
  });

  el.btnStoreOrigin.addEventListener('click', () => {
    if (!isWritableOrigin()) return;
    storeScratchToRam(state.origin.bank, state.origin.patchNum, state.patch.name);
  });

  el.btnStoreTo.addEventListener('click', () => openStoreToDialogAsync());

  el.storeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bank = Number(el.storeBankSelect.value);
    const num = Number(el.storePatchSelect.value);
    const name = el.storeNameInput.value;
    await storeScratchToRam(bank, num, name);
    finishStoreDialog(true);
  });
  el.btnStoreCancel.addEventListener('click', () => finishStoreDialog(false));
  el.storeDialog.addEventListener('cancel', () => finishStoreDialog(false));

  // Fetch From… dialog
  el.btnFetchFrom.addEventListener('click', () => {
    if (typeof state.origin.bank === 'number') el.fetchBankSelect.value = String(state.origin.bank);
    if (typeof state.origin.patchNum === 'number') el.fetchPatchSelect.value = String(state.origin.patchNum);
    el.fetchDialog.showModal();
  });
  el.btnFetchClose.addEventListener('click', () => el.fetchDialog.close());
  el.btnFetchSelectOnly.addEventListener('click', async () => {
    if (!ensureMidiOut()) return;
    const b = Number(el.fetchBankSelect.value);
    const p = Number(el.fetchPatchSelect.value);
    sendRawMidi(encodeSetBank(b), `Set Bank ${b}`);
    await new Promise((r) => setTimeout(r, 35));
    sendRawMidi(encodeProgramChange(state.channel, p), `Program Change -> #${formatPatch3(b, p)}`);
    setActionStatus(`Selected #${formatPatch3(b, p)} on Matrix-1000`, 'ok');
  });
  el.btnFetchEditbuf.addEventListener('click', async () => {
    el.fetchDialog.close();
    if (!(await guardUnsavedChanges('fetch Edit Buffer'))) return;
    fetchEditBufferFromHardware();
  });
  el.btnFetchConfirm.addEventListener('click', async () => {
    const b = Number(el.fetchBankSelect.value);
    const p = Number(el.fetchPatchSelect.value);
    el.fetchDialog.close();
    if (!(await guardUnsavedChanges(`fetch Patch #${formatPatch3(b, p)}`))) return;
    fetchPatchFromHardware(b, p);
  });

  // Utility strip
  el.btnCompareScratch.addEventListener('click', toggleCompareOriginal);

  el.btnRevertScratch.addEventListener('click', () => {
    if (!state.scratchDirty) return;
    const wasComparing = state.comparingOriginal;
    loadIntoScratch(state.cleanPatch, state.origin, { sendToSynth: !wasComparing });
    setActionStatus(`Reverted Scratch to ${state.origin.label}`, 'ok');
  });

  // 1-Osc MAX Mode shortcut (Mix = 63 is 100% DCO 1 on Matrix-1000)
  el.btnOneOscMode.addEventListener('click', () => {
    onUserParamChange(20, 63, true);
    if (state.patch.params[13] === 0) onUserParamChange(13, 2, true);
    setActionStatus('1-Osc Mode: Mix = DCO 1 only (hw 63)', 'ok');
  });

  // Deep Dive tabs
  document.querySelectorAll('.deep-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.dataset.tab;
      document.querySelectorAll('.deep-tab').forEach((b) => {
        const active = b === tabBtn;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.querySelectorAll('.deep-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${target}`);
      });
    });
  });

  kbdController = createKeyboardController({
    getEnabled: () => state.kbdPlay,
    setEnabled: (v) => { state.kbdPlay = v; savePrefs(); },
    getBaseNote: () => state.kbdBaseNote,
    setBaseNote: (n) => { state.kbdBaseNote = n; savePrefs(); },
    getChannel: () => state.channel,
    hasMidiOut: () => Boolean(state.midiOut),
    ensureMidiOut,
    sendRawMidi,
    setStatus: setActionStatus,
    isBlockingModalOpen: () =>
      el.stashDialog.open || el.storeDialog.open || el.storeGroupDialog.open || el.unsavedDialog.open,
    isEscapeBlocked: () => el.bankBrowserDialog.open || el.fetchDialog.open,
    elements: {
      chkKbdPlay: el.chkKbdPlay,
      kbdToggleLabel: el.kbdToggleLabel,
      kbdOctLabel: el.kbdOctLabel,
      btnOctDown: el.btnOctDown,
      btnOctUp: el.btnOctUp,
      btnTestNote: el.btnTestNote,
    },
  });
  kbdController.bind();

  el.btnInitSaw.addEventListener('click', () => applyTemplate('saw', 'Init 1-Osc Saw'));
  el.btnInitBrass.addEventListener('click', () => applyTemplate('brass', 'Init 2-Osc Brass'));
  el.btnInitPad.addEventListener('click', () => applyTemplate('pad', 'Init PWM Pad'));
  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportSingleSyx);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', (e) => { importSingleOrBankSyx(e.target.files?.[0]); e.target.value = ''; });

  // Sidebar controls
  el.bankNameInput.addEventListener('input', () => {
    state.workingBank.name = el.bankNameInput.value;
    markBankModified(true);
  });

  el.ramGroupSelect.addEventListener('change', async () => {
    const prevId = state.workingBank.groupId;
    const nextGroup = getGroupInfo(Number(el.ramGroupSelect.value));
    el.ramGroupSelect.blur();
    if (nextGroup.id === prevId) return;
    if (state.bankTransferActive) {
      el.ramGroupSelect.value = String(prevId);
      return;
    }

    if (!(await guardUnsavedChanges(`switch to ${nextGroup.label}`))) {
      el.ramGroupSelect.value = String(prevId);
      return;
    }

    if (state.fileDirty) {
      const curGroup = getGroupInfo(prevId);
      const choice = await promptUnsaved({
        title: 'Unsaved Patch Group Changes',
        message: `Patch group "${state.workingBank.name}" (${curGroup.label}) has unsaved local edits. What would you like to do before you switch to ${nextGroup.label}?`,
        primaryLabel: state.midiOut ? 'Store Group' : null,
        secondaryLabel: 'Save to Disk…',
        discardLabel: 'Discard Changes',
      });
      if (choice === 'cancel') {
        el.ramGroupSelect.value = String(prevId);
        return;
      }
      if (choice === 'store-origin') {
        await sendWholeGroupToHardware();
      } else if (choice === 'store-as') {
        const saved = await saveBankToDisk(false);
        if (!saved) {
          el.ramGroupSelect.value = String(prevId);
          return;
        }
      }
    }

    // Clear previous group's phantom names immediately and switch to new range
    const fresh = createEmptyBank(nextGroup.label, nextGroup.id);
    for (let i = 0; i < GROUP_SIZE; i++) {
      fresh.slots[i] = createEmptySlot(i, null);
    }
    state.workingBank = fresh;
    state.activeFileHandle = null;
    state.activeFileName = '';
    state.fileDirty = false;
    saveWorkingBank(state.workingBank);
    updateBankFileStatus();
    renderBankSidebar();

    if (state.midiIn && state.midiOut) {
      await fetchWholeGroupFromHardware();
    } else {
      setActionStatus(`Switched to ${nextGroup.label} (connect MIDI In & Out to fetch)`);
    }
  });

  el.btnSendBank.addEventListener('click', (e) => {
    if (e.altKey && !state.bankTransferActive) {
      el.storeGroupRangeSelect.value = String(state.workingBank.groupId);
      el.storeGroupDialog.showModal();
      el.storeGroupRangeSelect.focus();
      return;
    }
    sendWholeGroupToHardware();
  });
  el.btnFetchBank.addEventListener('click', fetchWholeGroupFromHardware);

  el.btnStoreGroupCancel.addEventListener('click', () => el.storeGroupDialog.close());
  el.storeGroupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const targetGroup = getGroupInfo(Number(el.storeGroupRangeSelect.value));
    el.storeGroupDialog.close();
    state.workingBank.groupId = targetGroup.id;
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    sendWholeGroupToHardware();
  });

  // Live Option/Alt preview on Store Group button
  const updateAltStoreLabel = (altDown) => {
    if (!state.bankTransferActive) {
      el.btnSendBank.textContent = altDown ? 'Store Group To…' : 'Store Group';
    }
  };
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt') updateAltStoreLabel(true); });
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt') updateAltStoreLabel(false); });
  window.addEventListener('blur', () => updateAltStoreLabel(false));

  el.btnCopySlot.addEventListener('click', () => {
    state.copiedSlot = { label: state.origin.label, patch: clonePatch(state.patch) };
    el.btnPasteSlot.disabled = false;
    setActionStatus(`Copied "${state.copiedSlot.label}"`);
  });

  el.btnPasteSlot.addEventListener('click', async () => {
    if (!state.copiedSlot) return;
    if (!(await guardUnsavedChanges('paste into Scratch'))) return;
    loadIntoScratch(state.copiedSlot.patch, { kind: 'paste', bank: null, patchNum: null, label: `Paste (${state.copiedSlot.label})` });
    setActionStatus('Pasted patch into Scratch', 'ok');
  });

  el.btnClearSlot.addEventListener('click', () => {
    const idx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : 0;
    const targetIdx = idx >= 0 ? idx : 0;
    const addr = slotToHardwareAddress(state.workingBank.groupId, targetIdx);
    const fullStr = formatPatch3(addr.bank, addr.patchNum);
    if (!confirm(`Clear sidebar slot #${fullStr} to empty?`)) return;
    state.workingBank.slots[targetIdx] = createEmptySlot(targetIdx, null);
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Cleared bank slot #${fullStr}`);
  });

  el.btnBankOpen.addEventListener('click', openBankFromDisk);
  el.fileOpenBank.addEventListener('change', (e) => { openBankFromFileObject(e.target.files?.[0], null); e.target.value = ''; });
  el.btnBankSave.addEventListener('click', () => saveBankToDisk(false));
  el.btnBankSaveAs.addEventListener('click', () => saveBankToDisk(true));
  el.btnBankExportSyx.addEventListener('click', exportWholeGroupSyx);
  el.btnStashNew.addEventListener('click', openStashDialog);
  el.btnOpenArchive.addEventListener('click', openBankBrowserDialog);

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveBankToDisk(false);
    }
  });

  el.stashForm.addEventListener('submit', confirmStashAndNew);
  el.btnStashCancel.addEventListener('click', () => el.stashDialog.close());

  el.btnCloseBrowser.addEventListener('click', () => el.bankBrowserDialog.close());
  el.browserDestSlot.addEventListener('change', () => { el.browserDestSlot.blur(); renderBankBrowser(); });
  el.btnBrowserOpenFile.addEventListener('click', async () => {
    if (supportsFileSystemAccess()) {
      try {
        const { file } = await pickOpenBankFile();
        await openReferenceBankFile(file);
      } catch (err) {
        if (err.name !== 'AbortError') setActionStatus(`Open failed: ${err.message}`, 'error');
      }
    } else {
      el.fileBrowserRef.click();
    }
  });
  el.fileBrowserRef.addEventListener('change', (e) => { openReferenceBankFile(e.target.files?.[0]); e.target.value = ''; });
  el.btnBrowserLoadWhole.addEventListener('click', async () => {
    const selected = getAllBrowserBanks().find((b) => b.id === state.selectedBrowserBankId);
    if (!selected) return;
    if (!(await guardUnsavedChanges(`load group "${selected.name}"`))) return;
    if (state.fileDirty) {
      const choice = await promptUnsaved({
        title: 'Unsaved Patch Group Changes',
        message: `Patch group "${state.workingBank.name}" has unsaved local edits. What would you like to do before you load "${selected.name}"?`,
        primaryLabel: state.midiOut ? 'Store Group' : null,
        secondaryLabel: 'Save to Disk…',
        discardLabel: 'Discard Changes',
      });
      if (choice === 'cancel') return;
      if (choice === 'store-origin') {
        await sendWholeGroupToHardware();
      } else if (choice === 'store-as') {
        const saved = await saveBankToDisk(false);
        if (!saved) return;
      }
    }
    loadBankIntoWorkspace(parseBankJson(serializeBankJson(selected)), null, '');
    el.bankBrowserDialog.close();
    setActionStatus(`Loaded group "${selected.name}" into workspace`, 'ok');
  });
  el.btnBrowserDelete.addEventListener('click', () => {
    const selected = state.archives.find((b) => b.id === state.selectedBrowserBankId);
    if (!selected) return;
    if (!confirm(`Delete archived bank "${selected.name}" from local browser storage?`)) return;
    state.archives = deleteArchiveBank(selected.id);
    state.selectedBrowserBankId = getAllBrowserBanks()[0]?.id || null;
    renderBankSidebar();
    renderBankBrowser();
    setActionStatus(`Deleted archive "${selected.name}"`);
  });

  el.btnCopySysex.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.sysexHexPreview.textContent);
      setActionStatus('Copied 275-byte SysEx hex to clipboard', 'ok');
    } catch {
      setActionStatus('Clipboard copy unavailable', 'error');
    }
  });
  el.btnClearLog.addEventListener('click', () => { el.midiLog.innerHTML = ''; });
}

// ==================== BOOTSTRAP ====================
async function boot() {
  if (!window.name) window.name = 'webmidi-editor-matrix1000';
  populateStaticSelects();
  buildParameterControls();
  buildModMatrixControls();
  promptUnsaved = createUnsavedDialog(el.unsavedDialog);

  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();

  const prefs = loadPrefs();
  if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
  if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
  if (typeof prefs.kbdBaseNote === 'number' && prefs.kbdBaseNote >= 24 && prefs.kbdBaseNote <= 72) {
    state.kbdBaseNote = prefs.kbdBaseNote;
  }
  if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;

  el.midiChannel.value = String(state.channel);
  el.chkKbdPlay.checked = state.kbdPlay;
  el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
  el.btnToggleSidebar.setAttribute('aria-pressed', state.sidebarOpen ? 'true' : 'false');

  // Restore saved scratch buffer, or seed from first slot in active group
  const savedScratch = loadScratchState();
  if (savedScratch) {
    state.patch = savedScratch.patch;
    state.cleanPatch = savedScratch.cleanPatch;
    state.origin = savedScratch.origin;
    state.scratchDirty = savedScratch.dirty;
  } else {
    const addr = slotToHardwareAddress(state.workingBank.groupId, 0);
    const s0 = state.workingBank.slots[0];
    const fullStr = formatPatch3(addr.bank, addr.patchNum);
    const name = s0.name || s0.patch.name;
    state.patch = clonePatch(s0.patch);
    state.cleanPatch = clonePatch(s0.patch);
    state.origin = {
      kind: 'ram',
      bank: addr.bank,
      patchNum: addr.patchNum,
      label: name ? `RAM #${fullStr} · ${name}` : `RAM #${fullStr}`,
    };
    state.scratchDirty = false;
  }

  syncAllControlsFromPatch();
  renderBankSidebar();
  bindEvents();
  kbdController.updateDisplay();
  initWebMIDI();

  const savedHandle = await loadRememberedFileHandle();
  if (savedHandle && savedHandle.name) {
    state.activeFileHandle = savedHandle;
    state.activeFileName = savedHandle.name;
    updateBankFileStatus();
  }
}

boot();
