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
  toHex,
} from './max-midi.js';
import {
  RAM_SLOT_MIN,
  RAM_SLOT_MAX,
  RAM_SLOT_COUNT,
  SCRATCH_RAM_SLOT,
  todayDateString,
  cloneParams,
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
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  sanitizeFilename,
  supportsFileSystemAccess,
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
const STORAGE_KEY = 'sci-max-midi-editor-v1';

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 3, // MAX defaults to Basic Channel 3 on power-up
  kbdPlay: true,
  kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
  sidebarOpen: true,
  enabledMidiOutIds: new Set(),

  pendingFetchTimer: null,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,

  // Disconnected Scratch Buffer (never overwrites stored slots until Store)
  patch: createBasicSound('saw'),
  cleanPatch: createBasicSound('saw'),
  patchName: 'Init Saw',
  cleanPatchName: 'Init Saw',
  origin: { kind: 'ram', slot: 80, label: '#80 · Init Saw' },
  scratchDirty: false,
  comparingOriginal: false,

  // 19-slot RAM bank (80–98; #99 reserved for live scratchpad)
  workingBank: null,
  archives: [],
  activeFileHandle: null,
  lastDirHandle: null,
  activeFileName: '',
  fileDirty: false,
  alsoStoreToSynth: true,
  copiedSlot: null,
  pendingStoreResolve: null,
};

let kbdController = null;

// Per-parameter CC throttle state for vintage 31.25kbps MIDI pacing
const ccThrottle = new Map();
const CC_MIN_INTERVAL_MS = 15;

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
  patchNameInput: document.getElementById('patch-name-input'),
  btnFetchFrom: document.getElementById('btn-fetch-from'),
  btnResend: document.getElementById('btn-resend'),
  btnStoreOrigin: document.getElementById('btn-store-origin'),
  storeOriginLabel: document.getElementById('store-origin-label'),
  btnStoreTo: document.getElementById('btn-store-to'),

  btnCompareScratch: document.getElementById('btn-compare-scratch'),
  btnRevertScratch: document.getElementById('btn-revert-scratch'),
  synthGrid: document.querySelector('.synth-grid'),
  btnEnableMidi: document.getElementById('btn-enable-midi'),
  btnTestNote: document.getElementById('btn-test-note'),
  chkKbdPlay: document.getElementById('chk-kbd-play'),
  kbdToggleLabel: document.querySelector('.kbd-toggle'),
  kbdOctLabel: document.getElementById('kbd-oct-label'),
  btnOctDown: document.getElementById('btn-oct-down'),
  btnOctUp: document.getElementById('btn-oct-up'),
  btnInitSaw: document.getElementById('btn-init-saw'),
  btnInitPulse: document.getElementById('btn-init-pulse'),
  btnRandomize: document.getElementById('btn-randomize'),
  btnImportSyx: document.getElementById('btn-import-syx'),
  btnExportSyx: document.getElementById('btn-export-syx'),
  fileImportSyx: document.getElementById('file-import-syx'),
  actionStatus: document.getElementById('action-status'),

  // Sidebar
  bankSidebar: document.getElementById('bank-sidebar'),
  bankSlotCount: document.getElementById('bank-slot-count'),
  bankDocDot: document.getElementById('bank-doc-dot'),
  bankNameInput: document.getElementById('bank-name-input'),
  btnSendBank: document.getElementById('btn-send-bank'),
  btnFetchBank: document.getElementById('btn-fetch-bank'),
  bankSynthStrip: document.getElementById('bank-synth-strip'),
  bankSynthStripText: document.getElementById('bank-synth-strip-text'),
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

  envSvgOsc: document.getElementById('env-svg-osc'),
  envSvgFilter: document.getElementById('env-svg-filter'),
  envSvgAmp: document.getElementById('env-svg-amp'),

  sysexSlotLabel: document.getElementById('sysex-slot-label'),
  sysexHexPreview: document.getElementById('sysex-hex-preview'),
  btnCopySysex: document.getElementById('btn-copy-sysex'),
  btnClearLog: document.getElementById('btn-clear-log'),
  midiLog: document.getElementById('midi-log'),

  // Store / Fetch / Unsaved dialogs
  storeDialog: document.getElementById('store-dialog'),
  storeForm: document.getElementById('store-form'),
  storeSlotSelect: document.getElementById('store-slot-select'),
  storeNameInput: document.getElementById('store-name-input'),
  storeAlsoSynth: document.getElementById('store-also-synth'),
  btnStoreCancel: document.getElementById('btn-store-cancel'),
  btnStoreSubmit: document.getElementById('btn-store-submit'),

  fetchDialog: document.getElementById('fetch-dialog'),
  fetchPresetSelect: document.getElementById('fetch-preset-select'),
  btnFetchClose: document.getElementById('btn-fetch-close'),
  btnFetchSelectOnly: document.getElementById('btn-fetch-select-only'),
  btnFetchConfirm: document.getElementById('btn-fetch-confirm'),

  unsavedDialog: document.getElementById('unsaved-dialog'),

  // Archive & Borrow dialog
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

// ==================== PERSISTENCE & LOGGING ====================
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
    patchName: state.patchName,
    cleanPatchName: state.cleanPatchName,
    origin: state.origin,
    dirty: state.scratchDirty,
  });
}

function setActionStatus(text, tone = '') {
  el.actionStatus.textContent = text;
  el.actionStatus.className = `toast-slot ${tone}`.trim();
}

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 40 });

const midiHost = createWebMidiHost({
  synthName: 'Sequential Circuits MAX',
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
    if (outChanged) ccThrottle.clear();
    if (userInitiated) savePrefs();
  },
  logMidi,
  setActionStatus,
});

function isWritableOrigin() {
  return (
    state.origin?.kind === 'ram' &&
    typeof state.origin.slot === 'number' &&
    state.origin.slot >= RAM_SLOT_MIN &&
    state.origin.slot <= RAM_SLOT_MAX
  );
}

