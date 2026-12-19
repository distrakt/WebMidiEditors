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
  toHex,
} from './pro800-midi.js';
import {
  RAM_GROUPS,
  todayDateString,
  getGroupInfo,
  getGroupSlotCount,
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
import { createWebMidiHost } from '../common/webmidi-host.js';
import { createParamControls } from '../common/param-controls.js';
import { createArchiveBrowser } from '../common/archive-browser.js';
import { createGroupFileIO } from '../common/group-file-io.js';

// ==================== APPLICATION STATE ====================
const STORAGE_KEY = 'behringer-pro800-editor-prefs-v1';

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 1, // Pro-800 defaults to Channel 1
  kbdPlay: true,
  kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
  followKnobs: true, // Live hardware knob -> web slider animation
  sidebarOpen: true,
  detectedFirmware: '',

  pendingFetchTimer: null,
  pendingFetchSlot: null,
  pendingScratchPcTimer: null,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,

  // Disconnected Scratch Buffer (never overwrites stored slots until Store)
  patch: createInitPatch('saw'),
  cleanPatch: createInitPatch('saw'),
  origin: { kind: 'ram', slot: 0, label: 'A00 · Init 1-Osc Saw' },
  scratchDirty: false,
  comparingOriginal: false,

  // Working RAM group bank state
  workingBank: null,
  archives: [],
  activeFileHandle: null,
  activeFileName: '',
  fileDirty: false,
  copiedSlot: null,
  pendingStoreResolve: null,
};

let kbdController = null;
let promptUnsaved = null;

// Gentle CC pacing for live slider drags + Pro-800 11-bit (0xF000 | lsb<<5) tracking
const ccThrottle = new Map();
const hwCcState = new Map(); // key -> { top4, msb, lsb, exactMax, lsbTimer }
const CC_MIN_INTERVAL_MS = 20;
// Pro-800 FW 1.4.6 anti-zipper slews coarse MSB jumps at ~1.8 ms per MSB step,
// overwriting any Fine LSB that arrives before the slew finishes.
const LSB_SLEW_BASE_MS = 25;
const LSB_SLEW_PER_MSB_MS = 2.4;

// Incoming Follow-Knobs state (rAF batched, never echoes back to MIDI Out)
const incomingMsbTime = new Map(); // ccMsb -> timestamp (guards CC 80 Subdivision quirk)
const pendingUiKeys = new Set();
let uiRafId = null;
let followLedTimer = null;
let persistDebounceTimer = null;

// ==================== DOM REFERENCES ====================
const el = {
  fwLabel: document.getElementById('fw-label'),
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
  deepDrawer: document.getElementById('deep-drawer'),
  btnTestNote: document.getElementById('btn-test-note'),
  chkKbdPlay: document.getElementById('chk-kbd-play'),
  kbdToggleLabel: document.querySelector('label[for="chk-kbd-play"]'),
  kbdOctLabel: document.getElementById('kbd-oct-label'),
  btnOctDown: document.getElementById('btn-oct-down'),
  btnOctUp: document.getElementById('btn-oct-up'),
  chkFollowKnobs: document.getElementById('chk-follow-knobs'),
  followKnobsLabel: document.getElementById('follow-knobs-label'),

  btnInitSaw: document.getElementById('btn-init-saw'),
  btnInitBrass: document.getElementById('btn-init-brass'),
  btnInitPad: document.getElementById('btn-init-pad'),
  btnRandomize: document.getElementById('btn-randomize'),
  btnImportSyx: document.getElementById('btn-import-syx'),
  btnExportSyx: document.getElementById('btn-export-syx'),
  fileImportSyx: document.getElementById('file-import-syx'),
  actionStatus: document.getElementById('action-status'),

  btnOneOscMode: document.getElementById('btn-one-osc-mode'),
  envSvgVcf: document.getElementById('env-svg-vcf'),
  envSvgVca: document.getElementById('env-svg-vca'),

  // Sidebar
  bankSidebar: document.getElementById('bank-sidebar'),
  bankEyebrow: document.getElementById('bank-eyebrow'),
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
        followKnobs: state.followKnobs,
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

function schedulePersistScratch() {
  if (persistDebounceTimer) clearTimeout(persistDebounceTimer);
  persistDebounceTimer = setTimeout(() => {
    persistDebounceTimer = null;
    persistScratch();
  }, 250);
}

function setActionStatus(text, tone = '') {
  el.actionStatus.textContent = text;
  el.actionStatus.className = `toast-slot ${tone}`.trim();
}

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 18 });

const midiHost = createWebMidiHost({
  synthName: 'Behringer Pro-800',
  readyLogMessage: 'Web MIDI SysEx access granted (Behringer Pro-800 FW 1.4.4+ / 0x6F)',
  portNameMatch: /pro[\s-]?800/i,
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
  onConnectionChange: ({ midiAccess, midiIn, midiOut, inChanged, outChanged, userInitiated }) => {
    state.midiAccess = midiAccess;
    state.midiIn = midiIn;
    state.midiOut = midiOut;
    if (userInitiated) savePrefs();
    if (midiIn && midiOut && (inChanged || outChanged)) {
      requestFirmwareVersion();
    }
  },
  logMidi,
  setActionStatus,
});

function isWritableOrigin() {
  return (
    state.origin?.kind === 'ram' &&
    typeof state.origin.slot === 'number' &&
    state.origin.slot >= 0 &&
    state.origin.slot <= MAX_USER_SLOT
  );
}

function findGroupSlotIndex(slot) {
  if (!state.workingBank || typeof slot !== 'number') return -1;
  const g = getGroupInfo(state.workingBank.groupId);
  if (slot >= g.baseSlot && slot < g.baseSlot + g.count) {
    return slot - g.baseSlot;
  }
  return -1;
}

function isPatchModified() {
  return JSON.stringify(state.patch) !== JSON.stringify(state.cleanPatch);
}

// ==================== STATIC SELECTS & CONTROL BUILDERS ====================
function populateStorePatchOptions(bank, selectedPatch = 0) {
  const maxP = bank === 3 ? 98 : 99; // D99 is reserved for Scratch
  el.storePatchSelect.innerHTML = '';
  for (let p = 0; p <= maxP; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `${BANK_LETTERS[bank]}${String(p).padStart(2, '0')}`;
    el.storePatchSelect.appendChild(opt);
  }
  el.storePatchSelect.value = String(Math.max(0, Math.min(maxP, selectedPatch)));
}

function populateFetchPatchOptions(bank, selectedPatch = 0) {
  el.fetchPatchSelect.innerHTML = '';
  for (let p = 0; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    const code = `${BANK_LETTERS[bank]}${String(p).padStart(2, '0')}`;
    opt.textContent = bank === 3 && p === 99 ? `${code} (Live Scratch)` : code;
    el.fetchPatchSelect.appendChild(opt);
  }
  el.fetchPatchSelect.value = String(Math.max(0, Math.min(99, selectedPatch)));
}

function populateBrowserDestOptions() {
  const g = getGroupInfo(state.workingBank?.groupId ?? 0);
  const prev = el.browserDestSlot.value;
  el.browserDestSlot.innerHTML = '';
  for (let i = 0; i < g.count; i++) {
    const addr = slotToHardwareAddress(g.id, i);
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = `${addr.code} (Slot ${String(i + 1).padStart(2, '0')})`;
    el.browserDestSlot.appendChild(opt);
  }
  if (Number(prev) >= 0 && Number(prev) < g.count) {
    el.browserDestSlot.value = prev;
  }
}

