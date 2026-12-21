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
import { createUnsavedDialog, createUnsavedGuards } from '../common/dialogs.js';
import { createWebMidiHost } from '../common/webmidi-host.js';
import { createParamControls } from '../common/param-controls.js';
import { createArchiveBrowser } from '../common/archive-browser.js';
import { createGroupFileIO } from '../common/group-file-io.js';
import { createGroupSidebar, suggestGroupFilename } from '../common/group-sidebar.js';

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
  alsoStoreToSynth: true,

  pendingFetchTimer: null,
  pendingFetchBank: 0,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,

  // Disconnected Scratch Buffer (never overwrites stored slots until Store)
  patch: createInitPatch('saw'),
  cleanPatch: createInitPatch('saw'),
  origin: { kind: 'ram', bank: 0, patchNum: 0, label: '#000 · INIT SAW' },
  scratchDirty: false,
  comparingOriginal: false,

  // 20-slot RAM group bank state
  workingBank: null,
  archives: [],
  activeFileHandle: null,
  lastDirHandle: null,
  activeFileName: '',
  fileDirty: false,
  copiedSlot: null,
  pendingStoreResolve: null,
};

const modUpdaters = [];
let kbdController = null;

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
  bankDocDot: document.getElementById('bank-doc-dot'),
  ramGroupSelect: document.getElementById('ram-group-select'),
  bankSynthStrip: document.getElementById('bank-synth-strip'),
  bankSynthStripText: document.getElementById('bank-synth-strip-text'),
  btnSendBank: document.getElementById('btn-send-bank'),
  btnFetchBank: document.getElementById('btn-fetch-bank'),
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
  storeAlsoSynth: document.getElementById('store-also-synth'),
  btnStoreCancel: document.getElementById('btn-store-cancel'),
  btnStoreSubmit: document.getElementById('btn-store-submit'),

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
        alsoStoreToSynth: state.alsoStoreToSynth,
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

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 16 });

const midiHost = createWebMidiHost({
  synthName: 'Oberheim Matrix-1000',
  elements: {
    midiIn: el.midiIn,
    midiOut: el.midiOut,
    btnRefreshMidi: el.btnRefreshMidi,
    midiStatus: el.midiStatus,
    midiBanner: el.midiBanner,
  },
  getSavedPortNames: () => {
    const p = loadPrefs();
    return { inName: p.midiInName, outName: p.midiOutName };
  },
  onMidiMessage: handleMidiMessage,
  onConnectionChange: ({ midiAccess, midiIn, midiOut, outChanged, userInitiated }) => {
    state.midiAccess = midiAccess;
    state.midiIn = midiIn;
    state.midiOut = midiOut;
    if (outChanged) editThrottle.clear();
    if (userInitiated) savePrefs();
  },
  logMidi,
  setActionStatus,
});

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
    opt.textContent = b <= 1 ? `Bank ${b} (User ${b}00–${b}99)` : `Bank ${b} (ROM ${b}00–${b}99)`;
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