// ==================== UI CONSTRUCTION ====================
function populateStaticSelects() {
  for (let ch = 1; ch <= 16; ch++) {
    const opt = document.createElement('option');
    opt.value = String(ch);
    opt.textContent = ch === 3 ? '3 (def)' : String(ch);
    el.midiChannel.appendChild(opt);
  }

  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const opt1 = document.createElement('option');
    opt1.value = String(s);
    opt1.textContent = `#${s}`;
    el.storeSlotSelect.appendChild(opt1);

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
  el.fetchPresetSelect.appendChild(ramGroup);

  const romGroup = document.createElement('optgroup');
  romGroup.label = 'Factory ROM (00–79)';
  for (let p = 0; p <= 79; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `${String(p).padStart(2, '0')} — ROM`;
    romGroup.appendChild(opt);
  }
  el.fetchPresetSelect.appendChild(romGroup);
}

function formatParamDisplay(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val).padStart(2, '0');
}

const defaultSawPatch = createBasicSound('saw');
const paramControls = createParamControls({
  parameters: PARAMETERS,
  getId: (p) => p.id,
  getContainer: (p) => {
    if (p.section === 'oscillator' && p.group === 'waves') {
      const sub = p.type === 'toggle' ? 'waves-toggles' : 'waves-sliders';
      return document.querySelector(`[data-section="oscillator"][data-group="${sub}"]`);
    }
    return document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`);
  },
  getBadgeText: (p) => `#${String(p.id).padStart(2, '0')}`,
  formatValue: formatParamDisplay,
  getDefaultValue: (p) => defaultSawPatch[p.id],
  getValue: (id) => state.patch[id],
  getCleanValue: (id) => state.cleanPatch?.[id],
  isComparing: () => state.comparingOriginal,
  onChange: (id, val, { immediate, keepStash }) => onUserParamChange(id, val, immediate, { keepStash }),
  setActionStatus,
});

// ==================== SCRATCH DISPLAY & ENVELOPE SYNC ====================
function displayedPatch() {
  return state.comparingOriginal ? state.cleanPatch : state.patch;
}

function updateAllEnvelopePreviews() {
  const p = displayedPatch();
  renderEnvelopeSvg(el.envSvgOsc, p[8], p[9], p[10], p[11], 15, '#f05a3e', Boolean(p[7]));
  renderEnvelopeSvg(el.envSvgFilter, p[25], p[26], p[27], p[28], 15, '#48b8f0', Boolean(p[24]));
  renderEnvelopeSvg(el.envSvgAmp, p[32], p[33], p[34], p[35], 15, '#2fd67b', false);
}

function refreshCompareUi() {
  const active = state.comparingOriginal;
  el.btnCompareScratch.disabled = !state.scratchDirty && !active;
  el.btnCompareScratch.classList.toggle('active', active);
  el.btnCompareScratch.setAttribute('aria-pressed', String(active));
  el.btnCompareScratch.textContent = active ? 'Comparing Orig' : 'Compare';
  el.synthGrid?.classList.toggle('editor-comparing', active);
}

function toggleCompareOriginal() {
  if (!state.comparingOriginal && !state.scratchDirty) return;
  state.comparingOriginal = !state.comparingOriginal;
  syncAllControlsFromPatch();
  if (state.comparingOriginal) {
    if (state.midiOut) sendScratchToMaxLive(state.cleanPatch, `${state.origin.label} (Compare Original)`);
    setActionStatus(`Comparing original (${state.origin.label}) — click Comparing Orig to return to edits`);
  } else {
    if (state.midiOut) sendScratchToMaxLive(state.patch, state.origin.label);
    setActionStatus('Returned to your live edits', 'ok');
  }
}

function updateOriginDisplay() {
  const o = state.origin;
  if (o.kind === 'ram' && typeof o.slot === 'number') {
    el.ledPresetNum.textContent = String(o.slot).padStart(2, '0');
    el.ledPresetType.textContent = 'USR';
    el.ledPresetType.className = 'led-badge ram';
  } else if (o.kind === 'rom' && typeof o.slot === 'number') {
    el.ledPresetNum.textContent = String(o.slot).padStart(2, '0');
    el.ledPresetType.textContent = 'ROM';
    el.ledPresetType.className = 'led-badge rom';
  } else {
    el.ledPresetNum.textContent = '--';
    el.ledPresetType.textContent = 'SCR';
    el.ledPresetType.className = 'led-badge scr';
  }

  el.originLabel.textContent = o.label;
  el.originDirty.classList.toggle('hidden', !state.scratchDirty);
  el.btnRevertScratch.disabled = !state.scratchDirty;
  refreshCompareUi();
  if (document.activeElement !== el.patchNameInput) {
    el.patchNameInput.value = (state.comparingOriginal ? state.cleanPatchName : state.patchName) || '';
  }

  if (isWritableOrigin()) {
    const code = `#${o.slot}`;
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store → ${code}`;
    el.btnStoreOrigin.title = `Save scratch patch to Group slot ${code} and store to MAX slot ${code}`;
  } else {
    el.btnStoreOrigin.classList.add('hidden');
  }

  const targetSlot = isWritableOrigin() ? o.slot : SCRATCH_RAM_SLOT;
  el.sysexSlotLabel.textContent = String(targetSlot);
  updateSysExPreview();
}

function updateSysExPreview() {
  const targetSlot = isWritableOrigin() ? state.origin.slot : SCRATCH_RAM_SLOT;
  const sysex = encodeSoundDumpSysEx(targetSlot, displayedPatch());
  el.sysexHexPreview.textContent = toHex(sysex);
}

function syncAllControlsFromPatch() {
  paramControls.syncAll();
  updateAllEnvelopePreviews();
  updateOriginDisplay();
}

function isScratchModified() {
  if (state.patchName !== state.cleanPatchName) return true;
  return PARAMETERS.some((p) => state.patch[p.id] !== state.cleanPatch[p.id]);
}

function loadIntoScratch(params, origin, { sendToSynth = true, patchName = '' } = {}) {
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.patch = cloneParams(params);
  state.cleanPatch = cloneParams(params);
  state.patchName = String(patchName || '').slice(0, 40);
  state.cleanPatchName = state.patchName;
  state.origin = { ...origin };
  state.scratchDirty = false;
  ccThrottle.clear();
  persistScratch();
  syncAllControlsFromPatch();
  renderBankSidebar();

  if (sendToSynth && state.midiOut) {
    sendScratchToMaxLive(state.patch, origin.label);
  }
}

function onUserParamChange(paramId, rawVal, isFinal, { keepStash = false } = {}) {
  if (state.comparingOriginal) return;
  if (!keepStash) paramControls.deleteStash(paramId);
  const val = clampParam(paramId, rawVal);
  const changed = state.patch[paramId] !== val;
  state.patch[paramId] = val;

  paramControls.syncOne(paramId, val);
  updateAllEnvelopePreviews();
  updateSysExPreview();

  if (changed) {
    const wasDirty = state.scratchDirty;
    state.scratchDirty = isScratchModified();
    updateOriginDisplay();
    if (wasDirty !== state.scratchDirty) renderBankSidebar();
    persistScratch();
  }

  // Always live: send CC silently when MIDI Out is connected
  if (state.midiOut && (changed || isFinal)) {
    scheduleCCSend(paramId, val, isFinal);
  }
}

// ==================== UNSAVED CHANGES GUARD ====================
const MAX_RANGE_INFO = { shortLabel: '80–98', label: '80–98' };
const promptUnsaved = createUnsavedDialog(el.unsavedDialog);
const {
  guardUnsavedChanges,
  guardUnsavedGroup,
  beforeSave,
  confirmClearSlot,
  confirmDeleteArchive,
} = createUnsavedGuards(promptUnsaved, {
  synthName: 'MAX',
  isScratchDirty: () => state.scratchDirty,
  isFileDirty: () => state.fileDirty,
  hasMidiOut: () => Boolean(state.midiOut),
  getOriginLabel: () => state.origin?.label || 'Scratch',
  getWritableOrigin: () => {
    if (!isWritableOrigin()) return null;
    return { code: `#${state.origin.slot}`, inGroup: true };
  },
  getGroupDocLabel: () =>
    state.activeFileName || state.workingBank?.name || MAX_RANGE_INFO.label,
  countUnsyncedSlots: () => {
    let n = 0;
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      const slot = state.workingBank?.slots?.[s];
      if (slot && ((!slot.empty && !slot.synced) || (slot.empty && slot.synthNeedsClear))) n++;
    }
    return n;
  },
  getAlsoStoreToSynth: () => state.alsoStoreToSynth,
  setAlsoStoreToSynth: (v) => {
    state.alsoStoreToSynth = v;
    savePrefs();
  },
  onSaveScratchToOrigin: ({ writeToSynth }) =>
    storeScratchToSlot(state.origin.slot, state.patchName, { writeToSynth }),
  onOpenStoreTo: openStoreToDialogAsync,
  onSaveGroupToDisk: () => groupFileIO.save(false),
  onStoreUnsyncedToSynth: () => sendWholeBankToMax({ onlyUnsynced: true }),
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

function ensureMaxMidiEnabled() {
  if (!state.midiOut) return;
  if (state.enabledMidiOutIds.has(state.midiOut.id)) return;
  const msg = encodeEnableAllMIDI();
  if (sendRawMidi(msg, 'Enable All MIDI Send/Receives (auto)')) {
    state.enabledMidiOutIds.add(state.midiOut.id);
  }
}

function sendSingleParamCC(paramId, value) {
  if (!state.midiOut) return;
  ensureMaxMidiEnabled();
  const p = PARAM_BY_ID.get(paramId);
  sendRawMidi(encodeParamCC(state.channel, paramId, value), `CC #${paramId} ${p.shortName} = ${value}`);
}

function scheduleCCSend(paramId, value, isFinal) {
  if (!state.midiOut) return;
  const entry = ccThrottle.get(paramId) || { lastSentAt: 0, lastVal: null, timer: null };
  const now = performance.now();
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }

  if (isFinal) {
    if (entry.lastVal !== value) {
      sendSingleParamCC(paramId, value);
      entry.lastSentAt = now;
      entry.lastVal = value;
    }
    ccThrottle.set(paramId, entry);
    return;
  }

  const elapsed = now - entry.lastSentAt;
  if (elapsed >= CC_MIN_INTERVAL_MS && entry.lastVal !== value) {
    sendSingleParamCC(paramId, value);
    entry.lastSentAt = now;
    entry.lastVal = value;
  } else {
    entry.timer = setTimeout(() => {
      entry.timer = null;
      const latest = state.patch[paramId];
      if (entry.lastVal !== latest) {
        sendSingleParamCC(paramId, latest);
        entry.lastSentAt = performance.now();
        entry.lastVal = latest;
      }
    }, Math.max(4, CC_MIN_INTERVAL_MS - elapsed));
  }
  ccThrottle.set(paramId, entry);
}