function populateStaticSelects() {
  for (let ch = 1; ch <= 16; ch++) {
    const opt = document.createElement('option');
    opt.value = String(ch);
    opt.textContent = ch === 1 ? '1 (def)' : String(ch);
    el.midiChannel.appendChild(opt);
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

  populateStorePatchOptions(0, 0);
  populateFetchPatchOptions(0, 0);
}

function formatParamValue(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

const defaultSawPatch = createInitPatch('saw');
const paramControls = createParamControls({
  parameters: PARAMETERS,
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
  getDefaultValue: (p) => defaultSawPatch.params[p.key],
  getValue: (id) => state.patch.params[id],
  getCleanValue: (id) => state.cleanPatch?.params?.[id],
  isComparing: () => state.comparingOriginal,
  onChange: (id, val, { keepStash, fromBadge }) => {
    if (!fromBadge && !keepStash && clampParam(id, val) === state.patch.params[id]) return;
    onParamUserEdit(id, val, { keepStash, forceFull: Boolean(fromBadge) });
  },
  setActionStatus,
});

// ==================== UI REFRESH ====================
function displayedPatch() {
  return state.comparingOriginal ? state.cleanPatch : state.patch;
}

function refreshEnvelopePreviews() {
  const p = displayedPatch().params;
  renderEnvelopeSvg(el.envSvgVcf, p.vcfAttack, p.vcfDecay, p.vcfSustain, p.vcfRelease, MAX_14BIT, '#48b8f0');
  renderEnvelopeSvg(el.envSvgVca, p.vcaAttack, p.vcaDecay, p.vcaSustain, p.vcaRelease, MAX_14BIT, '#2fd67b');
}

function refreshSysExPreview() {
  const sysex = encodePatchSysEx(displayedPatch(), SCRATCH_SLOT);
  el.sysexHexPreview.textContent = toHex(sysex);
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
  refreshAllControls();
  if (state.comparingOriginal) {
    if (state.midiOut) sendPatchToD99(state.cleanPatch, { silentOffline: true, label: '(Compare Original)' });
    setActionStatus(`Comparing original (${state.origin.label}) — click Comparing Orig to return to edits`);
  } else {
    if (state.midiOut) sendScratchToD99({ silentOffline: true });
    setActionStatus('Returned to your live edits', 'ok');
  }
}

function refreshToolbarAndOrigin() {
  const writable = isWritableOrigin();

  if (writable) {
    const code = formatSlotCode(state.origin.slot);
    el.ledPresetNum.textContent = code;
    el.ledPresetType.textContent = 'USR';
    el.ledPresetType.className = 'led-badge ram';
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store to ${code}`;
    el.btnStoreOrigin.title = `Store scratch buffer to Pro-800 ${code} and update sidebar slot`;
  } else {
    el.ledPresetNum.textContent = 'D99';
    el.ledPresetType.textContent = 'SCR';
    el.ledPresetType.className = 'led-badge rom';
    el.btnStoreOrigin.classList.add('hidden');
  }

  el.originLabel.textContent = state.origin?.label || 'Scratch';
  el.originDirty.classList.toggle('hidden', !state.scratchDirty);
  el.btnRevertScratch.disabled = !state.scratchDirty;
  refreshCompareUi();

  if (document.activeElement !== el.patchNameInput) {
    el.patchNameInput.value = displayedPatch().name || '';
  }
}

function refreshAllControls() {
  paramControls.syncAll();
  refreshEnvelopePreviews();
  refreshToolbarAndOrigin();
  refreshSysExPreview();
}

function refreshDirtyState() {
  state.scratchDirty = isPatchModified();
  refreshToolbarAndOrigin();
  renderBankSidebar();
  persistScratch();
}

// ==================== SCRATCH BUFFER LIFECYCLE ====================
function loadIntoScratch(patch, origin, { sendToSynth = true, statusMsg = '' } = {}) {
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.patch = clonePatch(patch);
  state.cleanPatch = clonePatch(state.patch);
  state.origin = { ...origin };
  state.scratchDirty = false;

  refreshAllControls();
  renderBankSidebar();
  persistScratch();
  syncHwCcStateFromPatch(state.patch);

  if (sendToSynth && state.midiOut) {
    sendScratchToD99({ silentOffline: true });
  }
  if (statusMsg) setActionStatus(statusMsg, 'ok');
}

async function confirmDiscardOrStore(nextActionLabel) {
  if (!state.scratchDirty) return true;

  const writable = isWritableOrigin();
  const writableLabel = writable ? formatSlotCode(state.origin.slot) : null;
  const choice = await promptUnsaved({
    originLabel: state.origin?.label || 'Scratch',
    writableOriginLabel: writableLabel,
    nextActionLabel,
  });

  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  if (choice === 'store-origin' && writable) {
    storeScratchToSlot(state.origin.slot, state.patch.name);
    return true;
  }
  if (choice === 'store-as') {
    return await openStoreToDialog();
  }
  return false;
}

// ==================== USER PARAMETER EDITS ====================
function onParamUserEdit(key, value, { keepStash = false, forceFull = false } = {}) {
  if (state.comparingOriginal) return;
  if (!keepStash) paramControls.deleteStash(key);
  const clamped = clampParam(key, value);
  state.patch.params[key] = clamped;

  paramControls.syncOne(key, clamped);

  if (key.startsWith('vcf') || key.startsWith('vca')) {
    refreshEnvelopePreviews();
  }
  refreshSysExPreview();

  const wasDirty = state.scratchDirty;
  state.scratchDirty = isPatchModified();
  if (wasDirty !== state.scratchDirty) {
    refreshToolbarAndOrigin();
    renderBankSidebar();
  }
  schedulePersistScratch();

  if (state.midiOut) {
    sendParamLiveThrottled(key, clamped, { forceFull });
  }
}

function applyOneOscMode() {
  onParamUserEdit('volB', 0);
  if (state.patch.params.volA < 9000) onParamUserEdit('volA', 13107);
  if (!state.patch.params.sawA && !state.patch.params.triA && !state.patch.params.sqrA) {
    onParamUserEdit('sawA', 1);
  }
  setActionStatus('1-Osc Mode: VCO B muted (VCO A solo)', 'ok');
}

// ==================== MIDI TRANSMISSION ====================
function ensureMidiOut() {
  if (!state.midiOut) {
    setActionStatus('Select a MIDI Out port connected to Pro-800 MIDI IN', 'error');
    return false;
  }
  return true;
}

function sendRawMidi(bytes, logLabel) {
  if (!state.midiOut) return false;
  try {
    state.midiOut.send(bytes);
    if (logLabel) logMidi('tx', logLabel, bytes);
    return true;
  } catch (err) {
    logMidi('err', `MIDI send failed: ${err.message}`);
    setActionStatus(`MIDI send error: ${err.message}`, 'error');
    return false;
  }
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
      hwCcState.set(p.key, { top4: pair.top4, msb: pair.msb, lsb: pair.lsb, exactMax: pair.exactMax, lsbTimer: null });
    }
  }
}

function sendParamLiveNow(key, value, { forceFull = false } = {}) {
  const p = PARAM_BY_KEY.get(key);
  if (!p || !state.midiOut) return;

  if (p.kind === 'u16') {
    const ch = Math.max(1, Math.min(16, Math.round(Number(state.channel) || 1))) - 1;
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
      forceFull ||
      !prev ||
      prev.top4 !== pair.top4 ||
      pair.exactMax ||
      prev.exactMax;

    const nextState = { top4: pair.top4, msb: pair.msb, lsb: pair.lsb, exactMax: pair.exactMax, lsbTimer: null };
    hwCcState.set(key, nextState);

    if (pair.exactMax) {
      const msbMsg = new Uint8Array([0xB0 | ch, p.ccMsb, pair.msb]);
      sendRawMidi(msbMsg, `${p.shortName} = ${labelVal} (CC${p.ccMsb}=${pair.msb})`);
      return;
    }

    const lsbMsg = new Uint8Array([0xB0 | ch, p.ccLsb, pair.lsb]);
    if (!needMsb) {
      sendRawMidi(lsbMsg, `${p.shortName} = ${labelVal} (CC${p.ccLsb}=${pair.lsb})`);
      return;
    }

    const msbDelta = prev ? Math.abs(pair.msb - prev.msb) : 127;
    const lsbDelayMs = Math.round(LSB_SLEW_BASE_MS + msbDelta * LSB_SLEW_PER_MSB_MS);
    const msbMsg = new Uint8Array([0xB0 | ch, p.ccMsb, pair.msb]);
    sendRawMidi(msbMsg, `${p.shortName} = ${labelVal} (CC${p.ccMsb}=${pair.msb})`);
    nextState.lsbTimer = setTimeout(() => {
      nextState.lsbTimer = null;
      sendRawMidi(lsbMsg, `${p.shortName} = ${labelVal} (CC${p.ccLsb}=${pair.lsb})`);
    }, lsbDelayMs);
    return;
  }

  const msgs = encodeParamCCs(state.channel, key, value);
  for (const msg of msgs) {
    sendRawMidi(msg, `${p.shortName} = ${formatParamValue(p, value)} (CC${msg[1]}=${msg[2]})`);
  }
}

function sendParamLiveThrottled(key, value, { forceFull = false } = {}) {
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
    sendParamLiveNow(key, value, { forceFull });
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
          sendParamLiveNow(key, v, { forceFull: ff });
        }
      }, CC_MIN_INTERVAL_MS - elapsed);
    }
  }
}

function selectProgramOnSynth(slot) {
  if (!state.midiOut) return false;
  const code = formatSlotCode(slot);
  const [bankMsg, pcMsg] = encodeBankAndProgramChange(state.channel, slot);
  const ok1 = sendRawMidi(bankMsg, `Bank Select ${BANK_LETTERS[bankMsg[2]]} (CC0=${bankMsg[2]})`);
  const ok2 = sendRawMidi(pcMsg, `Program Change ${code} (PC=${pcMsg[1]})`);
  return ok1 && ok2;
}

/**
 * Push a full patch into reserved live scratch slot D99 (slot 399) and select it
 * so the Pro-800 loads and plays it immediately.
 */
function sendPatchToD99(patch, { silentOffline = false, label = '' } = {}) {
  if (!state.midiOut) {
    if (!silentOffline) ensureMidiOut();
    return false;
  }
  const sysex = encodePatchSysEx(patch, SCRATCH_SLOT);
  const nameTag = patch.name ? ` "${normalizeHardwareName(patch.name)}"` : '';
  const ok = sendRawMidi(sysex, `Scratch Dump -> D99${nameTag} ${label}`.trim());
  if (!ok) return false;

  syncHwCcStateFromPatch(patch);
  if (state.pendingScratchPcTimer) clearTimeout(state.pendingScratchPcTimer);
  state.pendingScratchPcTimer = setTimeout(() => {
    state.pendingScratchPcTimer = null;
    selectProgramOnSynth(SCRATCH_SLOT);
  }, 45);
  return true;
}

function sendScratchToD99({ silentOffline = false } = {}) {
  return sendPatchToD99(state.patch, { silentOffline });
}

function requestFirmwareVersion() {
  if (!state.midiOut || !state.midiIn) return;
  sendRawMidi(encodeVersionRequest(), 'Version Request (08 00)');
}

// ==================== STORE TO PRO-800 RAM ====================
function storeScratchToSlot(slot, newName) {
  const targetSlot = Math.max(0, Math.min(MAX_USER_SLOT, Math.round(Number(slot) || 0)));
  const code = formatSlotCode(targetSlot);
  const rawName = (newName ?? state.patch.name ?? '').trim().slice(0, 40);
  const markingEmpty = isEmptySentinelName(rawName);
  const cleanName = markingEmpty ? '' : (rawName || `Patch ${code}`);

  const patchForHw = clonePatch(state.patch);
  patchForHw.name = markingEmpty ? EMPTY_SENTINEL_NAME : cleanName;
  state.patch.name = cleanName;
  el.patchNameInput.value = cleanName;

  let hwStored = false;
  if (state.midiOut) {
    const sysex = encodePatchSysEx(patchForHw, targetSlot);
    hwStored = sendRawMidi(sysex, `Store Patch -> ${code} "${normalizeHardwareName(patchForHw.name)}"`);
  }

  // Update sidebar if targetSlot falls inside the active working group
  const groupIdx = findGroupSlotIndex(targetSlot);
  if (groupIdx >= 0) {
    state.workingBank.slots[groupIdx] = markingEmpty
      ? { ...createEmptySlot(null), synced: hwStored }
      : {
          name: cleanName,
          notes: state.workingBank.slots[groupIdx]?.notes || '',
          patch: clonePatch(state.patch),
          empty: false,
          synced: hwStored,
        };
    saveWorkingBank(state.workingBank);
    groupFileIO.markDirty();
  }

  state.comparingOriginal = false;
  paramControls.clearStash();
  state.cleanPatch = clonePatch(state.patch);
  state.origin = {
    kind: 'ram',
    slot: targetSlot,
    label: markingEmpty ? `${code} · (Empty)` : `${code} · ${cleanName}`,
  };
  state.scratchDirty = false;
  refreshAllControls();
  renderBankSidebar();
  persistScratch();

  if (markingEmpty) {
    setActionStatus(
      hwStored
        ? `Marked Pro-800 ${code} as /empty`
        : `Cleared group slot ${code} (connect MIDI Out to store /empty on Pro-800)`,
      'ok'
    );
  } else {
    setActionStatus(
      hwStored
        ? `Stored "${cleanName}" to Pro-800 ${code}`
        : `Saved "${cleanName}" to group slot ${code} (connect MIDI Out to store on Pro-800)`,
      'ok'
    );
  }
}

function openStoreToDialog() {
  return new Promise((resolve) => {
    state.pendingStoreResolve = resolve;
    const defaultSlot = isWritableOrigin()
      ? state.origin.slot
      : getGroupInfo(state.workingBank.groupId).baseSlot;
    const { bank, patchNum } = slotToBankPatch(Math.min(MAX_USER_SLOT, defaultSlot));
    el.storeBankSelect.value = String(bank);
    populateStorePatchOptions(bank, patchNum);
    el.storeNameInput.value = state.patch.name || '';
    el.storeDialog.showModal();
    el.storeNameInput.focus();
    el.storeNameInput.select();
  });
}

function closeStoreToDialog(stored) {
  if (el.storeDialog.open) el.storeDialog.close();
  const r = state.pendingStoreResolve;
  state.pendingStoreResolve = null;
  if (r) r(Boolean(stored));
}

// ==================== FETCH FROM PRO-800 ====================
function openFetchDialog() {
  const defaultSlot = isWritableOrigin()
    ? state.origin.slot
    : getGroupInfo(state.workingBank.groupId).baseSlot;
  const { bank, patchNum } = slotToBankPatch(defaultSlot);
  el.fetchBankSelect.value = String(bank);
  populateFetchPatchOptions(bank, patchNum);
  el.fetchDialog.showModal();
}

function requestSingleFetch(slot) {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port connected to Pro-800 MIDI OUT to Fetch', 'error');
    return;
  }
  const code = formatSlotCode(slot);
  state.pendingFetchSlot = slot;
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);
  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    state.pendingFetchSlot = null;
    setActionStatus(
      `No SysEx reply from Pro-800 for ${code}. Check MIDI In/Out and FW 1.4.4+.`,
      'error'
    );
  }, 2500);

  sendRawMidi(encodeRequestPatch(slot), `Fetch Patch Request ${code}`);
  setActionStatus(`Waiting for Pro-800 patch ${code}…`);
}

// ==================== LIVE FOLLOW KNOBS (INCOMING CC -> SLIDERS) ====================
function flushPendingKnobUi() {
  uiRafId = null;
  let envTouched = false;
  for (const key of pendingUiKeys) {
    paramControls.syncOne(key, state.patch.params[key]);
    if (key.startsWith('vcf') || key.startsWith('vca')) envTouched = true;
  }
  pendingUiKeys.clear();
  if (envTouched) refreshEnvelopePreviews();
  refreshSysExPreview();

  const wasDirty = state.scratchDirty;
  state.scratchDirty = isPatchModified();
  if (wasDirty !== state.scratchDirty) {
    refreshToolbarAndOrigin();
    renderBankSidebar();
  }
  schedulePersistScratch();
}

function flashFollowKnobsLed() {
  if (!el.followKnobsLabel) return;
  el.followKnobsLabel.classList.add('playing');
  if (followLedTimer) clearTimeout(followLedTimer);
  followLedTimer = setTimeout(() => {
    followLedTimer = null;
    el.followKnobsLabel.classList.remove('playing');
  }, 180);
}

function applyIncomingKnobParam(key, newValue, ccNum, ccVal) {
  const clamped = clampParam(key, newValue);
  if (state.patch.params[key] === clamped) return;
  paramControls.deleteStash(key);
  state.patch.params[key] = clamped;
  pendingUiKeys.add(key);

  if (!uiRafId) {
    uiRafId = requestAnimationFrame(flushPendingKnobUi);
  }
  flashFollowKnobsLed();

  const p = PARAM_BY_KEY.get(key);
  if (p) {
    setActionStatus(`Knob: ${p.shortName} = ${formatParamValue(p, clamped)}`);
  }
  logMidi('rx', `Knob ${p ? p.shortName : key} (CC${ccNum}=${ccVal})`, null);
}

function handleIncomingCC(ccNum, ccVal) {
  if (!state.followKnobs || state.bankTransferActive || state.comparingOriginal) return;

  // 1. Continuous MSB CC (8..42) — Pro-800 knobs transmit 7-bit MSB only
  const pMsb = PARAM_BY_CC_MSB.get(ccNum);
  if (pMsb) {
    incomingMsbTime.set(ccNum, performance.now());
    if (pMsb.kind === 'pbRange') {
      applyIncomingKnobParam(pMsb.key, Math.round(ccVal / 4), ccNum, ccVal);
    } else {
      const scaled = decodeContinuousCCMsb(ccVal);
      const pair = encodeContinuousCCPair(scaled);
      const prev = hwCcState.get(pMsb.key);
      if (prev?.lsbTimer) clearTimeout(prev.lsbTimer);
      hwCcState.set(pMsb.key, { top4: pair.top4, msb: ccVal, lsb: pair.lsb, exactMax: pair.exactMax, lsbTimer: null });
      applyIncomingKnobParam(pMsb.key, scaled, ccNum, ccVal);
    }
    return;
  }

  // 2. Continuous LSB CC (80..117) — hardware applies (u16 & 0xF000) | (lsb << 5)
  const pLsb = PARAM_BY_CC_LSB.get(ccNum);
  if (pLsb) {
    // Guard against FW 1.4.6 bug #5: Sync Clock Subdivision transmits CC 80 (0x50)
    // without a preceding CC 8 (Osc A Freq MSB). Ignore standalone CC 80.
    if (ccNum === 80) {
      const lastMsb = incomingMsbTime.get(8) || 0;
      if (performance.now() - lastMsb > 350) return;
    }
    if (pLsb.kind === 'pbRange') return;
    const combined = applyContinuousCCLsb(state.patch.params[pLsb.key], ccVal);
    const pair = encodeContinuousCCPair(combined);
    const prev = hwCcState.get(pLsb.key);
    if (prev?.lsbTimer) clearTimeout(prev.lsbTimer);
    hwCcState.set(pLsb.key, { top4: pair.top4, msb: pair.msb, lsb: pair.lsb, exactMax: pair.exactMax, lsbTimer: null });
    applyIncomingKnobParam(pLsb.key, combined, ccNum, ccVal);
    return;
  }

  // 3. Stepped switch / select CC (48..79)
  const pStep = PARAM_BY_CC_STEP.get(ccNum);
  if (pStep) {
    const val = decodeSteppedCCValue(pStep, ccVal);
    applyIncomingKnobParam(pStep.key, val, ccNum, ccVal);
  }
}

// ==================== INCOMING MIDI HANDLER ====================
function handleMidiMessage(event) {
  const data = event.data;
  if (!data || data.length === 0) return;

  // 1. SysEx messages
  if (data[0] === 0xF0) {
    const ver = decodeVersionResponse(data);
    if (ver) {
      state.detectedFirmware = ver.text;
      el.fwLabel.textContent = `FW ${ver.text}`;
      logMidi('rx', `Pro-800 Firmware v${ver.text}`, data);
      const isTooOld =
        ver.major < 1 ||
        (ver.major === 1 && ver.minor < 4) ||
        (ver.major === 1 && ver.minor === 4 && ver.patch < 4);
      if (isTooOld) {
        midiHost.showBanner(
          `Detected Pro-800 firmware <strong>v${ver.text}</strong>. SysEx patch dumps work best on <strong>Firmware 1.4.4+</strong> (update via Behringer SynthTribe).`
        );
      }
      return;
    }

    const decoded = decodePatchSysEx(data);
    if (decoded) {
      if (state.bankFetchResolver) {
        const resolve = state.bankFetchResolver;
        state.bankFetchResolver = null;
        resolve(decoded);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
        state.pendingFetchSlot = null;
      }

      const code = formatSlotCode(decoded.slot);
      const isScratch = decoded.slot === SCRATCH_SLOT;
      const isSentinelEmpty = isEmptySentinelName(decoded.patch.name);

      if (isSentinelEmpty) {
        decoded.patch.name = '';
      } else {
        // Preserve existing sidebar name if hardware slot has a blank name
        const groupIdx = findGroupSlotIndex(decoded.slot);
        const existingName = groupIdx >= 0 ? state.workingBank.slots[groupIdx]?.name : '';
        if (!decoded.patch.name && existingName) {
          decoded.patch.name = existingName;
        }
      }
      const displayName = isSentinelEmpty
        ? '(Empty)'
        : decoded.patch.name || (isScratch ? 'Live Scratch' : `Patch ${code}`);

      logMidi('rx', `Received ${code} "${isSentinelEmpty ? EMPTY_SENTINEL_NAME : displayName}" (fmt 0x${decoded.formatVersion.toString(16).toUpperCase()})`, data);

      const origin = isScratch
        ? { kind: 'scratch', slot: null, label: `Fetched D99 · ${displayName}` }
        : { kind: 'ram', slot: decoded.slot, label: `${code} · ${displayName}` };

      loadIntoScratch(decoded.patch, origin, {
        sendToSynth: !isScratch,
        statusMsg: isScratch
          ? `Fetched live Scratch D99 ("${displayName}")`
          : isSentinelEmpty
            ? `Fetched ${code} (/empty) into Scratch & D99`
            : `Fetched ${code} ("${displayName}") into Scratch & D99`,
      });
      return;
    }

    const ack = decodeAckSysEx(data);
    if (ack) {
      logMidi('rx', 'Write ACK (OK)', data);
      return;
    }

    const emptyResp = decodeEmptySlotSysEx(data);
    if (emptyResp) {
      const slotNum = emptyResp.slot ?? state.pendingFetchSlot;
      const code = typeof slotNum === 'number' ? formatSlotCode(slotNum) : 'slot';
      logMidi('rx', `Empty/unwritten ${code} (${emptyResp.reason})`, data);

      if (state.bankFetchResolver) {
        const resolve = state.bankFetchResolver;
        state.bankFetchResolver = null;
        resolve(emptyResp);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
        state.pendingFetchSlot = null;
      }
      setActionStatus(`Pro-800 ${code} is empty/unwritten in flash`, 'warn');
      return;
    }

    logMidi('rx', `Unrecognized SysEx (${data.length}B)`, data);
    return;
  }

  // 2. Incoming MIDI CC for Follow Knobs
  const status = data[0] & 0xF0;
  const ch = (data[0] & 0x0F) + 1;
  if (status === 0xB0 && ch === state.channel && data.length >= 3) {
    handleIncomingCC(data[1] & 0x7F, data[2] & 0x7F);
  }
}

// ==================== BANK SIDEBAR UI ====================
function renderBankSidebar() {
  const bank = state.workingBank;
  if (!bank) return;

  const g = getGroupInfo(bank.groupId);
  el.bankEyebrow.textContent = `PATCH GROUP (${g.count} SLOTS)`;
  if (document.activeElement !== el.bankNameInput) {
    el.bankNameInput.value = bank.name || '';
  }
  el.ramGroupSelect.value = String(bank.groupId);
  el.bankSlotCount.textContent = `${countPopulatedSlots(bank)} / ${g.count}`;
  el.archiveCount.textContent = String(state.archives.length);
  el.btnPasteSlot.disabled = !state.copiedSlot;

  const activeGroupIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.slot) : -1;
  el.btnClearSlot.disabled = activeGroupIdx < 0;

  el.bankSlotList.innerHTML = '';

  for (let i = 0; i < g.count; i++) {
    const slot = bank.slots[i];
    const addr = slotToHardwareAddress(bank.groupId, i);
    const isOrigin = i === activeGroupIdx;

    const row = document.createElement('div');
    row.className = `bank-slot-row${isOrigin ? ' active' : ''}${slot.empty ? ' empty' : ''}`;
    row.role = 'option';
    row.setAttribute('aria-selected', String(isOrigin));
    row.draggable = true;
    row.dataset.slotIndex = String(i);
    row.title = `Pro-800 ${addr.code} — Click to load into Scratch, double-click to rename, drag to swap`;

    const numEl = document.createElement('span');
    numEl.className = 'slot-num';
    numEl.textContent = addr.code;

    const nameEl = document.createElement('span');
    nameEl.className = 'slot-name';
    nameEl.textContent = slot.empty ? '— Empty —' : slot.name || `Patch ${addr.code}`;

    const metaEl = document.createElement('span');
    metaEl.className = 'slot-meta';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'slot-rename-btn';
    renameBtn.title = 'Rename slot';
    renameBtn.textContent = '✎';
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startInlineSlotRename(i, nameEl);
    });

    const dot = document.createElement('span');
    dot.className = 'slot-dot';
    if (isOrigin && state.scratchDirty) {
      dot.classList.add('modified');
      dot.title = 'Scratch has unsaved edits relative to this slot';
    } else if (slot.synced) {
      dot.classList.add('synced');
      dot.title = 'In sync with Pro-800';
    } else if (!slot.empty) {
      dot.classList.add('modified');
      dot.title = 'Not yet stored to Pro-800';
    }

    metaEl.append(renameBtn, dot);
    row.append(numEl, nameEl, metaEl);

    row.addEventListener('click', () => {
      if (row.querySelector('input')) return;
      selectSidebarSlot(i);
    });

    row.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      startInlineSlotRename(i, nameEl);
    });

    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
    });
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const fromIdx = Number(e.dataTransfer.getData('text/plain'));
      if (Number.isInteger(fromIdx) && fromIdx !== i && fromIdx >= 0 && fromIdx < g.count) {
        swapSidebarSlots(fromIdx, i);
      }
    });

    el.bankSlotList.appendChild(row);
  }
}

async function selectSidebarSlot(idx) {
  const g = getGroupInfo(state.workingBank.groupId);
  if (idx < 0 || idx >= g.count) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, idx);
  if (!(await confirmDiscardOrStore(`load ${addr.code}`))) return;

  const slot = state.workingBank.slots[idx];
  const patch = clonePatch(slot.patch);
  if (!slot.empty && slot.name) patch.name = slot.name;
  const displayName = slot.empty ? '(Empty)' : slot.name || `Patch ${addr.code}`;

  loadIntoScratch(
    patch,
    { kind: 'ram', slot: addr.fullSlot, label: `${addr.code} · ${displayName}` },
    {
      sendToSynth: true,
      statusMsg: `Loaded ${addr.code} "${displayName}" into Scratch & D99`,
    }
  );
}

function startInlineSlotRename(idx, nameEl) {
  const slot = state.workingBank.slots[idx];
  const addr = slotToHardwareAddress(state.workingBank.groupId, idx);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'slot-name-input';
  input.maxLength = 40;
  input.value = slot.name || '';
  input.placeholder = `Patch ${addr.code}`;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let done = false;
  const commit = (save) => {
    if (done) return;
    done = true;
    if (save) {
      const val = input.value.trim().slice(0, 40);
      if (isEmptySentinelName(val)) {
        state.workingBank.slots[idx] = createEmptySlot(null);
      } else {
        slot.name = val;
        slot.patch.name = val;
        if (val) slot.empty = false;
        slot.synced = false;
      }
      saveWorkingBank(state.workingBank);
      groupFileIO.markDirty();

      if (isWritableOrigin() && state.origin.slot === addr.fullSlot) {
        const isNowEmpty = state.workingBank.slots[idx].empty;
        state.origin.label = isNowEmpty
          ? `${addr.code} · (Empty)`
          : `${addr.code} · ${val || `Patch ${addr.code}`}`;
        if (!state.scratchDirty) {
          state.patch.name = isNowEmpty ? '' : val;
          state.cleanPatch.name = isNowEmpty ? '' : val;
          persistScratch();
        }
        refreshToolbarAndOrigin();
      }
    }
    renderBankSidebar();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      commit(false);
    }
  });
  input.addEventListener('blur', () => commit(true));
}

function swapSidebarSlots(a, b) {
  const tmp = state.workingBank.slots[a];
  state.workingBank.slots[a] = state.workingBank.slots[b];
  state.workingBank.slots[b] = tmp;
  state.workingBank.slots[a].synced = false;
  state.workingBank.slots[b].synced = false;
  saveWorkingBank(state.workingBank);
  groupFileIO.markDirty();
  renderBankSidebar();
  const addrA = slotToHardwareAddress(state.workingBank.groupId, a).code;
  const addrB = slotToHardwareAddress(state.workingBank.groupId, b).code;
  setActionStatus(`Swapped ${addrA} ↔ ${addrB} (not yet stored to Pro-800)`);
}

// ==================== STORE / FETCH FULL BANK GROUP ====================
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function setBankProgress(visible, pct = 0, text = '') {
  el.bankProgress.classList.toggle('hidden', !visible);
  el.bankProgressBar.style.width = `${pct}%`;
  el.bankProgressText.textContent = text;
}

async function storeWholeGroupToPro800() {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;

  const g = getGroupInfo(state.workingBank.groupId);
  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnSendBank.textContent = 'Cancel';
  el.btnFetchBank.disabled = true;

  let sent = 0;
  try {
    for (let i = 0; i < g.count; i++) {
      if (state.bankTransferCancel) break;
      const addr = slotToHardwareAddress(g.id, i);
      const slot = state.workingBank.slots[i];
      const patchToSend = clonePatch(slot.patch);
      patchToSend.name = slot.empty ? EMPTY_SENTINEL_NAME : (slot.name || patchToSend.name);
      setBankProgress(true, ((i + 1) / g.count) * 100, `Storing ${addr.code} (${i + 1}/${g.count})…`);

      const sysex = encodePatchSysEx(patchToSend, addr.fullSlot);
      if (!sendRawMidi(sysex, `Group Store -> ${addr.code}${slot.empty ? ' (/empty)' : ''}`)) break;
      slot.synced = true;
      sent++;
      await sleep(75);
    }
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    setActionStatus(
      state.bankTransferCancel
        ? `Group store cancelled after ${sent}/${g.count} patches`
        : `Stored ${sent} patches to Pro-800 ${g.label}`,
      state.bankTransferCancel ? '' : 'ok'
    );
  } finally {
    state.bankTransferActive = false;
    state.bankTransferCancel = false;
    el.btnSendBank.textContent = 'Store Group';
    el.btnFetchBank.disabled = false;
    setBankProgress(false);
  }
}

function waitForBankPatch(timeoutMs = 1500) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (state.bankFetchResolver === onRecv) state.bankFetchResolver = null;
      resolve(null);
    }, timeoutMs);
    function onRecv(decoded) {
      clearTimeout(timer);
      resolve(decoded);
    }
    state.bankFetchResolver = onRecv;
  });
}

async function fetchWholeGroupFromPro800() {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port connected to Pro-800 MIDI OUT to Fetch Group', 'error');
    return;
  }

  const g = getGroupInfo(state.workingBank.groupId);
  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnFetchBank.textContent = 'Cancel';
  el.btnSendBank.disabled = true;

  let fetched = 0;
  let emptyCount = 0;
  try {
    for (let i = 0; i < g.count; i++) {
      if (state.bankTransferCancel) break;
      const addr = slotToHardwareAddress(g.id, i);
      setBankProgress(true, ((i + 1) / g.count) * 100, `Fetching ${addr.code} (${i + 1}/${g.count})…`);

      const waitPromise = waitForBankPatch(1500);
      sendRawMidi(encodeRequestPatch(addr.fullSlot), `Group Fetch Req ${addr.code}`);
      const reply = await waitPromise;
      if (reply?.empty || isEmptySentinelName(reply?.patch?.name)) {
        const blank = createEmptySlot(null);
        blank.synced = true;
        state.workingBank.slots[i] = blank;
        emptyCount++;
      } else if (reply) {
        const existingName = state.workingBank.slots[i]?.name || '';
        const resolvedName = reply.patch.name || existingName || `Patch ${addr.code}`;
        reply.patch.name = resolvedName;
        state.workingBank.slots[i] = {
          name: resolvedName,
          notes: '',
          patch: reply.patch,
          empty: false,
          synced: true,
        };
        fetched++;
      }
      await sleep(30);
    }

    if (fetched > 0 || emptyCount > 0) {
      saveWorkingBank(state.workingBank);
      groupFileIO.markClean();
      renderBankSidebar();
      if (fetched === 0) {
        setActionStatus(`All ${emptyCount} slots in ${g.label} are empty on Pro-800`, 'ok');
      } else if (emptyCount > 0) {
        setActionStatus(`Fetched ${fetched} patches (${emptyCount} empty) from Pro-800 ${g.label}`, 'ok');
      } else {
        setActionStatus(`Fetched ${fetched}/${g.count} patches from Pro-800 ${g.label}`, 'ok');
      }
    } else {
      setActionStatus('No reply from Pro-800 — verify MIDI In/Out and FW 1.4.4+', 'error');
    }
  } finally {
    state.bankFetchResolver = null;
    state.bankTransferActive = false;
    state.bankTransferCancel = false;
    el.btnFetchBank.textContent = 'Fetch Group';
    el.btnSendBank.disabled = false;
    setBankProgress(false);
  }
}

// ==================== BANK FILE OPEN / SAVE / EXPORT ====================
const groupFileIO = createGroupFileIO({
  elements: el,
  state,
  fileSuffix: '.pro800bank.json',
  syxInvalidMessage: 'No valid Pro-800 SysEx patches found in file',
  getWorkingBank: () => state.workingBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches: (patches, name) => bankFromSysExPatches(patches, name, state.workingBank.groupId),
  encodeBankSysEx,
  getSyxExportInfo: (bank, sysex) => {
    const g = getGroupInfo(bank.groupId);
    const filename = `${sanitizeFilename(bank.name)}.syx`;
    return {
      filename,
      statusMessage: `Exported ${g.count}-patch group (${sysex.length} bytes) as ${filename}`,
    };
  },
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  guardUnsavedChanges: confirmDiscardOrStore,
  onBankLoaded: (loadedBank) => {
    state.workingBank = loadedBank;
    saveWorkingBank(state.workingBank);
    populateBrowserDestOptions();
    const addr0 = slotToHardwareAddress(state.workingBank.groupId, 0);
    const slot0 = state.workingBank.slots[0];
    loadIntoScratch(
      slot0.patch,
      { kind: 'ram', slot: addr0.fullSlot, label: `${addr0.code} · ${slot0.name || `Patch ${addr0.code}`}` },
      { sendToSynth: true, statusMsg: `Opened group "${state.workingBank.name}"` }
    );
  },
  setActionStatus,
});

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
const archiveBrowser = createArchiveBrowser({
  elements: el,
  defaultGroupLabel: 'Pro-800 Group',
  backupFileSuffix: '.pro800bank.json',
  syxInvalidMessage: 'No valid Pro-800 SysEx patches in selected file',
  auditionTooltip: 'Send directly to Pro-800 live slot D99 without modifying your working bank',
  getWorkingBank: () => state.workingBank,
  getArchives: () => state.archives,
  setArchives: (next) => { state.archives = next; },
  countPopulatedSlots,
  getSlotCount: (bank) => getGroupInfo(bank.groupId).count,
  getSlotEntries: (bank) => {
    const g = getGroupInfo(bank.groupId);
    const out = [];
    for (let i = 0; i < g.count; i++) {
      const slot = bank.slots[i];
      const addr = slotToHardwareAddress(bank.groupId, i);
      out.push({
        key: i,
        numText: addr.code,
        nameText: slot.empty ? '— Empty —' : slot.name || `Patch ${addr.code}`,
        empty: Boolean(slot.empty),
        slot,
      });
    }
    return out;
  },
  onBeforeOpenBrowser: populateBrowserDestOptions,
  getDefaultDestValue: () => {
    const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.slot) : 0;
    return activeIdx >= 0 ? activeIdx : 0;
  },
  getDestLabel: (val) => slotToHardwareAddress(state.workingBank.groupId, Number(val) || 0).code,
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
  guardUnsavedScratch: confirmDiscardOrStore,
  onStartFreshGroup: (nextName, archiveName) => {
    state.workingBank = createEmptyBank(nextName, state.workingBank.groupId);
    saveWorkingBank(state.workingBank);
    populateBrowserDestOptions();
    groupFileIO.unlink(false);
    const addr0 = slotToHardwareAddress(state.workingBank.groupId, 0);
    const s0 = state.workingBank.slots[0];
    loadIntoScratch(
      s0.patch,
      { kind: 'ram', slot: addr0.fullSlot, label: `${addr0.code} · ${s0.name}` },
      { sendToSynth: true, statusMsg: `Archived "${archiveName}" and started fresh "${nextName}"` }
    );
  },
  onLoadWholeGroup: (cloned) => {
    state.workingBank = cloned;
    saveWorkingBank(state.workingBank);
    populateBrowserDestOptions();
    groupFileIO.unlink(true);
    const addr0 = slotToHardwareAddress(state.workingBank.groupId, 0);
    const s0 = state.workingBank.slots[0];
    loadIntoScratch(
      s0.patch,
      { kind: 'ram', slot: addr0.fullSlot, label: `${addr0.code} · ${s0.name || `Patch ${addr0.code}`}` },
      { sendToSynth: true, statusMsg: `Loaded group "${state.workingBank.name}"` }
    );
  },
  onAuditionSlot: ({ numText, slot }) => {
    if (!ensureMidiOut()) return;
    sendPatchToD99(slot.patch, { label: `(Audition "${slot.name || numText}")` });
    setActionStatus(`Auditioning "${slot.name || numText}" on D99`, 'ok');
  },
  onPullSlot: ({ numText, slot }, destVal) => {
    const destIdx = Number(destVal) || 0;
    const destAddr = slotToHardwareAddress(state.workingBank.groupId, destIdx);
    const cloned = clonePatch(slot.patch);
    const label = slot.name || `Patch ${numText}`;
    cloned.name = label;
    state.workingBank.slots[destIdx] = {
      name: label,
      notes: slot.notes || '',
      patch: cloned,
      empty: false,
      synced: false,
    };
    saveWorkingBank(state.workingBank);
    groupFileIO.markDirty();
    renderBankSidebar();
    setActionStatus(`Pulled "${label}" into group slot ${destAddr.code}`, 'ok');
    const curG = getGroupInfo(state.workingBank.groupId);
    return destIdx + 1 < curG.count ? String(destIdx + 1) : null;
  },
  onArchiveListChanged: renderBankSidebar,
  setActionStatus,
});

// ==================== SINGLE PATCH IMPORT / EXPORT / RANDOMIZE ====================
function exportCurrentPatchSysEx() {
  const sysex = encodePatchSysEx(state.patch, SCRATCH_SLOT);
  const tag = sanitizeFilename(state.patch.name || 'pro800-patch');
  triggerDownload(`${tag}.syx`, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${tag}.syx (${sysex.length} bytes)`, 'ok');
}

async function importPatchSyxFile(file) {
  if (!(await confirmDiscardOrStore('import a .syx patch'))) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  const patches = decodeMultiSysEx(buf);
  if (patches.length === 0) {
    setActionStatus('Not a valid Behringer Pro-800 SysEx patch file', 'error');
    return;
  }
  const first = patches[0];
  const label = first.patch.name || file.name.replace(/\.(syx|bin)$/i, '');
  first.patch.name = label;
  loadIntoScratch(
    first.patch,
    { kind: 'syx', slot: null, label: `File · ${file.name}` },
    {
      sendToSynth: true,
      statusMsg:
        patches.length > 1
          ? `Imported first of ${patches.length} patches ("${label}") into Scratch (use Bank Open… to load all)`
          : `Imported "${label}" into Scratch & D99`,
    }
  );
}

async function randomizePatch() {
  if (!(await confirmDiscardOrStore('randomize the scratch patch'))) return;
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
  loadIntoScratch(
    p,
    { kind: 'init', slot: null, label: `Randomized · ${p.name}` },
    { sendToSynth: true, statusMsg: `Generated random patch "${p.name}" into Scratch & D99` }
  );
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  midiHost.bind();

  el.midiChannel.addEventListener('change', () => {
    kbdController.releaseAll(false);
    state.channel = Number(el.midiChannel.value) || 1;
    savePrefs();
    setActionStatus(`MIDI Channel set to ${state.channel}`);
  });

  el.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));
    savePrefs();
  });

  el.patchNameInput.addEventListener('input', () => {
    state.patch.name = el.patchNameInput.value.slice(0, 40);
    refreshSysExPreview();
    refreshDirtyState();
  });

  el.btnFetchFrom.addEventListener('click', openFetchDialog);

  el.btnResend.addEventListener('click', () => {
    if (sendScratchToD99()) {
      setActionStatus('Resent scratch buffer to Pro-800 live slot D99', 'ok');
    }
  });

  el.btnStoreOrigin.addEventListener('click', () => {
    if (!isWritableOrigin()) return;
    storeScratchToSlot(state.origin.slot, state.patch.name);
  });

  el.btnStoreTo.addEventListener('click', () => {
    openStoreToDialog();
  });

  el.btnCompareScratch.addEventListener('click', toggleCompareOriginal);

  el.btnRevertScratch.addEventListener('click', () => {
    if (!state.scratchDirty) return;
    const wasComparing = state.comparingOriginal;
    state.comparingOriginal = false;
    paramControls.clearStash();
    state.patch = clonePatch(state.cleanPatch);
    state.scratchDirty = false;
    refreshAllControls();
    renderBankSidebar();
    persistScratch();
    if (!wasComparing && state.midiOut) sendScratchToD99({ silentOffline: true });
    setActionStatus(`Reverted scratch to ${state.origin.label}`, 'ok');
  });

  el.chkFollowKnobs.addEventListener('change', () => {
    state.followKnobs = el.chkFollowKnobs.checked;
    savePrefs();
    setActionStatus(
      state.followKnobs
        ? 'Follow Knobs ON (Pro-800 MIDI CC Tx updates web sliders)'
        : 'Follow Knobs OFF'
    );
  });

  el.btnOneOscMode.addEventListener('click', applyOneOscMode);

  el.btnInitSaw.addEventListener('click', async () => {
    if (!(await confirmDiscardOrStore('load Init 1-Osc Saw'))) return;
    loadIntoScratch(
      createInitPatch('saw'),
      { kind: 'init', slot: null, label: 'Init 1-Osc Saw' },
      { sendToSynth: true, statusMsg: 'Loaded Init 1-Osc Saw into Scratch & D99' }
    );
  });

  el.btnInitBrass.addEventListener('click', async () => {
    if (!(await confirmDiscardOrStore('load Init Brass'))) return;
    loadIntoScratch(
      createInitPatch('brass'),
      { kind: 'init', slot: null, label: 'Init P600 Brass' },
      { sendToSynth: true, statusMsg: 'Loaded Init P600 Brass into Scratch & D99' }
    );
  });

  el.btnInitPad.addEventListener('click', async () => {
    if (!(await confirmDiscardOrStore('load Init Warm Pad'))) return;
    loadIntoScratch(
      createInitPatch('pad'),
      { kind: 'init', slot: null, label: 'Init Warm Pad' },
      { sendToSynth: true, statusMsg: 'Loaded Init Warm Pad into Scratch & D99' }
    );
  });

  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportCurrentPatchSysEx);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', () => {
    const f = el.fileImportSyx.files?.[0];
    el.fileImportSyx.value = '';
    if (f) importPatchSyxFile(f);
  });

  // Deep Dive Tabs
  document.querySelectorAll('.deep-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      document.querySelectorAll('.deep-tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.deep-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `tab-${target}`);
      });
    });
  });

  // Sidebar Bank Controls
  el.bankNameInput.addEventListener('input', () => {
    state.workingBank.name = el.bankNameInput.value;
    saveWorkingBank(state.workingBank);
    groupFileIO.markDirty();
  });

  el.ramGroupSelect.addEventListener('change', async () => {
    const prevId = state.workingBank.groupId;
    const nextGroup = getGroupInfo(el.ramGroupSelect.value);
    if (nextGroup.id === prevId) return;
    if (state.bankTransferActive) {
      el.ramGroupSelect.value = String(prevId);
      return;
    }

    if (!(await confirmDiscardOrStore(`switch to ${nextGroup.label}`))) {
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
        await storeWholeGroupToPro800();
      } else if (choice === 'store-as') {
        const saved = await groupFileIO.save(false);
        if (!saved) {
          el.ramGroupSelect.value = String(prevId);
          return;
        }
      }
    }

    // Clear previous group's phantom names immediately and switch to new range
    const fresh = createEmptyBank(nextGroup.label, nextGroup.id);
    for (let i = 0; i < fresh.slots.length; i++) {
      fresh.slots[i] = createEmptySlot(null);
    }
    state.workingBank = fresh;
    saveWorkingBank(state.workingBank);
    populateBrowserDestOptions();
    groupFileIO.unlink(false);
    renderBankSidebar();

    if (state.midiIn && state.midiOut) {
      await fetchWholeGroupFromPro800();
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
    storeWholeGroupToPro800();
  });
  el.btnFetchBank.addEventListener('click', fetchWholeGroupFromPro800);

  el.btnStoreGroupCancel.addEventListener('click', () => el.storeGroupDialog.close());
  el.storeGroupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const targetGroup = getGroupInfo(el.storeGroupRangeSelect.value);
    el.storeGroupDialog.close();
    state.workingBank.groupId = targetGroup.id;
    saveWorkingBank(state.workingBank);
    populateBrowserDestOptions();
    renderBankSidebar();
    storeWholeGroupToPro800();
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
    state.copiedSlot = {
      name: state.patch.name || 'Copied Patch',
      patch: clonePatch(state.patch),
    };
    el.btnPasteSlot.disabled = false;
    setActionStatus(`Copied "${state.copiedSlot.name}"`);
  });

  el.btnPasteSlot.addEventListener('click', async () => {
    if (!state.copiedSlot) return;
    if (!(await confirmDiscardOrStore('paste copied patch'))) return;
    loadIntoScratch(
      state.copiedSlot.patch,
      { kind: 'paste', slot: null, label: `Pasted · ${state.copiedSlot.name}` },
      { sendToSynth: true, statusMsg: `Pasted "${state.copiedSlot.name}" into Scratch & D99` }
    );
  });

  el.btnClearSlot.addEventListener('click', () => {
    const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.slot) : -1;
    if (activeIdx < 0) return;
    const addr = slotToHardwareAddress(state.workingBank.groupId, activeIdx);
    state.workingBank.slots[activeIdx] = createEmptySlot(null);
    saveWorkingBank(state.workingBank);
    groupFileIO.markDirty();
    renderBankSidebar();
    setActionStatus(`Cleared slot ${addr.code} (Store Group will mark it /empty on Pro-800)`);
  });

  groupFileIO.bind();
  archiveBrowser.bind();

  // Store To… Dialog
  el.storeBankSelect.addEventListener('change', () => {
    populateStorePatchOptions(Number(el.storeBankSelect.value), Number(el.storePatchSelect.value));
  });
  el.btnStoreCancel.addEventListener('click', () => closeStoreToDialog(false));
  el.storeDialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeStoreToDialog(false);
  });
  el.storeForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const bank = Number(el.storeBankSelect.value) || 0;
    const patchNum = Number(el.storePatchSelect.value) || 0;
    const targetSlot = Math.min(MAX_USER_SLOT, bankPatchToSlot(bank, patchNum));
    storeScratchToSlot(targetSlot, el.storeNameInput.value);
    closeStoreToDialog(true);
  });

  // Fetch… Dialog
  el.fetchBankSelect.addEventListener('change', () => {
    populateFetchPatchOptions(Number(el.fetchBankSelect.value), Number(el.fetchPatchSelect.value));
  });
  el.btnFetchClose.addEventListener('click', () => el.fetchDialog.close());
  el.btnFetchSelectOnly.addEventListener('click', () => {
    const slot = bankPatchToSlot(Number(el.fetchBankSelect.value), Number(el.fetchPatchSelect.value));
    if (selectProgramOnSynth(slot)) {
      setActionStatus(`Selected ${formatSlotCode(slot)} on Pro-800`, 'ok');
    } else {
      ensureMidiOut();
    }
  });
  el.btnFetchConfirm.addEventListener('click', async () => {
    const slot = bankPatchToSlot(Number(el.fetchBankSelect.value), Number(el.fetchPatchSelect.value));
    el.fetchDialog.close();
    if (!(await confirmDiscardOrStore(`fetch ${formatSlotCode(slot)}`))) return;
    requestSingleFetch(slot);
  });

  // SysEx Inspector
  el.btnCopySysex.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.sysexHexPreview.textContent);
      setActionStatus('Copied 210-byte Pro-800 SysEx hex to clipboard', 'ok');
    } catch {
      setActionStatus('Clipboard copy unavailable', 'error');
    }
  });

  el.btnClearLog.addEventListener('click', () => {
    el.midiLog.innerHTML = '';
  });
}