const defaultSawPatch = createInitPatch('saw');
const paramControls = createParamControls({
  parameters: PARAMETERS,
  getId: (p) => p.byte,
  getDomId: (p) => `param-b${p.byte}`,
  getBadgeText: (p) => `#${String(p.param).padStart(2, '0')}`,
  formatValue: formatParamValue,
  getDefaultValue: (p) => defaultSawPatch.params[p.byte],
  getValue: (id) => state.patch.params[id],
  getCleanValue: (id) => state.cleanPatch?.params?.[id],
  isComparing: () => state.comparingOriginal,
  onChange: (id, val, { immediate, keepStash }) => onUserParamChange(id, val, immediate, { keepStash }),
  setActionStatus,
});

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
    el.ledPresetType.textContent = 'USR';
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
    const code = `#${formatPatch3(o.bank, o.patchNum)}`;
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store → ${code}`;
    el.btnStoreOrigin.title = `Save scratch patch to Group slot ${code} and store to Matrix-1000 slot ${code}`;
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
  paramControls.syncAll();
  activePatch.mods.forEach((m, i) => {
    if (modUpdaters[i]) modUpdaters[i](m);
  });
  updateAllEnvelopes();
  updateModCountBadge();
  updateOriginDisplay();
}

function loadIntoScratch(patchObj, origin, { sendToSynth = true } = {}) {
  state.comparingOriginal = false;
  paramControls.clearStash();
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
  renderBankSidebar();
  persistScratch();
}

function onUserParamChange(byteIdx, rawVal, isFinal, { keepStash = false } = {}) {
  if (state.comparingOriginal) return;
  if (!keepStash) paramControls.deleteStash(byteIdx);
  const def = PARAM_BY_BYTE.get(byteIdx);
  if (!def) return;
  const val = clampParam(def, rawVal);
  const changed = state.patch.params[byteIdx] !== val;
  state.patch.params[byteIdx] = val;

  paramControls.syncOne(byteIdx, val);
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

// ==================== UNSAVED CHANGES GUARDS ====================
const promptUnsaved = createUnsavedDialog(el.unsavedDialog);
const {
  guardUnsavedChanges,
  guardUnsavedGroup,
  beforeSave,
  confirmClearSlot,
  confirmDeleteArchive,
} = createUnsavedGuards(promptUnsaved, {
  synthName: 'Matrix-1000',
  isScratchDirty: () => state.scratchDirty,
  isFileDirty: () => state.fileDirty,
  hasMidiOut: () => Boolean(state.midiOut),
  getOriginLabel: () => state.origin.label,
  getWritableOrigin: () => {
    if (!isWritableOrigin()) return null;
    return {
      code: `#${formatPatch3(state.origin.bank, state.origin.patchNum)}`,
      inGroup: findGroupSlotIndex(state.origin.bank, state.origin.patchNum) >= 0,
    };
  },
  getGroupDocLabel: () =>
    state.activeFileName || state.workingBank.name || getGroupInfo(state.workingBank.groupId).label,
  countUnsyncedSlots: () =>
    state.workingBank.slots.filter((s) => s && ((!s.empty && !s.synced) || (s.empty && s.synthNeedsClear))).length,
  getAlsoStoreToSynth: () => state.alsoStoreToSynth,
  setAlsoStoreToSynth: (v) => {
    state.alsoStoreToSynth = v;
    savePrefs();
  },
  onSaveScratchToOrigin: ({ writeToSynth }) =>
    storeScratchToRam(state.origin.bank, state.origin.patchNum, state.patch.name, { writeToSynth }),
  onOpenStoreTo: openStoreToDialogAsync,
  onSaveGroupToDisk: () => groupFileIO.save(false),
  onStoreUnsyncedToSynth: () =>
    sendWholeGroupToHardware(state.workingBank.groupId, { onlyUnsynced: true }),
});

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

async function storeScratchToRam(targetBank, targetNum, hwName = null, { writeToSynth = true } = {}) {
  if (targetBank < 0 || targetBank > 1 || targetNum < 0 || targetNum > 99) return false;

  if (hwName !== null) {
    state.patch.name = String(hwName).trim().slice(0, 40);
  }
  const fullStr = formatPatch3(targetBank, targetNum);

  let sentHw = false;
  if (writeToSynth && state.midiOut) {
    sendRawMidi(encodeSetBank(targetBank), `Set Bank ${targetBank}`);
    await new Promise((r) => setTimeout(r, 45));
    const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: targetNum });
    if (sendRawMidi(sysex, `Store Patch -> #${fullStr} "${state.patch.name || 'UNTITLED'}"`)) {
      sentHw = true;
      await new Promise((r) => setTimeout(r, 50));
      sendRawMidi(encodeProgramChange(state.channel, targetNum), `Program Change -> #${fullStr}`);
    }
  }

  // Update matching slot in active 20-slot sidebar group if within range
  const idx = findGroupSlotIndex(targetBank, targetNum);
  if (idx >= 0) {
    const slot = state.workingBank.slots[idx];
    const now = new Date().toISOString();
    slot.patch = clonePatch(state.patch);
    slot.name = state.patch.name || slot.name || `Patch ${fullStr}`;
    if (!slot.created || slot.empty) slot.created = now;
    slot.updated = now;
    slot.empty = false;
    slot.synced = sentHw;
    slot.diskSynced = false;
    slot.synthNeedsClear = false;
    markBankModified(true);
  }

  const label = state.patch.name ? `#${fullStr} · ${state.patch.name}` : `#${fullStr}`;
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.origin = { kind: 'ram', bank: targetBank, patchNum: targetNum, label };
  state.cleanPatch = clonePatch(state.patch);
  state.scratchDirty = false;
  editThrottle.clear();

  persistScratch();
  syncAllControlsFromPatch();
  renderBankSidebar();

  setActionStatus(
    sentHw
      ? `Stored "${state.patch.name || '#' + fullStr}" to Matrix-1000 slot #${fullStr}${idx >= 0 ? ' & Group slot' : ''}`
      : writeToSynth
        ? `Saved "${state.patch.name || '#' + fullStr}" in Group slot #${fullStr} (offline — Matrix-1000 slot unchanged)`
        : `Saved "${state.patch.name || '#' + fullStr}" in Group slot #${fullStr} (Matrix-1000 slot unchanged)`,
    'ok'
  );
  return true;
}