/**
 * Push any patch cleanly into MAX's live Scratchpad by dumping to reserved slot #99
 * and selecting #99 via Program Change (~55ms total, atomic, zero CC lag).
 */
function sendScratchToMaxLive(params = state.patch, label = 'Scratch') {
  if (!state.midiOut) return false;
  ensureMaxMidiEnabled();
  const sysex = encodeSoundDumpSysEx(SCRATCH_RAM_SLOT, params);
  if (!sendRawMidi(sysex, `Live Scratch Dump -> #${SCRATCH_RAM_SLOT} (${label})`)) return false;
  setTimeout(() => {
    if (!state.midiOut) return;
    sendRawMidi(encodeProgramChange(state.channel, SCRATCH_RAM_SLOT), `Program Change -> #${SCRATCH_RAM_SLOT} (activate Scratch)`);
  }, 55);
  ccThrottle.clear();
  return true;
}

/**
 * Save current scratch patch into a writable user RAM slot (80–98):
 * updates the local Group slot and optionally sends SysEx + Program Change to MAX.
 */
function storeScratchToSlot(slotNum, customName = null, { writeToSynth = true } = {}) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return false;
  const slot = state.workingBank.slots[slotNum];
  const now = new Date().toISOString();
  slot.params = cloneParams(state.patch);
  if (customName !== null) {
    slot.name = customName.trim();
  }
  if (!slot.created || slot.empty) slot.created = now;
  slot.updated = now;
  slot.empty = false;

  let sentHw = false;
  if (writeToSynth && state.midiOut) {
    const sysex = encodeSoundDumpSysEx(slotNum, state.patch);
    if (sendRawMidi(sysex, `Store Patch -> #${slotNum} "${slot.name || 'Untitled'}"`)) {
      sentHw = true;
      setTimeout(() => {
        if (!state.midiOut) return;
        sendRawMidi(encodeProgramChange(state.channel, slotNum), `Program Change -> #${slotNum}`);
      }, 55);
    }
  }
  slot.synced = sentHw;
  slot.diskSynced = false;
  slot.synthNeedsClear = false;

  const label = slot.name ? `#${slotNum} · ${slot.name}` : `#${slotNum}`;
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.origin = { kind: 'ram', slot: slotNum, label };
  state.patchName = slot.name;
  state.cleanPatchName = slot.name;
  state.cleanPatch = cloneParams(state.patch);
  state.scratchDirty = false;
  ccThrottle.clear();

  markBankModified(true);
  persistScratch();
  syncAllControlsFromPatch();
  renderBankSidebar();

  setActionStatus(
    sentHw
      ? `Stored "${slot.name || '#' + slotNum}" to MAX slot #${slotNum} & Group slot`
      : writeToSynth
        ? `Saved "${slot.name || '#' + slotNum}" in Group slot #${slotNum} (offline — MAX slot unchanged)`
        : `Saved "${slot.name || '#' + slotNum}" in Group slot #${slotNum} (MAX slot unchanged)`,
    'ok'
  );
  return true;
}