// ==================== BOOTSTRAP ====================
async function boot() {
  if (!window.name) window.name = 'webmidi-editor-pro800';
  populateStaticSelects();
  paramControls.build();

  promptUnsaved = createUnsavedDialog(el.unsavedDialog);

  const prefs = loadPrefs();
  if (typeof prefs.channel === 'number' && prefs.channel >= 1 && prefs.channel <= 16) {
    state.channel = prefs.channel;
  }
  if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
  if (typeof prefs.kbdBaseNote === 'number') state.kbdBaseNote = prefs.kbdBaseNote;
  if (typeof prefs.followKnobs === 'boolean') state.followKnobs = prefs.followKnobs;
  if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;

  el.midiChannel.value = String(state.channel);
  el.chkKbdPlay.checked = state.kbdPlay;
  el.chkFollowKnobs.checked = state.followKnobs;
  el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
  el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));

  kbdController = createKeyboardController({
    getEnabled: () => state.kbdPlay,
    setEnabled: (v) => {
      state.kbdPlay = v;
      savePrefs();
    },
    getBaseNote: () => state.kbdBaseNote,
    setBaseNote: (n) => {
      state.kbdBaseNote = n;
      savePrefs();
    },
    getChannel: () => state.channel,
    hasMidiOut: () => Boolean(state.midiOut),
    ensureMidiOut,
    sendRawMidi,
    setStatus: setActionStatus,
    isBlockingModalOpen: () =>
      Boolean(
        el.stashDialog.open ||
          el.storeDialog.open ||
          el.storeGroupDialog.open ||
          el.fetchDialog.open ||
          el.unsavedDialog.open
      ),
    isEscapeBlocked: () => Boolean(el.bankBrowserDialog.open),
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
  kbdController.updateDisplay();

  // Load working bank, archives, and persisted Scratch buffer
  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();
  populateBrowserDestOptions();

  const savedScratch = loadScratchState();
  if (savedScratch) {
    state.patch = savedScratch.patch;
    state.cleanPatch = savedScratch.cleanPatch;
    state.origin = savedScratch.origin;
    state.scratchDirty = savedScratch.dirty;
  } else {
    const addr0 = slotToHardwareAddress(state.workingBank.groupId, 0);
    const s0 = state.workingBank.slots[0];
    state.patch = clonePatch(s0.patch);
    state.cleanPatch = clonePatch(s0.patch);
    state.origin = {
      kind: 'ram',
      slot: addr0.fullSlot,
      label: `${addr0.code} · ${s0.name || `Patch ${addr0.code}`}`,
    };
    state.scratchDirty = false;
  }

  await groupFileIO.restoreHandle();
  refreshAllControls();
  renderBankSidebar();
  bindEvents();
  midiHost.init();
}

boot();