async function storeSingleSlotToSynth(slotIdx) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
  const fullStr = formatPatch3(addr.bank, addr.patchNum);
  const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
  if (slotIdx === activeIdx && state.scratchDirty) {
    if (!ensureMidiOut()) return;
    await storeScratchToRam(addr.bank, addr.patchNum, state.patch.name, { writeToSynth: true });
    return;
  }
  const slot = state.workingBank.slots[slotIdx];
  if (!slot || (slot.empty && !slot.synthNeedsClear)) return;
  if (!ensureMidiOut()) return;
  sendRawMidi(encodeSetBank(addr.bank), `Set Bank ${addr.bank}`);
  await new Promise((r) => setTimeout(r, 45));
  const sysex = encodePatchSysEx(slot.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: addr.patchNum });
  const label = slot.empty ? 'empty patch' : `"${slot.name || '#' + fullStr}"`;
  if (sendRawMidi(sysex, `Store Patch -> #${fullStr} ${slot.empty ? '(empty/Init)' : `"${slot.name || 'UNTITLED'}"`}`)) {
    await new Promise((r) => setTimeout(r, 50));
    sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    slot.synced = true;
    slot.synthNeedsClear = false;
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    setActionStatus(`Stored ${label} to Matrix-1000 slot #${fullStr}`, 'ok');
  }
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
        ? { kind: 'ram', bank, patchNum: decoded.patchNum, label: `#${fullStr}${resolvedName ? ' · ' + resolvedName : ''}` }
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
  groupFileIO.updateStatus();
}

async function selectGroupSlot(slotIdx, { skipConfirm = false, sendToSynth = true } = {}) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
  const fullStr = formatPatch3(addr.bank, addr.patchNum);
  if (!skipConfirm && !(await guardUnsavedChanges(`load #${fullStr}`))) return;

  const slot = state.workingBank.slots[slotIdx];
  const displayName = slot.name || slot.patch.name;
  const label = displayName ? `#${fullStr} · ${displayName}` : `#${fullStr}`;
  const patchToLoad = clonePatch(slot.patch);
  patchToLoad.name = displayName || '';
  loadIntoScratch(
    patchToLoad,
    { kind: 'ram', bank: addr.bank, patchNum: addr.patchNum, label },
    { sendToSynth }
  );
  setActionStatus(`Loaded ${label} into Scratch`);
}

function swapGroupSlots(fromIdx, toIdx) {
  if (fromIdx === toIdx) return;
  const tmp = state.workingBank.slots[fromIdx];
  const hadNonEmpty = !tmp.empty || !state.workingBank.slots[toIdx].empty;
  const now = new Date().toISOString();
  state.workingBank.slots[fromIdx] = state.workingBank.slots[toIdx];
  state.workingBank.slots[toIdx] = tmp;
  state.workingBank.slots[fromIdx].synced = false;
  state.workingBank.slots[toIdx].synced = false;
  state.workingBank.slots[fromIdx].diskSynced = false;
  state.workingBank.slots[toIdx].diskSynced = false;
  state.workingBank.slots[fromIdx].synthNeedsClear = Boolean(hadNonEmpty && state.workingBank.slots[fromIdx].empty);
  state.workingBank.slots[toIdx].synthNeedsClear = Boolean(hadNonEmpty && state.workingBank.slots[toIdx].empty);
  if (!state.workingBank.slots[fromIdx].empty) state.workingBank.slots[fromIdx].updated = now;
  if (!state.workingBank.slots[toIdx].empty) state.workingBank.slots[toIdx].updated = now;
  markBankModified(true);
  renderBankSidebar();
  setActionStatus(`Swapped slots ${fromIdx + 1} <-> ${toIdx + 1}`, 'ok');
}