function storeSingleSlotToSynth(slotNum) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return;
  const activeSlot = isWritableOrigin() ? state.origin.slot : null;
  if (slotNum === activeSlot && state.scratchDirty) {
    if (!ensureMidiOut()) return;
    storeScratchToSlot(slotNum, state.patchName, { writeToSynth: true });
    return;
  }
  const slot = state.workingBank.slots[slotNum];
  if (!slot || (slot.empty && !slot.synthNeedsClear)) return;
  if (!ensureMidiOut()) return;
  const sysex = encodeSoundDumpSysEx(slotNum, slot.params);
  const label = slot.empty ? 'empty patch' : `"${slot.name || '#' + slotNum}"`;
  if (sendRawMidi(sysex, `Store Patch -> #${slotNum} ${slot.empty ? '(empty/Init)' : `"${slot.name || 'Untitled'}"`}`)) {
    slot.synced = true;
    slot.synthNeedsClear = false;
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    setActionStatus(`Stored ${label} to MAX slot #${slotNum}`, 'ok');
  }
}

function fetchPresetFromMax(presetNum) {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (MAX MIDI OUT) to Fetch', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  const req = encodeSoundDumpRequest(presetNum);
  const pStr = String(presetNum).padStart(2, '0');
  if (!sendRawMidi(req, `SysEx Dump Request -> Preset #${pStr}`)) return;
  setActionStatus(`Waiting for Preset #${pStr} from MAX…`);

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    setActionStatus(`No SysEx reply for #${pStr} — verify MAX MIDI OUT -> MIDI In`, 'error');
    logMidi('err', `Timed out waiting for Sound Dump #${pStr}`);
  }, 2500);
}

// ==================== MIDI RECEIVE ====================
function handleMidiMessage(event) {
  const data = event.data;
  if (!data || data.length === 0) return;
  if (data[0] >= 0xF8) return;

  if (data[0] === 0xF0) {
    const decoded = decodeSoundDumpSysEx(data);
    if (decoded) {
      const srcLabel = decoded.deviceId === 0x05 ? 'Six-Trak' : 'MAX';
      const pStr = String(decoded.preset).padStart(2, '0');
      logMidi('rx', `Received ${srcLabel} Sound Dump #${pStr} (${data.length} bytes)`, data);

      if (state.bankFetchResolver) {
        state.bankFetchResolver(decoded);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }

      const isUserRam = decoded.preset >= RAM_SLOT_MIN && decoded.preset <= RAM_SLOT_MAX;
      const existingName = isUserRam ? state.workingBank.slots[decoded.preset]?.name || '' : '';
      const origin = isUserRam
        ? {
            kind: 'ram',
            slot: decoded.preset,
            label: existingName ? `#${pStr} · ${existingName}` : `${srcLabel} #${pStr}`,
          }
        : decoded.preset === SCRATCH_RAM_SLOT
        ? { kind: 'scratch', slot: null, label: `${srcLabel} Scratch #99` }
        : { kind: 'rom', slot: decoded.preset, label: `${srcLabel} ROM #${pStr}` };

      loadIntoScratch(decoded.patch, origin, {
        sendToSynth: decoded.preset !== SCRATCH_RAM_SLOT,
        patchName: existingName || `${srcLabel} #${pStr}`,
      });
      setActionStatus(`Fetched Preset #${pStr} from ${srcLabel} into Scratch`, 'ok');
      return;
    }
    logMidi('rx', `SysEx (${data.length} bytes)`, data);
    return;
  }

  if ((data[0] & 0xF0) === 0xC0 && data.length >= 2) {
    const p = data[1] & 0x7F;
    const ch = (data[0] & 0x0F) + 1;
    logMidi('rx', `Program Change Ch ${ch} -> #${String(p).padStart(2, '0')}`, data);
  }
}