const groupSidebar = createGroupSidebar({
  synthName: 'Matrix-1000',
  elements: el,
  state,
  getWorkingBank: () => state.workingBank,
  getRangeInfo: (bank) => getGroupInfo(bank.groupId),
  getSlotEntries: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((slot, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      return {
        key: i,
        numText: fullStr,
        code: `#${fullStr}`,
        slot,
        empty: Boolean(slot.empty),
        synced: Boolean(slot.synced),
        diskSynced: Boolean(slot.diskSynced),
        nameText: slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Patch ${fullStr}`),
      };
    }),
  getActiveSlotKey: () => {
    const idx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
    return idx >= 0 ? idx : null;
  },
  onUpdateFileStatus: () => groupFileIO.updateStatus(),
  onPopulateBrowserDest: (entries) => {
    for (let i = 0; i < entries.length; i++) {
      const opt = el.browserDestSlot.options[i];
      if (!opt) continue;
      const lbl = entries[i].slot.name || entries[i].slot.patch.name;
      opt.textContent = lbl ? `${entries[i].code} (${lbl})` : entries[i].code;
    }
  },
  onSelectSlot: (i) => selectGroupSlot(i),
  onSaveScratchToSlot: (i) => {
    const addr = slotToHardwareAddress(state.workingBank.groupId, i);
    storeScratchToRam(addr.bank, addr.patchNum, state.patch.name, { writeToSynth: false });
  },
  onStoreSlotToSynth: (i) => storeSingleSlotToSynth(i),
  onCommitRename: (slotIdx, trimmed) => {
    const slot = state.workingBank.slots[slotIdx];
    const now = new Date().toISOString();
    slot.name = trimmed;
    slot.patch.name = trimmed;
    if (trimmed) {
      if (!slot.created || slot.empty) slot.created = now;
      slot.empty = false;
    }
    slot.updated = now;
    slot.synced = false;
    slot.diskSynced = false;
    slot.synthNeedsClear = false;
    markBankModified(true);

    const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
    if (isWritableOrigin() && state.origin.bank === addr.bank && state.origin.patchNum === addr.patchNum) {
      const fullStr = formatPatch3(addr.bank, addr.patchNum);
      state.origin.label = trimmed ? `#${fullStr} · ${trimmed}` : `#${fullStr}`;
      if (!state.scratchDirty) {
        state.patch.name = trimmed;
        state.cleanPatch.name = trimmed;
      }
      persistScratch();
      updateOriginDisplay();
    }
  },
  onSwapSlots: swapGroupSlots,
  confirmClearSlot,
  onClearSlot: (idx, entry) => {
    const blank = createEmptySlot(idx, null);
    blank.synthNeedsClear = true;
    state.workingBank.slots[idx] = blank;
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Cleared Group slot ${entry.code} (click red synth dot or Store → Synth to clear on Matrix-1000)`);
  },
  onFilenameInput: (nextVal) => {
    state.workingBank.name = nextVal;
    if (state.activeFileName && nextVal.trim() !== state.activeFileName) {
      state.lastDirHandle = state.activeFileHandle || state.lastDirHandle;
      state.activeFileHandle = null;
      state.activeFileName = '';
      saveRememberedFileHandle(null);
    }
    markBankModified(true);
  },
  onFilenameEnter: () => groupFileIO.save(false),
});

function renderBankSidebar() {
  groupSidebar.render();
}

function setBankProgress(active, pct = 0, text = '', mode = 'store') {
  groupSidebar.setTransferProgress(active, pct, text, { mode });
}

async function sendWholeGroupToHardware(destGroupId = state.workingBank.groupId, { onlyUnsynced = false } = {}) {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;

  const g = getGroupInfo(destGroupId);
  const sameRange = destGroupId === state.workingBank.groupId;
  const indices = [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    const slot = state.workingBank.slots[i];
    if (slot && ((!slot.empty && (!onlyUnsynced || !sameRange || !slot.synced)) || (slot.empty && slot.synthNeedsClear))) {
      indices.push(i);
    }
  }
  if (indices.length === 0) {
    setActionStatus(`All slots in ${g.label} are already synced`, 'ok');
    return;
  }

  state.bankTransferCancel = false;
  setBankProgress(true, 0, `Storing ${g.label}…`, 'store');

  try {
    state.midiOut.send(encodeSetBank(g.bank));
    await new Promise((r) => setTimeout(r, 45));

    let sent = 0;
    for (const i of indices) {
      if (state.bankTransferCancel) break;
      const slot = state.workingBank.slots[i];
      const patchNum = g.start + i;
      sent++;
      setBankProgress(true, Math.round((sent / indices.length) * 100), `Storing #${formatPatch3(g.bank, patchNum)} (${sent}/${indices.length})…`, 'store');
      state.midiOut.send(encodePatchSysEx(slot.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum }));
      if (sameRange) {
        slot.synced = true;
        slot.synthNeedsClear = false;
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    // Re-send active scratch patch to Edit Buffer so Matrix-1000 continues sounding like Scratch
    sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    if (sameRange) {
      saveWorkingBank(state.workingBank);
      renderBankSidebar();
    }
    logMidi('tx', `Stored ${sent} slot(s) of ${g.label} to Matrix-1000`);
    setActionStatus(
      state.bankTransferCancel
        ? `Store canceled after ${sent} patches`
        : `Stored ${sent} patch${sent === 1 ? '' : 'es'} to Matrix-1000 ${g.label} (ensure Memory Protect is OFF)`,
      state.bankTransferCancel ? '' : 'ok'
    );
  } catch (err) {
    logMidi('err', `Group store error: ${err.message}`);
    setActionStatus(`Store Group failed: ${err.message}`, 'error');
  } finally {
    state.bankTransferCancel = false;
    setBankProgress(false, 0, '', 'store');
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

async function fetchWholeGroupFromHardware({ skipGuard = false } = {}) {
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
  if (!skipGuard) {
    if (!(await guardUnsavedChanges(`fetch ${g.label} from Matrix-1000`))) return;
    if (!(await guardUnsavedGroup(`fetch ${g.label} from Matrix-1000`))) return;
    groupFileIO.unlink(false);
  }

  state.bankTransferCancel = false;
  setBankProgress(true, 0, `Fetching ${g.label}…`, 'fetch');

  let fetched = 0;
  const now = new Date().toISOString();
  try {
    state.pendingFetchBank = g.bank;
    state.midiOut.send(encodeSetBank(g.bank));
    await new Promise((r) => setTimeout(r, 45));

    for (let i = 0; i < GROUP_SIZE; i++) {
      if (state.bankTransferCancel) break;
      const patchNum = g.start + i;
      const fullStr = formatPatch3(g.bank, patchNum);
      const pct = Math.round(((i + 1) / GROUP_SIZE) * 100);
      setBankProgress(true, pct, `Fetching #${fullStr} (${i + 1}/20)…`, 'fetch');

      const decoded = await requestPatchAsync(patchNum, 1500);
      if (decoded) {
        fetched++;
        const slot = state.workingBank.slots[i];
        const keptName = decoded.patch.name || slot.name || `Patch ${fullStr}`;
        slot.patch = clonePatch(decoded.patch);
        slot.patch.name = keptName;
        slot.name = keptName;
        if (!slot.created || slot.empty) slot.created = now;
        slot.updated = now;
        slot.empty = false;
        slot.synced = true;
        slot.diskSynced = false;
        slot.synthNeedsClear = false;
      }
      await new Promise((r) => setTimeout(r, 30));
    }

    if (fetched > 0) {
      saveWorkingBank(state.workingBank);
      groupFileIO.markClean();
      const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
      const firstPopulated = state.workingBank.slots.findIndex((s) => !s.empty);
      const reloadIdx =
        activeIdx >= 0 && !state.workingBank.slots[activeIdx].empty ? activeIdx : firstPopulated;
      if (reloadIdx >= 0) {
        await selectGroupSlot(reloadIdx, { skipConfirm: true, sendToSynth: true });
      } else {
        renderBankSidebar();
      }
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
    state.bankTransferCancel = false;
    setBankProgress(false, 0, '', 'fetch');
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
    if (el.storeAlsoSynth) el.storeAlsoSynth.checked = state.alsoStoreToSynth;
    if (el.btnStoreSubmit) {
      el.btnStoreSubmit.textContent = state.alsoStoreToSynth ? 'Store Patch' : 'Save in Group';
    }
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

const groupFileIO = createGroupFileIO({
  elements: { ...el, docDot: el.bankDocDot, docNameInput: el.bankNameInput },
  state,
  fileSuffix: '.json',
  getSuggestedFilename: (bank) =>
    suggestGroupFilename('matrix1000', bank, getGroupInfo(bank?.groupId ?? 0), sanitizeFilename),
  syxInvalidMessage: 'No valid Matrix-1000/6 SysEx patches found in file',
  getWorkingBank: () => state.workingBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches: (patches, name) => bankFromSysExPatches(patches, name, state.workingBank.groupId),
  encodeBankSysEx,
  getSyxExportInfo: (bank, bytes) => {
    const g = getGroupInfo(bank.groupId);
    const rangeTag = `${formatPatch3(g.bank, g.start)}-${formatPatch3(g.bank, g.start + 19)}`;
    const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${rangeTag}.syx`;
    return {
      filename,
      statusMessage: `Exported 20-slot SysEx (${bytes.length} bytes) -> ${filename}`,
    };
  },
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  guardUnsavedChanges,
  guardUnsavedGroup,
  beforeSave,
  onAfterSave: ({ fileName }) => {
    if (fileName) state.workingBank.name = fileName;
    for (const s of state.workingBank.slots) {
      if (s && !s.empty) s.diskSynced = true;
    }
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
  },
  onBankLoaded: (bank, { isSyx, fileName, handle }) => {
    if (!isSyx && fileName) bank.name = fileName;
    if (handle) state.lastDirHandle = handle;
    for (const s of bank.slots) {
      if (s) s.diskSynced = !isSyx && Boolean(handle);
    }
    loadBankIntoWorkspace(bank, handle, handle ? fileName : '');
    setActionStatus(
      isSyx
        ? `Loaded ${countPopulatedSlots(bank)} patches from ${fileName} (synth unchanged)`
        : `Opened group "${bank.name}" from ${fileName} (synth unchanged)`,
      'ok'
    );
  },
  setActionStatus,
});

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
const archiveBrowser = createArchiveBrowser({
  elements: el,
  defaultGroupLabel: 'Matrix Group',
  backupFileSuffix: '.json',
  syxInvalidMessage: 'No valid Matrix-1000/6 SysEx patches found in file',
  auditionTooltip: 'Send directly to Matrix-1000 Edit Buffer (0DH) without modifying user slots or your working group',
  getWorkingBank: () => state.workingBank,
  getArchives: () => state.archives,
  setArchives: (next) => { state.archives = next; },
  countPopulatedSlots,
  getSlotCount: () => GROUP_SIZE,
  getSlotEntries: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((slot, i) => ({
      key: i,
      numText: String(i + 1).padStart(2, '0'),
      nameText: slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Slot ${i + 1}`),
      empty: Boolean(slot.empty),
      slot,
    })),
  getDefaultDestValue: () => {
    const curIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : 0;
    return curIdx >= 0 ? curIdx : 0;
  },
  getDestLabel: (val) => {
    const destAddr = slotToHardwareAddress(state.workingBank.groupId, Number(val) || 0);
    return `#${formatPatch3(destAddr.bank, destAddr.patchNum)}`;
  },
  todayDateString,
  sanitizeFilename,
  supportsFileSystemAccess,
  pickOpenBankFile,
  pickSaveBankFile,
  writeTextToHandle,
  triggerDownload,
  addBankToArchive,
  deleteArchiveBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches,
  guardUnsavedScratch: guardUnsavedChanges,
  confirmReplaceGroup: (name) => guardUnsavedGroup(`load "${name}"`),
  confirmDeleteArchive,
  onStartFreshGroup: (nextName, archiveName) => {
    loadBankIntoWorkspace(createEmptyBank(nextName, state.workingBank.groupId), null, '');
    setActionStatus(`Archived "${archiveName}" & started fresh 20-slot group`, 'ok');
  },
  onLoadWholeGroup: (cloned, name) => {
    loadBankIntoWorkspace(cloned, null, '');
    setActionStatus(`Loaded group "${name}" into workspace`, 'ok');
  },
  onAuditionSlot: ({ slot }) => {
    sendPatchToEditBuffer(slot.patch, `${slot.name || slot.patch.name || 'Audition'} (Borrow)`);
  },
  onPullSlot: ({ key: i, slot }, destVal) => {
    const targetIdx = Number(destVal) || 0;
    const target = state.workingBank.slots[targetIdx];
    const now = new Date().toISOString();
    target.patch = clonePatch(slot.patch);
    target.name = slot.name || slot.patch.name || `Pulled ${i + 1}`;
    target.created = slot.created || now;
    target.updated = now;
    target.empty = false;
    target.synced = false;
    target.diskSynced = false;
    target.synthNeedsClear = false;
    markBankModified(true);
    renderBankSidebar();
    const addr = slotToHardwareAddress(state.workingBank.groupId, targetIdx);
    setActionStatus(`Pulled "${target.name}" into group slot #${formatPatch3(addr.bank, addr.patchNum)}`, 'ok');
    for (let next = targetIdx + 1; next < GROUP_SIZE; next++) {
      if (state.workingBank.slots[next].empty) return String(next);
    }
    return null;
  },
  onArchiveListChanged: renderBankSidebar,
  setActionStatus,
});

// ==================== EVENT WIRING ====================
function bindEvents() {
  midiHost.bind();
  el.midiChannel.addEventListener('change', () => {
    state.channel = Number(el.midiChannel.value);
    el.midiChannel.blur();
    savePrefs();
    setActionStatus(`MIDI Channel set to ${state.channel}`);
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
    const writeToSynth = el.storeAlsoSynth ? el.storeAlsoSynth.checked : true;
    state.alsoStoreToSynth = writeToSynth;
    savePrefs();
    const ok = await storeScratchToRam(bank, num, name, { writeToSynth });
    finishStoreDialog(ok);
  });
  el.storeAlsoSynth?.addEventListener('change', () => {
    if (el.btnStoreSubmit) {
      el.btnStoreSubmit.textContent = el.storeAlsoSynth.checked ? 'Store Patch' : 'Save in Group';
    }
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
  groupSidebar.bind();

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

    if (!(await guardUnsavedGroup(`switch to ${nextGroup.label}`))) {
      el.ramGroupSelect.value = String(prevId);
      return;
    }

    // Clear previous group's phantom names immediately and switch to new range
    const fresh = createEmptyBank('', nextGroup.id);
    for (let i = 0; i < GROUP_SIZE; i++) {
      fresh.slots[i] = createEmptySlot(i, null);
    }
    state.workingBank = fresh;
    saveWorkingBank(state.workingBank);
    groupFileIO.unlink(false);
    renderBankSidebar();

    if (state.midiIn && state.midiOut) {
      await fetchWholeGroupFromHardware({ skipGuard: true });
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
  el.btnFetchBank.addEventListener('click', () => fetchWholeGroupFromHardware());

  el.btnStoreGroupCancel.addEventListener('click', () => el.storeGroupDialog.close());
  el.storeGroupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const targetGroup = getGroupInfo(Number(el.storeGroupRangeSelect.value));
    el.storeGroupDialog.close();
    state.workingBank.groupId = targetGroup.id;
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    sendWholeGroupToHardware(targetGroup.id);
  });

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

  groupFileIO.bind();
  archiveBrowser.bind();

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
  paramControls.build();
  buildModMatrixControls();

  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();

  const prefs = loadPrefs();
  if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
  if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
  if (typeof prefs.kbdBaseNote === 'number' && prefs.kbdBaseNote >= 24 && prefs.kbdBaseNote <= 72) {
    state.kbdBaseNote = prefs.kbdBaseNote;
  }
  if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;
  if (typeof prefs.alsoStoreToSynth === 'boolean') state.alsoStoreToSynth = prefs.alsoStoreToSynth;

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
      label: name ? `#${fullStr} · ${name}` : `#${fullStr}`,
    };
    state.scratchDirty = false;
  }

  syncAllControlsFromPatch();
  renderBankSidebar();
  bindEvents();
  kbdController.updateDisplay();
  midiHost.init();
  await groupFileIO.restoreHandle();
  renderBankSidebar();
}

boot();