// ==================== RANDOMIZE & SYX I/O ====================
async function randomizePatch() {
  if (!(await guardUnsavedChanges('load a random patch'))) return;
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

  loadIntoScratch(p, { kind: 'random', slot: null, label: 'Random Patch' }, { patchName: 'Random Patch' });
  setActionStatus('Generated random patch in Scratch', 'ok');
}

function exportSyxFile() {
  const slotNum = isWritableOrigin() ? state.origin.slot : RAM_SLOT_MIN;
  const sysex = encodeSoundDumpSysEx(slotNum, state.patch);
  const slotName = state.patchName || (isWritableOrigin() ? state.workingBank.slots[slotNum]?.name : '');
  const suffix = slotName ? `-${sanitizeFilename(slotName)}` : '';
  const filename = `sci-max-patch-${String(slotNum).padStart(2, '0')}${suffix}.syx`;
  triggerDownload(filename, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${filename}`, 'ok');
}

async function importSyxFile(file) {
  if (!file) return;
  if (!(await guardUnsavedChanges(`import ${file.name}`))) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  const patches = decodeMultiSysEx(buf);
  if (patches.length === 0) {
    setActionStatus('Invalid .syx file (no valid 37-byte MAX or Six-Trak sound dumps found)', 'error');
    return;
  }

  if (patches.length > 1) {
    const baseName = file.name.replace(/\.syx$/i, '');
    const importedBank = bankFromSysExPatches(patches, baseName);
    loadBankIntoWorkspace(importedBank, null, '');
    setActionStatus(`Imported ${countPopulatedSlots(importedBank)} patches from ${file.name} into group`, 'ok');
    return;
  }

  const decoded = patches[0];
  const baseName = file.name.replace(/\.syx$/i, '').slice(0, 40);
  loadIntoScratch(
    decoded.patch,
    {
      kind: 'file',
      slot: null,
      label: file.name.slice(0, 28),
    },
    { patchName: baseName }
  );
  setActionStatus(`Imported ${file.name} into Scratch`, 'ok');
}

// ==================== 19-SLOT RAM BANK MANAGER (80–98) ====================
function markBankModified(isDirtyOnDisk = true) {
  saveWorkingBank(state.workingBank);
  if (isDirtyOnDisk) state.fileDirty = true;
  groupFileIO.updateStatus();
}

async function selectBankSlot(slotNum, { skipConfirm = false, sendToSynth = true } = {}) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return;
  if (!skipConfirm && !(await guardUnsavedChanges(`load #${slotNum}`))) return;

  const slot = state.workingBank.slots[slotNum];
  const label = slot.name ? `#${slotNum} · ${slot.name}` : `#${slotNum}`;
  loadIntoScratch(slot.params, { kind: 'ram', slot: slotNum, label }, { sendToSynth, patchName: slot.name || '' });
  setActionStatus(`Loaded ${label} into Scratch`);
}

function swapBankSlots(fromSlot, toSlot) {
  if (fromSlot === toSlot) return;
  const tmp = state.workingBank.slots[fromSlot];
  const hadNonEmpty = !tmp.empty || !state.workingBank.slots[toSlot].empty;
  const now = new Date().toISOString();
  state.workingBank.slots[fromSlot] = state.workingBank.slots[toSlot];
  state.workingBank.slots[toSlot] = tmp;
  state.workingBank.slots[fromSlot].synced = false;
  state.workingBank.slots[toSlot].synced = false;
  state.workingBank.slots[fromSlot].diskSynced = false;
  state.workingBank.slots[toSlot].diskSynced = false;
  state.workingBank.slots[fromSlot].synthNeedsClear = Boolean(hadNonEmpty && state.workingBank.slots[fromSlot].empty);
  state.workingBank.slots[toSlot].synthNeedsClear = Boolean(hadNonEmpty && state.workingBank.slots[toSlot].empty);
  if (!state.workingBank.slots[fromSlot].empty) state.workingBank.slots[fromSlot].updated = now;
  if (!state.workingBank.slots[toSlot].empty) state.workingBank.slots[toSlot].updated = now;
  markBankModified(true);
  renderBankSidebar();
  setActionStatus(`Swapped #${fromSlot} <-> #${toSlot}`, 'ok');
}

const groupSidebar = createGroupSidebar({
  synthName: 'MAX',
  supportsStoreToRange: false,
  elements: el,
  state,
  getWorkingBank: () => state.workingBank,
  getRangeInfo: () => MAX_RANGE_INFO,
  getSlotEntries: (bank) => {
    const out = [];
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      const slot = bank.slots[s];
      out.push({
        key: s,
        numText: String(s),
        code: `#${s}`,
        slot,
        empty: Boolean(slot.empty),
        synced: Boolean(slot.synced),
        diskSynced: Boolean(slot.diskSynced),
        nameText: slot.name || (slot.empty ? '— empty —' : `Patch #${s}`),
      });
    }
    return out;
  },
  getActiveSlotKey: () => (isWritableOrigin() ? state.origin.slot : null),
  onUpdateFileStatus: () => groupFileIO.updateStatus(),
  onPopulateBrowserDest: () => {
    const bank = state.workingBank;
    for (const opt of el.storeSlotSelect.options) {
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
  onSelectSlot: (s) => selectBankSlot(s),
  onSaveScratchToSlot: (s) => storeScratchToSlot(s, state.patchName, { writeToSynth: false }),
  onStoreSlotToSynth: (s) => storeSingleSlotToSynth(s),
  onCommitRename: (slotNum, trimmed) => {
    const slot = state.workingBank.slots[slotNum];
    if (trimmed === slot.name) return;
    const now = new Date().toISOString();
    slot.name = trimmed;
    if (trimmed) {
      if (!slot.created || slot.empty) slot.created = now;
      slot.empty = false;
    }
    slot.updated = now;
    slot.diskSynced = false;
    slot.synthNeedsClear = false;
    markBankModified(true);
    if (isWritableOrigin() && state.origin.slot === slotNum) {
      state.origin.label = trimmed ? `#${slotNum} · ${trimmed}` : `#${slotNum}`;
      if (!state.scratchDirty) {
        state.patchName = trimmed;
        state.cleanPatchName = trimmed;
      }
      persistScratch();
      updateOriginDisplay();
    }
  },
  onSwapSlots: swapBankSlots,
  confirmClearSlot,
  onClearSlot: (slotNum, entry) => {
    const blank = createEmptySlot(slotNum, false);
    blank.synthNeedsClear = true;
    state.workingBank.slots[slotNum] = blank;
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Cleared Group slot ${entry.code} (click red synth dot or Store → Synth to clear on MAX)`);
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

async function sendWholeBankToMax({ onlyUnsynced = false } = {}) {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;

  const slotNums = [];
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const slot = state.workingBank.slots[s];
    if (slot && ((!slot.empty && (!onlyUnsynced || !slot.synced)) || (slot.empty && slot.synthNeedsClear))) {
      slotNums.push(s);
    }
  }
  if (slotNums.length === 0) {
    setActionStatus('All populated slots (80–98) are already synced', 'ok');
    return;
  }

  state.bankTransferCancel = false;
  setBankProgress(true, 0, 'Storing 80–98…', 'store');

  let sent = 0;
  try {
    for (const slotNum of slotNums) {
      if (state.bankTransferCancel) break;
      const slot = state.workingBank.slots[slotNum];
      sent++;
      const pct = Math.round((sent / slotNums.length) * 100);
      setBankProgress(true, pct, `Storing #${slotNum} (${sent}/${slotNums.length})…`, 'store');
      state.midiOut.send(encodeSoundDumpSysEx(slotNum, slot.params));
      slot.synced = true;
      slot.synthNeedsClear = false;
      await new Promise((r) => setTimeout(r, 45));
    }

    // Re-activate current scratch patch in #99 so MAX continues sounding like Scratch
    sendScratchToMaxLive(state.patch, state.origin.label);
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    logMidi('tx', `Stored ${sent} slot(s) (80–98) to MAX`);
    setActionStatus(
      state.bankTransferCancel
        ? `Store canceled after ${sent} patches`
        : `Stored ${sent} patch${sent === 1 ? '' : 'es'} to MAX (80–98)`,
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

function requestSingleSlotAsync(slotNum, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      state.bankFetchResolver = null;
      resolve(null);
    }, timeoutMs);

    state.bankFetchResolver = (decoded) => {
      if (settled || decoded.preset !== slotNum) return;
      settled = true;
      clearTimeout(timer);
      state.bankFetchResolver = null;
      resolve(decoded);
    };

    state.midiOut.send(encodeSoundDumpRequest(slotNum));
  });
}

async function fetchWholeBankFromMax({ skipGuard = false } = {}) {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (MAX MIDI OUT) to Fetch Group', 'error');
    return;
  }

  if (!skipGuard) {
    if (!(await guardUnsavedChanges('fetch slots 80–98 from MAX'))) return;
    if (!(await guardUnsavedGroup('fetch slots 80–98 from MAX'))) return;
    groupFileIO.unlink(false);
  }

  state.bankTransferCancel = false;
  setBankProgress(true, 0, 'Fetching 80–98…', 'fetch');

  let fetchedCount = 0;
  const now = new Date().toISOString();
  try {
    for (let i = 0; i < RAM_SLOT_COUNT; i++) {
      if (state.bankTransferCancel) break;
      const slotNum = RAM_SLOT_MIN + i;
      const pct = Math.round(((i + 1) / RAM_SLOT_COUNT) * 100);
      setBankProgress(true, pct, `Fetching #${slotNum} (${i + 1}/${RAM_SLOT_COUNT})…`, 'fetch');

      const decoded = await requestSingleSlotAsync(slotNum, 1200);
      if (decoded) {
        fetchedCount++;
        const slot = state.workingBank.slots[slotNum];
        slot.params = cloneParams(decoded.patch);
        if (!slot.created || slot.empty) slot.created = now;
        slot.updated = now;
        slot.empty = false;
        slot.synced = true;
        slot.diskSynced = false;
        slot.synthNeedsClear = false;
        if (!slot.name) slot.name = `MAX #${slotNum}`;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    if (fetchedCount > 0) {
      saveWorkingBank(state.workingBank);
      groupFileIO.markClean();
      const activeSlot = isWritableOrigin() ? state.origin.slot : null;
      let reloadSlot = activeSlot && !state.workingBank.slots[activeSlot]?.empty ? activeSlot : null;
      if (reloadSlot === null) {
        for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
          if (!state.workingBank.slots[s].empty) { reloadSlot = s; break; }
        }
      }
      if (reloadSlot !== null) {
        await selectBankSlot(reloadSlot, { skipConfirm: true, sendToSynth: true });
      } else {
        renderBankSidebar();
      }
      setActionStatus(
        state.bankTransferCancel
          ? `Fetch canceled (${fetchedCount} slots loaded)`
          : `Fetched ${fetchedCount}/${RAM_SLOT_COUNT} slots (80–98) from MAX`,
        'ok'
      );
    } else {
      setActionStatus('No SysEx responses received — check MAX MIDI OUT -> MIDI In', 'error');
    }
  } finally {
    state.bankFetchResolver = null;
    state.bankTransferCancel = false;
    setBankProgress(false, 0, '', 'fetch');
  }
}

// ==================== STORE TO… & FETCH FROM… DIALOGS ====================
function openStoreToDialogAsync() {
  return new Promise((resolve) => {
    state.pendingStoreResolve = resolve;
    // Default destination: source RAM slot if writable, else first empty slot, else 80
    let defSlot = RAM_SLOT_MIN;
    if (isWritableOrigin()) {
      defSlot = state.origin.slot;
    } else {
      for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
        if (state.workingBank.slots[s].empty) {
          defSlot = s;
          break;
        }
      }
    }
    el.storeSlotSelect.value = String(defSlot);
    el.storeNameInput.value = state.patchName || state.workingBank.slots[defSlot].name || '';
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

  let firstSlot = RAM_SLOT_MIN;
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    if (!bank.slots[s].empty) { firstSlot = s; break; }
  }
  selectBankSlot(firstSlot, { skipConfirm: true, sendToSynth: false });
}

const groupFileIO = createGroupFileIO({
  elements: { ...el, docDot: el.bankDocDot, docNameInput: el.bankNameInput },
  state,
  fileSuffix: '.json',
  getSuggestedFilename: (bank) =>
    suggestGroupFilename('max', bank, MAX_RANGE_INFO, sanitizeFilename),
  syxInvalidMessage: 'No valid MAX/Six-Trak SysEx patches found in file',
  getWorkingBank: () => state.workingBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches,
  encodeBankSysEx,
  getSyxExportInfo: (bank, bytes) => {
    const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-80-98.syx`;
    return {
      filename,
      statusMessage: `Exported 19-slot SysEx group (${bytes.length} bytes) -> ${filename}`,
    };
  },
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  guardUnsavedChanges,
  guardUnsavedGroup,
  beforeSave,
  onAfterSave: ({ fileName }) => {
    if (fileName) state.workingBank.name = fileName;
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      const slot = state.workingBank.slots[s];
      if (slot && !slot.empty) slot.diskSynced = true;
    }
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
  },
  onBankLoaded: (bank, { isSyx, fileName, handle }) => {
    if (!isSyx && fileName) bank.name = fileName;
    if (handle) state.lastDirHandle = handle;
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      if (bank.slots[s]) bank.slots[s].diskSynced = !isSyx && Boolean(handle);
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
  defaultGroupLabel: 'MAX Group',
  backupFileSuffix: '.json',
  syxInvalidMessage: 'No valid MAX/Six-Trak SysEx patches found in file',
  auditionTooltip: 'Send directly to MAX scratch slot (#99) without altering your working group',
  getWorkingBank: () => state.workingBank,
  getArchives: () => state.archives,
  setArchives: (next) => { state.archives = next; },
  countPopulatedSlots,
  getSlotCount: () => RAM_SLOT_COUNT,
  getSlotEntries: (bank) => {
    const out = [];
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      const slot = bank.slots[s];
      out.push({
        key: s,
        numText: String(s),
        nameText: slot.name || (slot.empty ? '— empty —' : `Patch #${s}`),
        empty: Boolean(slot.empty),
        slot,
      });
    }
    return out;
  },
  getDefaultDestValue: () => (isWritableOrigin() ? state.origin.slot : RAM_SLOT_MIN),
  getDestLabel: (val) => `#${Number(val) || RAM_SLOT_MIN}`,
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
    loadBankIntoWorkspace(createEmptyBank(nextName), null, '');
    setActionStatus(`Archived "${archiveName}" & started fresh group`, 'ok');
  },
  onLoadWholeGroup: (cloned, name) => {
    loadBankIntoWorkspace(cloned, null, '');
    setActionStatus(`Loaded group "${name}" into workspace`, 'ok');
  },
  onAuditionSlot: ({ key: s, slot }) => {
    if (!ensureMidiOut()) return;
    sendScratchToMaxLive(slot.params, `${slot.name || '#' + s} (Audition)`);
    setActionStatus(`Auditioning "${slot.name || '#' + s}" on MAX (#99)`, 'ok');
  },
  onPullSlot: ({ key: s, slot }, destVal) => {
    const targetNum = Number(destVal) || RAM_SLOT_MIN;
    const target = state.workingBank.slots[targetNum];
    const now = new Date().toISOString();
    target.params = cloneParams(slot.params);
    target.name = slot.name || `Pulled #${s}`;
    target.created = slot.created || now;
    target.updated = now;
    target.empty = false;
    target.synced = false;
    target.diskSynced = false;
    target.synthNeedsClear = false;
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Pulled "${target.name}" into Group slot #${targetNum}`, 'ok');
    for (let next = targetNum + 1; next <= RAM_SLOT_MAX; next++) {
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

  el.patchNameInput.addEventListener('input', () => {
    const val = el.patchNameInput.value.slice(0, 40);
    if (state.patchName !== val) {
      const wasDirty = state.scratchDirty;
      state.patchName = val;
      state.scratchDirty = isScratchModified();
      updateOriginDisplay();
      if (wasDirty !== state.scratchDirty) renderBankSidebar();
      persistScratch();
    }
  });

  el.btnResend.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    if (sendScratchToMaxLive(state.patch, state.origin.label)) {
      setActionStatus(`Resent "${state.origin.label}" to MAX live scratch (#99)`, 'ok');
    }
  });

  el.btnStoreOrigin.addEventListener('click', () => {
    if (!isWritableOrigin()) return;
    const slotNum = state.origin.slot;
    storeScratchToSlot(slotNum, state.patchName);
  });

  el.btnStoreTo.addEventListener('click', () => openStoreToDialogAsync());

  el.storeSlotSelect.addEventListener('change', () => {
    if (!state.patchName) {
      const slotNum = Number(el.storeSlotSelect.value);
      el.storeNameInput.value = state.workingBank.slots[slotNum]?.name || '';
    }
  });
  el.storeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const slotNum = Number(el.storeSlotSelect.value);
    const name = el.storeNameInput.value;
    const writeToSynth = el.storeAlsoSynth ? el.storeAlsoSynth.checked : true;
    state.alsoStoreToSynth = writeToSynth;
    savePrefs();
    storeScratchToSlot(slotNum, name, { writeToSynth });
    finishStoreDialog(true);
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
    if (typeof state.origin.slot === 'number') {
      el.fetchPresetSelect.value = String(state.origin.slot);
    }
    el.fetchDialog.showModal();
  });
  el.btnFetchClose.addEventListener('click', () => el.fetchDialog.close());
  el.btnFetchSelectOnly.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    ensureMaxMidiEnabled();
    const p = Number(el.fetchPresetSelect.value);
    sendRawMidi(encodeProgramChange(state.channel, p), `Program Change -> #${String(p).padStart(2, '0')}`);
    setActionStatus(`Selected Preset #${String(p).padStart(2, '0')} on MAX`, 'ok');
  });
  el.btnFetchConfirm.addEventListener('click', async () => {
    const p = Number(el.fetchPresetSelect.value);
    el.fetchDialog.close();
    if (!(await guardUnsavedChanges(`fetch Preset #${String(p).padStart(2, '0')}`))) return;
    fetchPresetFromMax(p);
  });

  // Utility strip
  el.btnCompareScratch.addEventListener('click', toggleCompareOriginal);

  el.btnRevertScratch.addEventListener('click', () => {
    if (!state.scratchDirty) return;
    const wasComparing = state.comparingOriginal;
    loadIntoScratch(state.cleanPatch, state.origin, {
      sendToSynth: !wasComparing,
      patchName: state.cleanPatchName,
    });
    setActionStatus(`Reverted Scratch to ${state.origin.label}`, 'ok');
  });

  el.btnEnableMidi.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    if (sendRawMidi(encodeEnableAllMIDI(), 'Enable All MIDI Send/Receives (F0 01 7E F7)')) {
      state.enabledMidiOutIds.add(state.midiOut.id);
      setActionStatus('Sent Enable All MIDI (7E) to MAX', 'ok');
    }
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
    isBlockingModalOpen: () => el.stashDialog.open || el.storeDialog.open || el.unsavedDialog.open,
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

  el.btnInitSaw.addEventListener('click', async () => {
    if (!(await guardUnsavedChanges('load Init Saw'))) return;
    loadIntoScratch(createBasicSound('saw'), { kind: 'init', slot: null, label: 'Init Saw' }, { patchName: 'Init Saw' });
    setActionStatus('Loaded Basic Sound #1 (Sawtooth) into Scratch', 'ok');
  });

  el.btnInitPulse.addEventListener('click', async () => {
    if (!(await guardUnsavedChanges('load Init Pulse'))) return;
    loadIntoScratch(createBasicSound('pulse'), { kind: 'init', slot: null, label: 'Init Pulse' }, { patchName: 'Init Pulse' });
    setActionStatus('Loaded Basic Sound #2 (50% Pulse) into Scratch', 'ok');
  });

  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportSyxFile);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', (e) => { importSyxFile(e.target.files?.[0]); e.target.value = ''; });

  // Sidebar bank controls
  groupSidebar.bind();
  el.btnSendBank.addEventListener('click', () => sendWholeBankToMax());
  el.btnFetchBank.addEventListener('click', () => fetchWholeBankFromMax());

  el.btnCopySlot.addEventListener('click', () => {
    state.copiedSlot = {
      label: state.origin.label,
      name: state.patchName || state.origin.label,
      params: cloneParams(state.patch),
    };
    el.btnPasteSlot.disabled = false;
    setActionStatus(`Copied "${state.copiedSlot.label}"`);
  });

  el.btnPasteSlot.addEventListener('click', async () => {
    if (!state.copiedSlot) return;
    if (!(await guardUnsavedChanges('paste into Scratch'))) return;
    loadIntoScratch(
      state.copiedSlot.params,
      { kind: 'paste', slot: null, label: `Paste (${state.copiedSlot.label})` },
      { patchName: state.copiedSlot.name || '' }
    );
    setActionStatus('Pasted patch into Scratch', 'ok');
  });

  groupFileIO.bind();
  archiveBrowser.bind();

  el.btnCopySysex.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.sysexHexPreview.textContent);
      setActionStatus('Copied 37-byte SysEx hex to clipboard', 'ok');
    } catch {
      setActionStatus('Clipboard copy unavailable', 'error');
    }
  });
  el.btnClearLog.addEventListener('click', () => { el.midiLog.innerHTML = ''; });
}

// ==================== BOOTSTRAP ====================
async function boot() {
  if (!window.name) window.name = 'webmidi-editor-max';
  populateStaticSelects();
  paramControls.build();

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

  // Restore saved scratch buffer, or seed from RAM #80
  const savedScratch = loadScratchState();
  if (savedScratch) {
    state.patch = savedScratch.patch;
    state.cleanPatch = savedScratch.cleanPatch;
    state.origin = savedScratch.origin;
    const fallbackName =
      savedScratch.origin?.kind === 'ram' && typeof savedScratch.origin.slot === 'number'
        ? state.workingBank.slots[savedScratch.origin.slot]?.name || ''
        : '';
    state.patchName = savedScratch.patchName || fallbackName;
    state.cleanPatchName = savedScratch.cleanPatchName || state.patchName;
    state.scratchDirty = savedScratch.dirty;
  } else {
    const s80 = state.workingBank.slots[RAM_SLOT_MIN];
    state.patch = cloneParams(s80.params);
    state.cleanPatch = cloneParams(s80.params);
    state.patchName = s80.name || '';
    state.cleanPatchName = s80.name || '';
    state.origin = {
      kind: 'ram',
      slot: RAM_SLOT_MIN,
      label: s80.name ? `#${RAM_SLOT_MIN} · ${s80.name}` : `#${RAM_SLOT_MIN}`,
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
