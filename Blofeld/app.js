import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  DRIVE_CURVES,
  ENVELOPE_TYPES,
  GLIDE_MODES,
  MOD_SOURCES,
  MODIFIER_B_SOURCES,
  MOD_DESTINATIONS,
  MODIFIER_OPERATORS,
  ARP_STEP_TYPES,
  MOD_MATRIX_SLOTS,
  MODIFIER_COUNT,
  ARP_STEP_COUNT,
  PARAMETERS,
  FX_SUB_PARAMS,
  PARAM_BY_KEY,
  PARAMS_BY_BYTE,
  formatSlotCode,
  formatWavetable,
  formatLfoSpeed,
  formatSigned64,
  formatArpAccent,
  formatArpStepLength,
  formatArpStepTiming,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  writeNameToBytes,
  getParamValue,
  setParamValue,
  getModSlot,
  setModSlotField,
  getModifier,
  setModifierField,
  getArpStep,
  setArpStepField,
  encodeByteSysEx,
  encodeParamSysEx,
  decodeParamSysEx,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeBankAndProgramChange,
  toHex,
} from './blofeld-midi.js';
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
const STORAGE_KEY = 'waldorf-blofeld-editor-prefs-v1';
const EDIT_MIN_INTERVAL_MS = 22;
const STORE_GROUP_DELAY_MS = 260;
const FETCH_GROUP_DELAY_MS = 180;

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 1,
  kbdPlay: true,
  kbdBaseNote: 48, // C3
  followKnobs: true,
  sidebarOpen: true,
  alsoStoreToSynth: true,

  // Disconnected Scratch Buffer Model
  patch: createInitPatch('saw'),
  cleanPatch: createInitPatch('saw'),
  origin: { kind: 'ram', bank: 0, patchNum: 0, label: 'A001 · Init Saw' },
  scratchDirty: false,
  comparingOriginal: false,

  // 16-Slot Working Patch Group
  workingBank: null,
  archives: [],
  copiedSlot: null,

  // Disk file link
  activeFileHandle: null,
  lastDirHandle: null,
  activeFileName: '',
  fileDirty: false,

  // Transfer & timers
  pendingFetchTimer: null,
  pendingFetchBank: 0,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,
};

const editThrottle = new Map();
let persistTimer = null;
let followKnobTimer = null;
let storeToResolver = null;
let kbdController = null;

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
  btnTestNote: document.getElementById('btn-test-note'),
  chkKbdPlay: document.getElementById('chk-kbd-play'),
  kbdToggleLabel: document.querySelector('.kbd-toggle[for="chk-kbd-play"]'),
  kbdOctLabel: document.getElementById('kbd-oct-label'),
  btnOctDown: document.getElementById('btn-oct-down'),
  btnOctUp: document.getElementById('btn-oct-up'),
  chkFollowKnobs: document.getElementById('chk-follow-knobs'),
  followKnobsLabel: document.getElementById('follow-knobs-label'),

  btnInitSaw: document.getElementById('btn-init-saw'),
  btnInitWt: document.getElementById('btn-init-wt'),
  btnInitPad: document.getElementById('btn-init-pad'),
  btnRandomize: document.getElementById('btn-randomize'),
  btnImportSyx: document.getElementById('btn-import-syx'),
  btnExportSyx: document.getElementById('btn-export-syx'),
  fileImportSyx: document.getElementById('file-import-syx'),
  actionStatus: document.getElementById('action-status'),

  synthGrid: document.getElementById('synth-grid'),
  btnOneOscMode: document.getElementById('btn-one-osc-mode'),
  svgEnv1: document.getElementById('svg-env1'),
  svgEnv2: document.getElementById('svg-env2'),
  svgEnv3: document.getElementById('svg-env3'),
  svgEnv4: document.getElementById('svg-env4'),
  fx1BypassNote: document.getElementById('fx1-bypass-note'),
  fx2BypassNote: document.getElementById('fx2-bypass-note'),

  // Hero status pills & Deep Dive
  pillsOsc1: document.getElementById('pills-osc1'),
  pillsOsc2: document.getElementById('pills-osc2'),
  pillsEnv2: document.getElementById('pills-env2'),
  pillsLfo1: document.getElementById('pills-lfo1'),
  pillsFilter1: document.getElementById('pills-filter1'),
  pillsEnv1: document.getElementById('pills-env1'),
  deepDrawer: document.getElementById('deep-drawer'),
  deepSummaryBadge: document.getElementById('deep-summary-badge'),
  tabBtnMod: document.getElementById('tab-btn-mod'),
  tabBtnArp: document.getElementById('tab-btn-arp'),
  modMatrixRows: document.getElementById('mod-matrix-rows'),
  modifierGrid: document.getElementById('modifier-grid'),
  arpStepRows: document.getElementById('arp-step-rows'),

  // Sidebar
  bankSidebar: document.getElementById('bank-sidebar'),
  bankEyebrow: document.getElementById('bank-eyebrow'),
  bankSlotCount: document.getElementById('bank-slot-count'),
  bankNameInput: document.getElementById('bank-name-input'),
  ramGroupSelect: document.getElementById('ram-group-select'),
  bankDocDot: document.getElementById('bank-doc-dot'),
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

  // Store / Fetch / Unsaved Dialogs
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
  btnFetchClose: document.getElementById('btn-fetch-close'),
  fetchBankSelect: document.getElementById('fetch-bank-select'),
  fetchPatchSelect: document.getElementById('fetch-patch-select'),
  btnFetchSelectOnly: document.getElementById('btn-fetch-select-only'),
  btnFetchEditBuf: document.getElementById('btn-fetch-editbuf'),
  btnFetchConfirm: document.getElementById('btn-fetch-confirm'),

  unsavedDialog: document.getElementById('unsaved-dialog'),

  // Archive Browser & Stash Modals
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

  stashDialog: document.getElementById('stash-dialog'),
  stashForm: document.getElementById('stash-form'),
  stashArchiveName: document.getElementById('stash-archive-name'),
  stashNextName: document.getElementById('stash-next-name'),
  chkStashDownload: document.getElementById('chk-stash-download'),
  btnStashCancel: document.getElementById('btn-stash-cancel'),

  // Monitor
  sysexByteCount: document.getElementById('sysex-byte-count'),
  sysexChecksum: document.getElementById('sysex-checksum'),
  sysexHexPreview: document.getElementById('sysex-hex-preview'),
  btnCopySysex: document.getElementById('btn-copy-sysex'),
  midiLog: document.getElementById('midi-log'),
  btnClearLog: document.getElementById('btn-clear-log'),
};

// ==================== PREFERENCES & PERSISTENCE ====================
function savePrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        midiInName: el.midiIn.value,
        midiOutName: el.midiOut.value,
        channel: state.channel,
        kbdPlay: state.kbdPlay,
        kbdBaseNote: state.kbdBaseNote,
        followKnobs: state.followKnobs,
        sidebarOpen: state.sidebarOpen,
        alsoStoreToSynth: state.alsoStoreToSynth,
      })
    );
  } catch {
    // Ignore storage errors
  }
}

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function persistScratchNow() {
  saveScratchState({
    patch: state.patch,
    cleanPatch: state.cleanPatch,
    origin: state.origin,
    dirty: state.scratchDirty,
  });
}

function persistScratchDebounced() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistScratchNow();
  }, 250);
}

function setActionStatus(text, tone = '') {
  el.actionStatus.textContent = text;
  el.actionStatus.className = `toast-slot ${tone}`.trim();
}

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 18 });

const midiHost = createWebMidiHost({
  synthName: 'Waldorf Blofeld',
  readyLogMessage: 'Web MIDI SysEx access granted (Waldorf Blofeld SNDD/SNDP ready)',
  portNameMatch: /blofeld/i,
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
  onConnectionChange: ({ midiAccess, midiIn, midiOut, userInitiated }) => {
    state.midiAccess = midiAccess;
    state.midiIn = midiIn;
    state.midiOut = midiOut;
    if (userInitiated) savePrefs();
  },
  logMidi,
  setActionStatus,
});

function isWritableOrigin() {
  return (
    state.origin?.kind === 'ram' &&
    typeof state.origin.bank === 'number' &&
    state.origin.bank >= 0 &&
    state.origin.bank < NUM_BANKS &&
    typeof state.origin.patchNum === 'number' &&
    state.origin.patchNum >= 0 &&
    state.origin.patchNum < PATCHES_PER_BANK
  );
}

function findGroupSlotIndex(bank, patchNum) {
  if (!state.workingBank) return -1;
  const g = getGroupInfo(state.workingBank.groupId);
  if (bank !== g.bank) return -1;
  const idx = patchNum - g.start;
  return idx >= 0 && idx < GROUP_SIZE ? idx : -1;
}

function isPatchModified() {
  if ((state.patch.name || '') !== (state.cleanPatch.name || '')) return true;
  for (let i = 0; i < state.patch.bytes.length; i++) {
    if (state.patch.bytes[i] !== state.cleanPatch.bytes[i]) return true;
  }
  return false;
}

function displayedPatch() {
  return state.comparingOriginal ? state.cleanPatch : state.patch;
}

// ==================== STATIC SELECTS & CONTROL BUILDERS ====================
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

  for (let b = 0; b < NUM_BANKS; b++) {
    const label = `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, 127)})`;
    const opt1 = document.createElement('option');
    opt1.value = String(b);
    opt1.textContent = label;
    el.storeBankSelect.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = String(b);
    opt2.textContent = label;
    el.fetchBankSelect.appendChild(opt2);
  }

  for (let p = 0; p < PATCHES_PER_BANK; p++) {
    const label = String(p + 1).padStart(3, '0');
    const opt1 = document.createElement('option');
    opt1.value = String(p);
    opt1.textContent = label;
    el.storePatchSelect.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = String(p);
    opt2.textContent = label;
    el.fetchPatchSelect.appendChild(opt2);
  }
}

function populateBrowserDestOptions() {
  const g = getGroupInfo(state.workingBank?.groupId ?? 0);
  const prev = el.browserDestSlot.value;
  el.browserDestSlot.innerHTML = '';
  for (let i = 0; i < GROUP_SIZE; i++) {
    const addr = slotToHardwareAddress(g.id, i);
    const s = state.workingBank.slots[i];
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = s?.name ? `${addr.code} (${s.name})` : addr.code;
    el.browserDestSlot.appendChild(opt);
  }
  if (Number(prev) >= 0 && Number(prev) < GROUP_SIZE) {
    el.browserDestSlot.value = prev;
  }
}

const COMPANION_DISPLAY = {
  lfo1clocked: 'lfo1speed',
  lfo2clocked: 'lfo2speed',
  lfo3clocked: 'lfo3speed',
  osc1samplebank: 'osc1shape',
  osc2samplebank: 'osc2shape',
  filter1drivecurve: 'filter1drive',
  filter2drivecurve: 'filter2drive',
};

function formatParamValue(p, val) {
  const active = displayedPatch();
  if (p.key === 'lfo1speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo1clocked')));
  if (p.key === 'lfo2speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo2clocked')));
  if (p.key === 'lfo3speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo3clocked')));
  if (p.key === 'osc1shape') return formatWavetable(val, getParamValue(active, PARAM_BY_KEY.get('osc1samplebank')));
  if (p.key === 'osc2shape') return formatWavetable(val, getParamValue(active, PARAM_BY_KEY.get('osc2samplebank')));
  if (p.key === 'filter1drive') {
    const curve = DRIVE_CURVES[getParamValue(active, PARAM_BY_KEY.get('filter1drivecurve'))] || '';
    return val > 0 && curve ? `${val} · ${curve}` : String(val);
  }
  if (p.key === 'filter2drive') {
    const curve = DRIVE_CURVES[getParamValue(active, PARAM_BY_KEY.get('filter2drivecurve'))] || '';
    return val > 0 && curve ? `${val} · ${curve}` : String(val);
  }
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

const defaultSawPatch = createInitPatch('saw');
const paramControls = createParamControls({
  parameters: PARAMETERS,
  getId: (p) => p.key,
  getDomId: (_p, key) => `param-${key}`,
  getContainer: (p) => document.getElementById(p.container),
  getBadgeText: (p) => `#${p.byte}`,
  getTooltip: (p, { isSlider }) =>
    `Byte #${p.byte}: ${p.name}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' · Double-click to reset' : ''}`,
  formatValue: formatParamValue,
  getDefaultValue: (p) => getParamValue(defaultSawPatch, p),
  getValue: (key) => getParamValue(state.patch, PARAM_BY_KEY.get(key)),
  getCleanValue: (key) => getParamValue(state.cleanPatch, PARAM_BY_KEY.get(key)),
  isComparing: () => state.comparingOriginal,
  onChange: (key, val, { immediate, keepStash, fromBadge }) =>
    onUserParamChange(key, val, immediate, { keepStash, fromBadge }),
  setActionStatus,
});

// ==================== VISUAL SYNC & COMPARE ====================
function refreshEnvelopePreviews() {
  const active = displayedPatch();
  renderEnvelopeSvg(
    el.svgEnv1,
    getParamValue(active, PARAM_BY_KEY.get('envelope1attack')),
    getParamValue(active, PARAM_BY_KEY.get('envelope1decay')),
    getParamValue(active, PARAM_BY_KEY.get('envelope1sustain')),
    getParamValue(active, PARAM_BY_KEY.get('envelope1release')),
    127,
    '#38bdf8'
  );
  renderEnvelopeSvg(
    el.svgEnv2,
    getParamValue(active, PARAM_BY_KEY.get('envelope2attack')),
    getParamValue(active, PARAM_BY_KEY.get('envelope2decay')),
    getParamValue(active, PARAM_BY_KEY.get('envelope2sustain')),
    getParamValue(active, PARAM_BY_KEY.get('envelope2release')),
    127,
    '#4ade80'
  );
  if (el.svgEnv3) {
    renderEnvelopeSvg(
      el.svgEnv3,
      getParamValue(active, PARAM_BY_KEY.get('envelope3attack')),
      getParamValue(active, PARAM_BY_KEY.get('envelope3decay')),
      getParamValue(active, PARAM_BY_KEY.get('envelope3sustain')),
      getParamValue(active, PARAM_BY_KEY.get('envelope3release')),
      127,
      '#ff9f24'
    );
  }
  if (el.svgEnv4) {
    renderEnvelopeSvg(
      el.svgEnv4,
      getParamValue(active, PARAM_BY_KEY.get('envelope4attack')),
      getParamValue(active, PARAM_BY_KEY.get('envelope4decay')),
      getParamValue(active, PARAM_BY_KEY.get('envelope4sustain')),
      getParamValue(active, PARAM_BY_KEY.get('envelope4release')),
      127,
      '#a78bfa'
    );
  }
}

function refreshSysExPreview() {
  const active = displayedPatch();
  const sysex = encodePatchSysEx(active, 0, 0, { toEditBuffer: true });
  el.sysexByteCount.textContent = `${sysex.length} bytes`;
  el.sysexChecksum.textContent = toHex([sysex[390]]);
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
    if (state.midiOut) sendPatchToEditBuffer(state.cleanPatch, '(Compare Original)', { quiet: true });
    setActionStatus(`Comparing original (${state.origin.label}) — click Comparing Orig to return to edits`);
  } else {
    if (state.midiOut) sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    setActionStatus('Returned to your live edits', 'ok');
  }
}

function refreshOriginDisplay() {
  const writable = isWritableOrigin();
  if (writable) {
    const code = formatSlotCode(state.origin.bank, state.origin.patchNum);
    el.ledPresetNum.textContent = code;
    el.ledPresetType.textContent = 'USR';
    el.ledPresetType.className = 'led-badge ram';
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store → ${code}`;
    el.btnStoreOrigin.title = `Save scratch patch to Group slot ${code} and store to Blofeld slot ${code}`;
  } else {
    el.ledPresetNum.textContent = 'EDT';
    el.ledPresetType.textContent = state.origin.kind === 'editbuf' ? 'BUF' : 'SCR';
    el.ledPresetType.className = 'led-badge rom';
    el.btnStoreOrigin.classList.add('hidden');
  }

  el.originLabel.textContent = state.origin?.label || 'Scratch';
  el.originDirty.classList.toggle('hidden', !state.scratchDirty);
  el.btnRevertScratch.disabled = !state.scratchDirty;
  refreshCompareUi();

  const activeName = displayedPatch().name || '';
  if (document.activeElement !== el.hwNameInput) {
    el.hwNameInput.value = activeName;
  }
  refreshSysExPreview();
}

function openDeepDiveTab(tabId) {
  if (el.deepDrawer) el.deepDrawer.open = true;
  document.querySelectorAll('.deep-tab').forEach((btn) => {
    const on = btn.dataset?.tab === tabId;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  document.querySelectorAll('.deep-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === tabId);
  });
  el.deepDrawer?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
}

function renderStatusPills(container, pills) {
  if (!container) return;
  container.innerHTML = '';
  for (const pill of pills) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `status-pill${pill.tone === 'cyan' ? ' tone-cyan' : ''}`;
    btn.textContent = pill.label;
    btn.title = pill.title || `Open Deep Dive (${pill.label})`;
    btn.addEventListener('click', () => openDeepDiveTab(pill.tab));
    container.appendChild(btn);
  }
}

function countActiveModMatrix(patch) {
  let active = 0;
  for (let i = 0; i < MOD_MATRIX_SLOTS; i++) {
    const s = getModSlot(patch, i);
    if (s.source !== 0 && s.amount !== 64) active++;
  }
  return active;
}

function refreshHeroPillsAndSummary() {
  const active = displayedPatch();
  const gv = (key) => getParamValue(active, PARAM_BY_KEY.get(key));

  // Osc 1 & Glide pills
  const pOsc1 = [];
  if (gv('oscglide') && gv('oscglidemode') !== 0) {
    pOsc1.push({ label: GLIDE_MODES[gv('oscglidemode')], tab: 'tab-dd-osc', title: 'Glide Mode in Deep Dive → Oscillators & Mixer' });
  }
  if (gv('osc3level') > 0) pOsc1.push({ label: 'OSC 3', tab: 'tab-dd-osc', tone: 'cyan', title: 'Oscillator 3 active in Deep Dive' });
  if (gv('ringmodlevel') > 0) pOsc1.push({ label: 'RINGMOD', tab: 'tab-dd-osc', tone: 'cyan', title: 'Ring Mod active in Deep Dive' });
  if (gv('osc1samplebank') > 0) pOsc1.push({ label: 'SAMPLE', tab: 'tab-dd-osc', title: 'Osc 1 Sample Bank active in Deep Dive' });
  renderStatusPills(el.pillsOsc1, pOsc1);

  // Osc 2 pills
  const pOsc2 = [];
  if (gv('osc2synctoosc3')) pOsc2.push({ label: 'SYNC→O3', tab: 'tab-dd-osc', title: 'Osc 2 hard-synced to Osc 3 in Deep Dive' });
  if (gv('osc2samplebank') > 0) pOsc2.push({ label: 'SAMPLE', tab: 'tab-dd-osc', title: 'Osc 2 Sample Bank active in Deep Dive' });
  renderStatusPills(el.pillsOsc2, pOsc2);

  // Amp / Env 2 pills
  const pEnv2 = [];
  if (gv('oscallocation') === 1) pEnv2.push({ label: 'MONO', tab: 'tab-dd-osc', tone: 'cyan', title: 'Voice Allocation = Mono (Deep Dive → Oscillators & Mixer)' });
  if (gv('envelope2mode') !== 0) pEnv2.push({ label: ENVELOPE_TYPES[gv('envelope2mode')], tab: 'tab-dd-env', title: 'Amp Envelope mode ≠ ADSR (Deep Dive → Envelopes)' });
  if (gv('envelope2trigger') === 1) pEnv2.push({ label: '1-TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'Amp Envelope Single Trigger (Deep Dive → Envelopes)' });
  renderStatusPills(el.pillsEnv2, pEnv2);

  // LFO 1 pills
  const pLfo1 = [];
  if (gv('lfo1sync') === 1) pLfo1.push({ label: 'SYNC', tab: 'tab-dd-lfo', tone: 'cyan', title: 'LFO 1 Key Sync active (Deep Dive → LFOs)' });
  if (gv('lfo1delay') > 0) pLfo1.push({ label: `DLY ${gv('lfo1delay')}`, tab: 'tab-dd-lfo', title: 'LFO 1 Delay > 0 (Deep Dive → LFOs)' });
  if (gv('lfo1fade') !== 64) pLfo1.push({ label: 'FADE', tab: 'tab-dd-lfo', title: 'LFO 1 Fade active (Deep Dive → LFOs)' });
  renderStatusPills(el.pillsLfo1, pLfo1);

  // Filter 1 pills
  const pF1 = [];
  if (gv('filter2type') > 0) pF1.push({ label: 'F2 ON', tab: 'tab-dd-filter', tone: 'cyan', title: 'Filter 2 active (Deep Dive → Filters & Amp)' });
  if (gv('filterrouting') === 1) pF1.push({ label: 'SERIAL', tab: 'tab-dd-filter', title: 'Serial Filter Routing F1 → F2 (Deep Dive → Filters & Amp)' });
  const oscToF2 =
    (gv('osc1level') > 0 && gv('osc1balance') > 64) ||
    (gv('osc2level') > 0 && gv('osc2balance') > 64) ||
    (gv('noiselevel') > 0 && gv('noisebalance') > 64);
  if (oscToF2) pF1.push({ label: 'OSC→F2', tab: 'tab-dd-osc', title: 'One or more active sources routed toward Filter 2 (Deep Dive → Oscillators & Mixer)' });
  renderStatusPills(el.pillsFilter1, pF1);

  // Env 1 pills
  const pEnv1 = [];
  if (gv('envelope1mode') !== 0) pEnv1.push({ label: ENVELOPE_TYPES[gv('envelope1mode')], tab: 'tab-dd-env', title: 'Filter Envelope mode ≠ ADSR (Deep Dive → Envelopes)' });
  if (gv('envelope1trigger') === 1) pEnv1.push({ label: '1-TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'Filter Envelope Single Trigger (Deep Dive → Envelopes)' });
  renderStatusPills(el.pillsEnv1, pEnv1);

  // Deep Dive summary badge + tab counts
  const activeModCount = countActiveModMatrix(active);
  if (el.tabBtnMod) {
    el.tabBtnMod.textContent = activeModCount > 0 ? `Mod Matrix (${activeModCount}) & Modifiers` : 'Mod Matrix & Modifiers';
  }
  const arpOn = gv('arpeggiatormode') > 0;
  if (el.tabBtnArp) {
    el.tabBtnArp.textContent = arpOn ? 'Arpeggiator (On)' : 'Arpeggiator';
  }

  if (el.deepSummaryBadge) {
    const bits = [];
    if (gv('osc3level') > 0) bits.push('Osc 3');
    if (gv('filter2type') > 0) bits.push(gv('filterrouting') === 1 ? 'Filter 2 Serial' : 'Filter 2');
    if (activeModCount > 0) bits.push(`Mod Matrix (${activeModCount})`);
    if (arpOn) bits.push('Arp On');
    el.deepSummaryBadge.textContent = bits.length > 0 ? bits.join(' · ') : 'All deep sections neutral';
  }
}

function refreshFxVisibility({ syncVisible = false } = {}) {
  const active = displayedPatch();
  const fx1Type = getParamValue(active, PARAM_BY_KEY.get('effect1type'));
  const fx2Type = getParamValue(active, PARAM_BY_KEY.get('effect2type'));

  for (const p of FX_SUB_PARAMS) {
    const activeType = p.fxSlot === 1 ? fx1Type : fx2Type;
    const visible = p.fxTypes.includes(activeType);
    paramControls.setVisible(p.key, visible);
    if (syncVisible && visible) {
      paramControls.syncOne(p.key, getParamValue(active, p));
    }
  }

  el.fx1BypassNote?.classList.toggle('hidden', fx1Type !== 0);
  el.fx2BypassNote?.classList.toggle('hidden', fx2Type !== 0);

  // Unisono Detune appears only when Unisono > Off
  const unisonoVal = getParamValue(active, PARAM_BY_KEY.get('unisono'));
  paramControls.setVisible('unisonodetune', unisonoVal > 0);
}

// ==================== DEEP DIVE CUSTOM TABLES (MOD MATRIX, MODIFIERS, ARP STEPS) ====================
const modMatrixUi = [];
const modifierUi = [];
const arpStepUi = [];

function sendDeepByteEdit(throttleKey, byteIndex, description, valueSig, isFinal) {
  markScratchChanged();
  refreshHeroPillsAndSummary();
  if (state.midiOut) {
    scheduleLiveEdit(
      throttleKey,
      () => encodeByteSysEx(state.patch, byteIndex),
      description,
      valueSig,
      isFinal
    );
  }
}

function fillSelectOptions(sel, list, formatFn = null) {
  sel.innerHTML = '';
  for (let i = 0; i < list.length; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = formatFn ? formatFn(list[i], i) : list[i];
    sel.appendChild(opt);
  }
}

function buildModMatrix() {
  if (!el.modMatrixRows) return;
  el.modMatrixRows.innerHTML = '';
  modMatrixUi.length = 0;

  for (let i = 0; i < MOD_MATRIX_SLOTS; i++) {
    const row = document.createElement('div');
    row.className = 'mod-bus-row';

    const num = document.createElement('span');
    num.className = 'mod-bus-num';
    num.textContent = `#${String(i + 1).padStart(2, '0')}`;

    const srcSel = document.createElement('select');
    srcSel.setAttribute('aria-label', `Mod Slot ${i + 1} Source`);
    fillSelectOptions(srcSel, MOD_SOURCES);

    const amtWrap = document.createElement('div');
    amtWrap.className = 'mod-amt-cell';
    const amtInput = document.createElement('input');
    amtInput.type = 'range';
    amtInput.className = 'max-slider bipolar';
    amtInput.min = '0';
    amtInput.max = '127';
    amtInput.step = '1';
    amtInput.setAttribute('aria-label', `Mod Slot ${i + 1} Amount`);
    const amtVal = document.createElement('span');
    amtVal.className = 'param-value';
    amtWrap.append(amtInput, amtVal);

    const dstSel = document.createElement('select');
    dstSel.setAttribute('aria-label', `Mod Slot ${i + 1} Destination`);
    fillSelectOptions(dstSel, MOD_DESTINATIONS);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-mini';
    clearBtn.textContent = '×';
    clearBtn.title = `Clear Mod Slot ${i + 1}`;

    const updateRowStyle = () => {
      const s = getModSlot(displayedPatch(), i);
      row.classList.toggle('active', s.source !== 0 && s.amount !== 64);
    };

    srcSel.addEventListener('change', () => {
      srcSel.blur();
      if (state.comparingOriginal) { syncModMatrix(); return; }
      const res = setModSlotField(state.patch, i, 'source', srcSel.value);
      updateRowStyle();
      sendDeepByteEdit(`mm:${i}:src`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Src = ${MOD_SOURCES[res.value]}`, res.value, true);
    });

    dstSel.addEventListener('change', () => {
      dstSel.blur();
      if (state.comparingOriginal) { syncModMatrix(); return; }
      const res = setModSlotField(state.patch, i, 'destination', dstSel.value);
      updateRowStyle();
      sendDeepByteEdit(`mm:${i}:dst`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Dst = ${MOD_DESTINATIONS[res.value]}`, res.value, true);
    });

    const onAmt = (isFinal) => {
      if (state.comparingOriginal) { syncModMatrix(); return; }
      const res = setModSlotField(state.patch, i, 'amount', amtInput.value);
      amtInput.style.setProperty('--pct', `${(res.value / 127) * 100}%`);
      amtVal.textContent = formatSigned64(res.value);
      updateRowStyle();
      sendDeepByteEdit(`mm:${i}:amt`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Amt = ${formatSigned64(res.value)}`, res.value, isFinal);
    };
    amtInput.addEventListener('input', () => onAmt(false));
    amtInput.addEventListener('change', () => onAmt(true));
    amtInput.addEventListener('dblclick', () => {
      if (state.comparingOriginal) return;
      amtInput.value = '64';
      onAmt(true);
    });

    clearBtn.addEventListener('click', () => {
      if (state.comparingOriginal) return;
      const r1 = setModSlotField(state.patch, i, 'source', 0);
      const r2 = setModSlotField(state.patch, i, 'destination', 0);
      const r3 = setModSlotField(state.patch, i, 'amount', 64);
      syncModMatrix();
      markScratchChanged();
      refreshHeroPillsAndSummary();
      if (state.midiOut) {
        sendRawMidi(encodeByteSysEx(state.patch, r1.byteIndex), `SNDP #${r1.byteIndex} Clear Mod ${i + 1} Src`);
        sendRawMidi(encodeByteSysEx(state.patch, r2.byteIndex), `SNDP #${r2.byteIndex} Clear Mod ${i + 1} Dst`);
        sendRawMidi(encodeByteSysEx(state.patch, r3.byteIndex), `SNDP #${r3.byteIndex} Clear Mod ${i + 1} Amt`);
      }
    });

    row.append(num, srcSel, amtWrap, dstSel, clearBtn);
    el.modMatrixRows.appendChild(row);
    modMatrixUi.push({ row, srcSel, amtInput, amtVal, dstSel });
  }
}

function syncModMatrix() {
  const active = displayedPatch();
  for (let i = 0; i < modMatrixUi.length; i++) {
    const ui = modMatrixUi[i];
    const s = getModSlot(active, i);
    ui.srcSel.value = String(s.source);
    ui.dstSel.value = String(s.destination);
    ui.amtInput.value = String(s.amount);
    ui.amtInput.style.setProperty('--pct', `${(s.amount / 127) * 100}%`);
    ui.amtVal.textContent = formatSigned64(s.amount);
    ui.row.classList.toggle('active', s.source !== 0 && s.amount !== 64);
  }
}

function buildModifiers() {
  if (!el.modifierGrid) return;
  el.modifierGrid.innerHTML = '';
  modifierUi.length = 0;

  for (let i = 0; i < MODIFIER_COUNT; i++) {
    const card = document.createElement('div');
    card.className = 'modifier-card';

    const hdr = document.createElement('div');
    hdr.className = 'param-label-row';
    const title = document.createElement('span');
    title.className = 'subpanel-title';
    title.textContent = `Modifier ${i + 1}`;
    const constVal = document.createElement('span');
    constVal.className = 'param-value';
    hdr.append(title, constVal);

    const sels = document.createElement('div');
    sels.className = 'modifier-selects';
    const srcASel = document.createElement('select');
    srcASel.setAttribute('aria-label', `Modifier ${i + 1} Source A`);
    fillSelectOptions(srcASel, MOD_SOURCES);

    const opSel = document.createElement('select');
    opSel.setAttribute('aria-label', `Modifier ${i + 1} Operator`);
    fillSelectOptions(opSel, MODIFIER_OPERATORS);

    const srcBSel = document.createElement('select');
    srcBSel.setAttribute('aria-label', `Modifier ${i + 1} Source B`);
    fillSelectOptions(srcBSel, MODIFIER_B_SOURCES);
    sels.append(srcASel, opSel, srcBSel);

    const constInput = document.createElement('input');
    constInput.type = 'range';
    constInput.className = 'max-slider bipolar';
    constInput.min = '0';
    constInput.max = '127';
    constInput.step = '1';
    constInput.title = `Modifier ${i + 1} Constant (−64 .. +63) · Double-click to reset`;

    const refreshCard = () => {
      const m = getModifier(displayedPatch(), i);
      card.classList.toggle('active', m.sourceA !== 0 || m.sourceB !== 0);
    };

    srcASel.addEventListener('change', () => {
      srcASel.blur();
      if (state.comparingOriginal) { syncModifiers(); return; }
      const res = setModifierField(state.patch, i, 'sourceA', srcASel.value);
      refreshCard();
      sendDeepByteEdit(`modf:${i}:a`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Src A = ${MOD_SOURCES[res.value]}`, res.value, true);
    });
    opSel.addEventListener('change', () => {
      opSel.blur();
      if (state.comparingOriginal) { syncModifiers(); return; }
      const res = setModifierField(state.patch, i, 'operation', opSel.value);
      sendDeepByteEdit(`modf:${i}:op`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Op = ${MODIFIER_OPERATORS[res.value]}`, res.value, true);
    });
    srcBSel.addEventListener('change', () => {
      srcBSel.blur();
      if (state.comparingOriginal) { syncModifiers(); return; }
      const res = setModifierField(state.patch, i, 'sourceB', srcBSel.value);
      refreshCard();
      sendDeepByteEdit(`modf:${i}:b`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Src B = ${MODIFIER_B_SOURCES[res.value]}`, res.value, true);
    });

    const onConst = (isFinal) => {
      if (state.comparingOriginal) { syncModifiers(); return; }
      const res = setModifierField(state.patch, i, 'constant', constInput.value);
      constInput.style.setProperty('--pct', `${(res.value / 127) * 100}%`);
      constVal.textContent = `Const ${formatSigned64(res.value)}`;
      sendDeepByteEdit(`modf:${i}:c`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Const = ${formatSigned64(res.value)}`, res.value, isFinal);
    };
    constInput.addEventListener('input', () => onConst(false));
    constInput.addEventListener('change', () => onConst(true));
    constInput.addEventListener('dblclick', () => {
      if (state.comparingOriginal) return;
      constInput.value = '64';
      onConst(true);
    });

    card.append(hdr, sels, constInput);
    el.modifierGrid.appendChild(card);
    modifierUi.push({ card, srcASel, opSel, srcBSel, constInput, constVal });
  }
}

function syncModifiers() {
  const active = displayedPatch();
  for (let i = 0; i < modifierUi.length; i++) {
    const ui = modifierUi[i];
    const m = getModifier(active, i);
    ui.srcASel.value = String(m.sourceA);
    ui.opSel.value = String(m.operation);
    ui.srcBSel.value = String(m.sourceB);
    ui.constInput.value = String(m.constant);
    ui.constInput.style.setProperty('--pct', `${(m.constant / 127) * 100}%`);
    ui.constVal.textContent = `Const ${formatSigned64(m.constant)}`;
    ui.card.classList.toggle('active', m.sourceA !== 0 || m.sourceB !== 0);
  }
}

function buildArpStepGrid() {
  if (!el.arpStepRows) return;
  el.arpStepRows.innerHTML = '';
  arpStepUi.length = 0;

  const accentLabels = Array.from({ length: 8 }, (_, v) => formatArpAccent(v));
  const lengthLabels = Array.from({ length: 8 }, (_, v) => formatArpStepLength(v));
  const timingLabels = Array.from({ length: 8 }, (_, v) => formatArpStepTiming(v));

  for (let i = 0; i < ARP_STEP_COUNT; i++) {
    const row = document.createElement('div');
    row.className = 'step-row';

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(i + 1).padStart(2, '0');

    const stepSel = document.createElement('select');
    stepSel.setAttribute('aria-label', `Arp Step ${i + 1} Type`);
    fillSelectOptions(stepSel, ARP_STEP_TYPES);

    const glideBtn = document.createElement('button');
    glideBtn.type = 'button';
    glideBtn.className = 'step-glide-btn';
    glideBtn.textContent = 'Glide';

    const accentSel = document.createElement('select');
    accentSel.setAttribute('aria-label', `Arp Step ${i + 1} Accent`);
    fillSelectOptions(accentSel, accentLabels);

    const lenSel = document.createElement('select');
    lenSel.setAttribute('aria-label', `Arp Step ${i + 1} Length`);
    fillSelectOptions(lenSel, lengthLabels);

    const timeSel = document.createElement('select');
    timeSel.setAttribute('aria-label', `Arp Step ${i + 1} Timing`);
    fillSelectOptions(timeSel, timingLabels);

    stepSel.addEventListener('change', () => {
      stepSel.blur();
      if (state.comparingOriginal) { syncArpStepGrid(); return; }
      const res = setArpStepField(state.patch, i, 'step', stepSel.value);
      sendDeepByteEdit(`arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} = ${ARP_STEP_TYPES[res.value]}`, state.patch.bytes[res.byteIndex], true);
    });
    glideBtn.addEventListener('click', () => {
      if (state.comparingOriginal) return;
      const next = getArpStep(state.patch, i).glide ? 0 : 1;
      const res = setArpStepField(state.patch, i, 'glide', next);
      glideBtn.classList.toggle('active', Boolean(next));
      sendDeepByteEdit(`arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Glide = ${next ? 'On' : 'Off'}`, state.patch.bytes[res.byteIndex], true);
    });
    accentSel.addEventListener('change', () => {
      accentSel.blur();
      if (state.comparingOriginal) { syncArpStepGrid(); return; }
      const res = setArpStepField(state.patch, i, 'accent', accentSel.value);
      sendDeepByteEdit(`arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Accent = ${formatArpAccent(res.value)}`, state.patch.bytes[res.byteIndex], true);
    });
    lenSel.addEventListener('change', () => {
      lenSel.blur();
      if (state.comparingOriginal) { syncArpStepGrid(); return; }
      const res = setArpStepField(state.patch, i, 'length', lenSel.value);
      sendDeepByteEdit(`arp:${i}:2`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Len = ${formatArpStepLength(res.value)}`, state.patch.bytes[res.byteIndex], true);
    });
    timeSel.addEventListener('change', () => {
      timeSel.blur();
      if (state.comparingOriginal) { syncArpStepGrid(); return; }
      const res = setArpStepField(state.patch, i, 'timing', timeSel.value);
      sendDeepByteEdit(`arp:${i}:2`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Time = ${formatArpStepTiming(res.value)}`, state.patch.bytes[res.byteIndex], true);
    });

    row.append(num, stepSel, glideBtn, accentSel, lenSel, timeSel);
    el.arpStepRows.appendChild(row);
    arpStepUi.push({ row, stepSel, glideBtn, accentSel, lenSel, timeSel });
  }
}

function syncArpStepGrid() {
  const active = displayedPatch();
  const patLen = getParamValue(active, PARAM_BY_KEY.get('arpeggiatorpatternlength')) + 1;
  for (let i = 0; i < arpStepUi.length; i++) {
    const ui = arpStepUi[i];
    const s = getArpStep(active, i);
    ui.stepSel.value = String(s.step);
    ui.glideBtn.classList.toggle('active', Boolean(s.glide));
    ui.accentSel.value = String(s.accent);
    ui.lenSel.value = String(s.length);
    ui.timeSel.value = String(s.timing);
    ui.row.classList.toggle('dimmed', i >= patLen);
  }
}

function refreshAllControls() {
  paramControls.syncAll();
  refreshFxVisibility();
  syncModMatrix();
  syncModifiers();
  syncArpStepGrid();
  refreshHeroPillsAndSummary();
  refreshEnvelopePreviews();
  refreshOriginDisplay();
}

function markScratchChanged() {
  state.scratchDirty = isPatchModified();
  refreshOriginDisplay();
  renderBankSidebar();
  persistScratchDebounced();
}

function loadIntoScratch(patchObj, origin, { sendToSynth = true } = {}) {
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.patch = clonePatch(patchObj);
  state.cleanPatch = clonePatch(patchObj);
  state.origin = { ...origin };
  state.scratchDirty = false;
  editThrottle.clear();
  persistScratchNow();
  refreshAllControls();
  renderBankSidebar();

  if (sendToSynth && state.midiOut) {
    sendPatchToEditBuffer(state.patch, origin.label, { quiet: true });
  }
}

function onUserParamChange(key, rawVal, isFinal, { keepStash = false, fromBadge = false } = {}) {
  if (state.comparingOriginal) return;
  if (!keepStash) paramControls.deleteStash(key);
  const def = PARAM_BY_KEY.get(key);
  if (!def) return;

  const prevVal = getParamValue(state.patch, def);
  const nextVal = setParamValue(state.patch, def, rawVal);
  const changed = prevVal !== nextVal;

  paramControls.syncOne(key, nextVal);
  if (COMPANION_DISPLAY[key]) {
    const compKey = COMPANION_DISPLAY[key];
    paramControls.syncOne(compKey, getParamValue(state.patch, PARAM_BY_KEY.get(compKey)));
  }
  if (key === 'effect1type' || key === 'effect2type' || key === 'unisono') {
    refreshFxVisibility({ syncVisible: true });
  }
  if (key === 'arpeggiatorpatternlength') {
    syncArpStepGrid();
  }
  refreshHeroPillsAndSummary();
  refreshEnvelopePreviews();

  if (changed) {
    markScratchChanged();
  } else {
    refreshSysExPreview();
  }

  if (state.midiOut && (changed || isFinal || fromBadge)) {
    scheduleLiveEdit(
      `p:${def.key}`,
      () => encodeParamSysEx(state.patch, def),
      `SNDP #${def.byte} ${def.shortName} = ${formatParamValue(def, nextVal)}`,
      nextVal,
      isFinal || fromBadge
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
  synthName: 'Blofeld',
  isScratchDirty: () => state.scratchDirty,
  isFileDirty: () => state.fileDirty,
  hasMidiOut: () => Boolean(state.midiOut),
  getOriginLabel: () => state.origin.label,
  getWritableOrigin: () => {
    if (!isWritableOrigin()) return null;
    return {
      code: formatSlotCode(state.origin.bank, state.origin.patchNum),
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

  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }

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
  const sysex = encodePatchSysEx(patchObj, 0, 0, { toEditBuffer: true });
  const desc = label
    ? `SNDD Edit Buffer (7F 00) — ${label}`
    : `SNDD Edit Buffer (7F 00) "${patchObj.name || 'Init'}"`;
  if (!sendRawMidi(sysex, desc)) return false;
  editThrottle.clear();
  if (!quiet) setActionStatus(`Sent "${patchObj.name || 'patch'}" to Blofeld Edit Buffer`, 'ok');
  return true;
}

async function storeScratchToRam(targetBank, targetNum, hwName = null, { writeToSynth = true } = {}) {
  if (targetBank < 0 || targetBank >= NUM_BANKS || targetNum < 0 || targetNum >= PATCHES_PER_BANK) {
    return false;
  }

  if (hwName !== null) {
    state.patch.name = String(hwName).trim().slice(0, 40);
    writeNameToBytes(state.patch.bytes, state.patch.name || 'Init');
  }
  const code = formatSlotCode(targetBank, targetNum);

  let sentHw = false;
  if (writeToSynth && state.midiOut) {
    const sysex = encodePatchSysEx(state.patch, targetBank, targetNum, { toEditBuffer: false });
    if (sendRawMidi(sysex, `Store SNDD -> ${code} "${state.patch.name || 'Init'}"`)) {
      sentHw = true;
    }
  }

  const idx = findGroupSlotIndex(targetBank, targetNum);
  if (idx >= 0) {
    const slot = state.workingBank.slots[idx];
    const now = new Date().toISOString();
    slot.patch = clonePatch(state.patch);
    slot.name = state.patch.name || slot.name || `Patch ${code}`;
    if (!slot.created || slot.empty) slot.created = now;
    slot.updated = now;
    slot.empty = false;
    slot.synced = sentHw;
    slot.diskSynced = false;
    slot.synthNeedsClear = false;
    markBankModified(true);
  }

  const label = state.patch.name ? `${code} · ${state.patch.name}` : code;
  state.comparingOriginal = false;
  paramControls.clearStash();
  state.origin = { kind: 'ram', bank: targetBank, patchNum: targetNum, label };
  state.cleanPatch = clonePatch(state.patch);
  state.scratchDirty = false;
  editThrottle.clear();

  persistScratchNow();
  refreshAllControls();
  renderBankSidebar();

  setActionStatus(
    sentHw
      ? `Stored "${state.patch.name || code}" to Blofeld slot ${code}${idx >= 0 ? ' & Group slot' : ''}`
      : writeToSynth
        ? `Saved "${state.patch.name || code}" in Group slot ${code} (offline — Blofeld slot unchanged)`
        : `Saved "${state.patch.name || code}" in Group slot ${code} (Blofeld slot unchanged)`,
    'ok'
  );
  return true;
}

async function storeSingleSlotToSynth(slotIdx) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
  const activeIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
  if (slotIdx === activeIdx && state.scratchDirty) {
    if (!ensureMidiOut()) return;
    await storeScratchToRam(addr.bank, addr.patchNum, state.patch.name, { writeToSynth: true });
    return;
  }
  const slot = state.workingBank.slots[slotIdx];
  if (!slot || (slot.empty && !slot.synthNeedsClear)) return;
  if (!ensureMidiOut()) return;
  const sysex = encodePatchSysEx(slot.patch, addr.bank, addr.patchNum, { toEditBuffer: false });
  const label = slot.empty ? 'empty patch' : `"${slot.name || addr.code}"`;
  if (sendRawMidi(sysex, `Store SNDD -> ${addr.code} ${slot.empty ? '(empty/Init)' : `"${slot.name || 'Init'}"`}`)) {
    slot.synced = true;
    slot.synthNeedsClear = false;
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    setActionStatus(`Stored ${label} to Blofeld slot ${addr.code}`, 'ok');
  }
}

function fetchPatchFromHardware(bank, patchNum) {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Blofeld MIDI OUT) to Fetch', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  state.pendingFetchBank = bank;
  const code = formatSlotCode(bank, patchNum);
  sendRawMidi(encodeRequestPatch(bank, patchNum), `SNDR Request ${code}`);
  setActionStatus(`Waiting for ${code} from Blofeld…`);

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    setActionStatus(`No SysEx reply for ${code} — check Blofeld MIDI OUT -> MIDI In`, 'error');
    logMidi('err', `Timed out waiting for ${code}`);
  }, 2500);
}

function fetchEditBufferFromHardware() {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Blofeld MIDI OUT) to Fetch Edit Buffer', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  sendRawMidi(encodeRequestEditBuffer(), 'SNDR Request Edit Buffer (7F 00)');
  setActionStatus('Waiting for Edit Buffer from Blofeld…');

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    setActionStatus('No Edit Buffer reply — check MIDI In/Out cables', 'error');
    logMidi('err', 'Timed out waiting for Edit Buffer');
  }, 2500);
}

// ==================== MIDI RECEIVE & FOLLOW KNOBS ====================
function flashFollowKnobsLed() {
  if (!el.followKnobsLabel) return;
  el.followKnobsLabel.classList.add('playing');
  if (followKnobTimer) clearTimeout(followKnobTimer);
  followKnobTimer = setTimeout(() => {
    el.followKnobsLabel.classList.remove('playing');
    followKnobTimer = null;
  }, 180);
}

function handleIncomingSNDP(msg) {
  if (!state.followKnobs || state.bankTransferActive || state.comparingOriginal) return;

  const { index, rawVal } = msg;
  if (index >= 0 && index < state.patch.bytes.length) {
    state.patch.bytes[index] = rawVal;
  }
  if (index >= 363 && index < 379) {
    const ch = rawVal >= 0x20 && rawVal <= 0x7e ? String.fromCharCode(rawVal) : ' ';
    const padded = normalizeHardwareName(state.patch.name);
    const chars = padded.split('');
    chars[index - 363] = ch;
    state.patch.name = chars.join('').trim();
    markScratchChanged();
    flashFollowKnobsLed();
    return;
  }

  const matchingParams = PARAMS_BY_BYTE.get(index);
  if (matchingParams && matchingParams.length > 0) {
    for (const p of matchingParams) {
      paramControls.deleteStash(p.key);
      paramControls.syncOne(p.key, getParamValue(state.patch, p));
      if (COMPANION_DISPLAY[p.key]) {
        const compKey = COMPANION_DISPLAY[p.key];
        paramControls.syncOne(compKey, getParamValue(state.patch, PARAM_BY_KEY.get(compKey)));
      }
    }
    if (index === 128 || index === 144 || index === 58) {
      refreshFxVisibility({ syncVisible: true });
    }
    if (index === 323) {
      syncArpStepGrid();
    }
    refreshHeroPillsAndSummary();
    refreshEnvelopePreviews();
    markScratchChanged();
    flashFollowKnobsLed();
    const fx1Type = getParamValue(state.patch, PARAM_BY_KEY.get('effect1type'));
    const fx2Type = getParamValue(state.patch, PARAM_BY_KEY.get('effect2type'));
    const logged =
      matchingParams.find((p) => !p.fxSlot || p.fxTypes.includes(p.fxSlot === 1 ? fx1Type : fx2Type)) ||
      matchingParams[matchingParams.length - 1];
    logMidi('rx', `Knob ${logged.shortName} (#${index}) = ${formatParamValue(logged, getParamValue(state.patch, logged))}`);
  } else if (index >= 245 && index <= 260) {
    syncModifiers();
    refreshHeroPillsAndSummary();
    markScratchChanged();
    flashFollowKnobsLed();
    logMidi('rx', `Knob Modifier (#${index}) = ${rawVal}`);
  } else if (index >= 261 && index <= 308) {
    syncModMatrix();
    refreshHeroPillsAndSummary();
    markScratchChanged();
    flashFollowKnobsLed();
    logMidi('rx', `Knob Mod Matrix (#${index}) = ${rawVal}`);
  } else if (index >= 327 && index <= 358) {
    syncArpStepGrid();
    markScratchChanged();
    flashFollowKnobsLed();
    logMidi('rx', `Knob Arp Pattern (#${index}) = ${rawVal}`);
  } else {
    markScratchChanged();
  }
}

function handleMidiMessage(event) {
  const data = event.data;
  if (!data || data.length === 0) return;
  if (data[0] >= 0xf8) return;

  if (data[0] === 0xf0) {
    const sndd = decodePatchSysEx(data);
    if (sndd) {
      const cksumNote = sndd.checksumOk ? '' : ' [checksum mismatch]';
      const code = formatSlotCode(sndd.bank, sndd.patchNum);
      const label = sndd.isEditBuffer
        ? `Edit Buffer "${sndd.patch.name}"${cksumNote}`
        : `Patch ${code} "${sndd.patch.name}"${cksumNote}`;
      logMidi('rx', `Received SNDD ${label}`, data);

      if (state.bankFetchResolver) {
        state.bankFetchResolver(sndd);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }

      const origin = sndd.isEditBuffer
        ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${sndd.patch.name ? ' · ' + sndd.patch.name : ''}` }
        : { kind: 'ram', bank: sndd.bank, patchNum: sndd.patchNum, label: `${code}${sndd.patch.name ? ' · ' + sndd.patch.name : ''}` };

      loadIntoScratch(sndd.patch, origin, { sendToSynth: !sndd.isEditBuffer });
      setActionStatus(`Fetched ${label} into Scratch`, sndd.checksumOk ? 'ok' : 'error');
      return;
    }

    const sndp = decodeParamSysEx(data);
    if (sndp) {
      handleIncomingSNDP(sndp);
      return;
    }

    logMidi('rx', `SysEx (${data.length} bytes)`, data);
    return;
  }

  if ((data[0] & 0xf0) === 0xc0 && data.length >= 2) {
    const ch = (data[0] & 0x0f) + 1;
    logMidi('rx', `Program Change Ch ${ch} -> ${String((data[1] & 0x7f) + 1).padStart(3, '0')}`, data);
  }
}

// ==================== TEMPLATES, RANDOMIZER & SINGLE SYX ====================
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
  const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

  set('osc1shape', Math.random() < 0.3 ? randInt(1, 4) : randInt(5, 72));
  set('osc1pulsewidth', randInt(8, 120));
  set('osc1octave', [3, 4, 4, 5][randInt(0, 3)]);
  set('osc1level', randInt(90, 127));

  set('osc2shape', Math.random() < 0.3 ? randInt(1, 4) : randInt(5, 72));
  set('osc2pulsewidth', randInt(8, 120));
  set('osc2octave', [3, 4, 4, 5][randInt(0, 3)]);
  set('osc2semitone', [64, 64, 64, 71][randInt(0, 3)]);
  set('osc2detune', randInt(54, 74));
  set('osc2level', randInt(40, 120));

  set('noiselevel', Math.random() < 0.7 ? 0 : randInt(6, 36));
  set('oscglide', 0);

  set('filter1type', [1, 1, 2, 11][randInt(0, 3)]);
  set('filter1cutoff', randInt(32, 112));
  set('filter1resonance', randInt(0, 58));
  set('filter1drive', Math.random() < 0.6 ? 0 : randInt(10, 48));
  set('filter1envamount', randInt(44, 108));

  set('envelope1attack', randInt(0, 36));
  set('envelope1decay', randInt(24, 88));
  set('envelope1sustain', randInt(10, 90));
  set('envelope1release', randInt(18, 72));

  set('envelope2attack', randInt(0, 28));
  set('envelope2decay', randInt(28, 86));
  set('envelope2sustain', randInt(55, 127));
  set('envelope2release', randInt(18, 72));
  set('amplifiervolume', 112);

  set('lfo1shape', randInt(0, 3));
  set('lfo1speed', randInt(20, 74));
  set('osc1pwmsource', 1); // LFO 1
  set('osc1pwmamount', Math.random() < 0.4 ? 64 : randInt(48, 88));
  set('oscpitchsource', 1); // LFO 1
  set('oscpitchamount', Math.random() < 0.7 ? 64 : randInt(58, 70));
  set('filter1modsource', 1); // LFO 1
  set('filter1modamount', Math.random() < 0.5 ? 64 : randInt(46, 84));

  set('effect1type', Math.random() < 0.4 ? 0 : [1, 2, 3][randInt(0, 2)]);
  set('effect1mix', randInt(20, 56));
  set('effect2type', Math.random() < 0.35 ? 0 : [6, 7, 8][randInt(0, 2)]);
  set('effect2mix', randInt(16, 48));

  writeNameToBytes(patch.bytes, patch.name);
  loadIntoScratch(patch, { kind: 'random', bank: null, patchNum: null, label: `Random · ${patch.name}` });
  setActionStatus(`Generated musical random patch "${patch.name}"`, 'ok');
}

function exportCurrentPatchSysEx() {
  const bank = isWritableOrigin() ? state.origin.bank : 0;
  const num = isWritableOrigin() ? state.origin.patchNum : 0;
  const sysex = encodePatchSysEx(state.patch, bank, num, { toEditBuffer: false });
  const slug = sanitizeFilename(state.patch.name || 'blofeld-patch');
  const filename = `blofeld-${formatSlotCode(bank, num)}-${slug}.syx`;
  triggerDownload(filename, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${filename} (${sysex.length} bytes)`, 'ok');
}

async function importSingleOrBankSyx(file) {
  if (!file) return;
  if (!(await guardUnsavedChanges(`import ${file.name}`))) return;
  const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
  if (patches.length === 0) {
    setActionStatus('No valid 392-byte Blofeld SysEx patches found', 'error');
    return;
  }
  if (patches.length > 1) {
    const imported = bankFromSysExPatches(patches, file.name.replace(/\.(syx|bin)$/i, ''), state.workingBank.groupId);
    loadBankIntoWorkspace(imported, null, '');
    setActionStatus(`Imported ${countPopulatedSlots(imported)} patches from ${file.name} into 16-slot group`, 'ok');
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

// ==================== 16-SLOT PATCH GROUP MANAGER ====================
function markBankModified(dirtyOnDisk = true) {
  saveWorkingBank(state.workingBank);
  if (dirtyOnDisk) state.fileDirty = true;
  groupFileIO.updateStatus();
}

async function selectGroupSlot(slotIdx, { skipConfirm = false, sendToSynth = true } = {}) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);
  if (!skipConfirm && !(await guardUnsavedChanges(`load ${addr.code}`))) return;

  const slot = state.workingBank.slots[slotIdx];
  const name = slot.name || slot.patch.name || '';
  const label = name ? `${addr.code} · ${name}` : addr.code;
  loadIntoScratch(slot.patch, { kind: 'ram', bank: addr.bank, patchNum: addr.patchNum, label }, { sendToSynth });
  setActionStatus(
    sendToSynth && state.midiOut
      ? `Loaded ${addr.code} "${name || 'Patch'}" into Scratch & Edit Buffer`
      : `Loaded ${addr.code} "${name || 'Patch'}" into Scratch`,
    'ok'
  );
}

function swapGroupSlots(fromIdx, toIdx) {
  if (fromIdx === toIdx || fromIdx < 0 || fromIdx >= GROUP_SIZE || toIdx < 0 || toIdx >= GROUP_SIZE) return;
  const a = state.workingBank.slots[fromIdx];
  const b = state.workingBank.slots[toIdx];
  const hadNonEmpty = !a.empty || !b.empty;
  const now = new Date().toISOString();
  state.workingBank.slots[fromIdx] = b;
  state.workingBank.slots[toIdx] = a;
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
  synthName: 'Blofeld',
  elements: el,
  state,
  getWorkingBank: () => state.workingBank,
  getRangeInfo: (bank) => getGroupInfo(bank.groupId),
  getSlotEntries: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((slot, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      return {
        key: i,
        numText: addr.code,
        code: addr.code,
        slot,
        empty: Boolean(slot.empty),
        synced: Boolean(slot.synced),
        diskSynced: Boolean(slot.diskSynced),
        nameText: slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Patch ${addr.code}`),
      };
    }),
  getActiveSlotKey: () => {
    const idx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : -1;
    return idx >= 0 ? idx : null;
  },
  onUpdateFileStatus: () => groupFileIO.updateStatus(),
  onPopulateBrowserDest: populateBrowserDestOptions,
  onSelectSlot: (i) => selectGroupSlot(i),
  onSaveScratchToSlot: (i) => {
    const addr = slotToHardwareAddress(state.workingBank.groupId, i);
    storeScratchToRam(addr.bank, addr.patchNum, state.patch.name, { writeToSynth: false });
  },
  onStoreSlotToSynth: (i) => storeSingleSlotToSynth(i),
  onCommitRename: (slotIdx, next) => {
    const slot = state.workingBank.slots[slotIdx];
    const now = new Date().toISOString();
    slot.name = next;
    slot.patch.name = next;
    writeNameToBytes(slot.patch.bytes, next || 'Init');
    if (next) {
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
      state.origin.label = next ? `${addr.code} · ${next}` : addr.code;
      if (!state.scratchDirty) {
        state.patch.name = next;
        state.cleanPatch.name = next;
        writeNameToBytes(state.patch.bytes, next || 'Init');
        writeNameToBytes(state.cleanPatch.bytes, next || 'Init');
        persistScratchNow();
      }
      refreshOriginDisplay();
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
    setActionStatus(`Cleared Group slot ${entry.code} (click red synth dot or Store → Synth to clear on Blofeld)`);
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

function setBankTransferProgress(active, pct = 0, text = '') {
  groupSidebar.setTransferProgress(active, pct, text, { mode: 'store' });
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
  setBankTransferProgress(true, 0, `Storing ${g.label}…`);

  try {
    let sent = 0;
    for (const i of indices) {
      if (state.bankTransferCancel) break;
      const slot = state.workingBank.slots[i];
      const addr = slotToHardwareAddress(destGroupId, i);
      sent++;
      setBankTransferProgress(true, (sent / indices.length) * 100, `Storing ${addr.code} (${sent}/${indices.length})`);
      const sysex = encodePatchSysEx(slot.patch, addr.bank, addr.patchNum, { toEditBuffer: false });
      sendRawMidi(sysex, `Group Store -> ${addr.code} ${slot.empty ? '(empty/Init)' : `"${slot.name || 'Init'}"`}`);
      if (sameRange) {
        slot.synced = true;
        slot.synthNeedsClear = false;
      }
      await new Promise((r) => setTimeout(r, STORE_GROUP_DELAY_MS));
    }

    if (sameRange) {
      saveWorkingBank(state.workingBank);
      renderBankSidebar();
    }
    setActionStatus(
      state.bankTransferCancel
        ? `Store canceled after ${sent} patches`
        : `Stored ${sent} patch${sent === 1 ? '' : 'es'} to Blofeld ${g.label}`,
      state.bankTransferCancel ? '' : 'ok'
    );
  } finally {
    setBankTransferProgress(false);
    state.bankTransferCancel = false;
  }
}

function waitForMatchingSysExPatch(expectedBank, expectedPatchNum, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      state.bankFetchResolver = null;
      resolve(null);
    }, timeoutMs);
    state.bankFetchResolver = (decoded) => {
      if (!decoded || decoded.isEditBuffer || decoded.bank !== expectedBank || decoded.patchNum !== expectedPatchNum) {
        return;
      }
      clearTimeout(t);
      state.bankFetchResolver = null;
      resolve(decoded);
    };
  });
}

async function fetchWholeGroupFromHardware({ skipGuard = false } = {}) {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Blofeld MIDI OUT) to Fetch Group', 'error');
    return;
  }
  if (state.bankTransferActive) return;

  const g = getGroupInfo(state.workingBank.groupId);
  if (!skipGuard) {
    if (!(await guardUnsavedChanges(`fetch ${g.label} from Blofeld`))) return;
    if (!(await guardUnsavedGroup(`fetch ${g.label} from Blofeld`))) return;
    groupFileIO.unlink(false);
  }
  state.bankTransferCancel = false;
  setBankTransferProgress(true, 0, `Fetching ${g.label}…`);

  try {
    let fetched = 0;
    const now = new Date().toISOString();
    for (let i = 0; i < GROUP_SIZE; i++) {
      if (state.bankTransferCancel) break;
      const addr = slotToHardwareAddress(g.id, i);
      setBankTransferProgress(true, ((i + 1) / GROUP_SIZE) * 100, `Fetching ${addr.code} (${i + 1}/${GROUP_SIZE})`);

      let decoded = null;
      for (let attempt = 0; attempt < 2 && !decoded && !state.bankTransferCancel; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 250));
        const waitPromise = waitForMatchingSysExPatch(addr.bank, addr.patchNum, 1000);
        sendRawMidi(encodeRequestPatch(addr.bank, addr.patchNum), `Group Fetch Req ${addr.code}`);
        decoded = await waitPromise;
      }

      if (decoded) {
        fetched++;
        const slot = state.workingBank.slots[i];
        slot.patch = clonePatch(decoded.patch);
        slot.name = decoded.patch.name || `Patch ${addr.code}`;
        if (!slot.created || slot.empty) slot.created = now;
        slot.updated = now;
        slot.empty = false;
        slot.synced = true;
        slot.diskSynced = false;
      }
      await new Promise((r) => setTimeout(r, FETCH_GROUP_DELAY_MS));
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
          ? `Fetch canceled (${fetched}/${GROUP_SIZE} slots loaded)`
          : `Fetched ${fetched}/${GROUP_SIZE} patches from Blofeld ${g.label}`,
        'ok'
      );
    } else {
      setActionStatus('No reply from Blofeld — check MIDI In/Out cables', 'error');
    }
  } finally {
    state.bankFetchResolver = null;
    setBankTransferProgress(false);
    state.bankTransferCancel = false;
  }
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
    suggestGroupFilename('blofeld', bank, getGroupInfo(bank?.groupId ?? 0), sanitizeFilename),
  syxInvalidMessage: 'No valid 392-byte Blofeld SysEx patches found in file',
  getWorkingBank: () => state.workingBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches: (patches, name) => bankFromSysExPatches(patches, name, state.workingBank.groupId),
  encodeBankSysEx,
  getSyxExportInfo: (bank, bytes) => {
    const g = getGroupInfo(bank.groupId);
    const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${g.shortLabel}.syx`;
    return {
      filename,
      statusMessage: `Exported SysEx group (${bytes.length} bytes) -> ${filename}`,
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
  defaultGroupLabel: 'Blofeld Group',
  backupFileSuffix: '.json',
  syxInvalidMessage: 'No valid 392-byte Blofeld SysEx patches found in file',
  auditionTooltip: 'Send directly to Blofeld Edit Buffer (7Fh 00h) without modifying flash or your working group',
  getWorkingBank: () => state.workingBank,
  getArchives: () => state.archives,
  setArchives: (next) => {
    state.archives = next;
  },
  countPopulatedSlots,
  getSlotCount: () => GROUP_SIZE,
  getSlotEntries: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((slot, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      return {
        key: i,
        numText: addr.code,
        nameText: slot.name || slot.patch.name || (slot.empty ? '— empty —' : `Slot ${addr.code}`),
        empty: Boolean(slot.empty),
        slot,
      };
    }),
  getDefaultDestValue: () => {
    const curIdx = isWritableOrigin() ? findGroupSlotIndex(state.origin.bank, state.origin.patchNum) : 0;
    return curIdx >= 0 ? curIdx : 0;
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
  bankFromSysExPatches: (patches, name) => bankFromSysExPatches(patches, name, state.workingBank.groupId),
  guardUnsavedScratch: guardUnsavedChanges,
  confirmReplaceGroup: (name) => guardUnsavedGroup(`load "${name}"`),
  confirmDeleteArchive,
  onStartFreshGroup: (nextName, archiveName) => {
    loadBankIntoWorkspace(createEmptyBank(nextName, state.workingBank.groupId), null, '');
    setActionStatus(`Archived "${archiveName}" & started fresh 16-slot group`, 'ok');
  },
  onLoadWholeGroup: (cloned, name) => {
    loadBankIntoWorkspace(cloned, null, '');
    setActionStatus(`Loaded group "${name}" into workspace`, 'ok');
  },
  onAuditionSlot: ({ numText, slot }) => {
    if (!ensureMidiOut()) return;
    sendPatchToEditBuffer(slot.patch, `${slot.name || numText} (Audition)`);
    setActionStatus(`Auditioning "${slot.name || numText}" on Blofeld Edit Buffer`, 'ok');
  },
  onPullSlot: ({ slot }, destVal) => {
    const destIdx = Number(destVal) || 0;
    const addr = slotToHardwareAddress(state.workingBank.groupId, destIdx);
    const pulled = clonePatch(slot.patch);
    if (!pulled.name && slot.name) pulled.name = slot.name;
    const now = new Date().toISOString();
    state.workingBank.slots[destIdx] = {
      name: slot.name || pulled.name || `Patch ${addr.code}`,
      notes: slot.notes || '',
      created: slot.created || now,
      updated: now,
      patch: pulled,
      empty: false,
      synced: false,
      diskSynced: false,
    };
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Pulled "${state.workingBank.slots[destIdx].name}" -> ${addr.code}`, 'ok');
    return destIdx + 1 < GROUP_SIZE ? String(destIdx + 1) : null;
  },
  onArchiveListChanged: renderBankSidebar,
  setActionStatus,
});

// ==================== STORE TO / FETCH MODALS ====================
function openStoreToDialogAsync() {
  return new Promise((resolve) => {
    storeToResolver = resolve;
    const defBank = isWritableOrigin() ? state.origin.bank : 0;
    const defNum = isWritableOrigin() ? state.origin.patchNum : 0;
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

function closeStoreToDialog(stored) {
  el.storeDialog.close();
  if (storeToResolver) {
    const r = storeToResolver;
    storeToResolver = null;
    r(stored);
  }
}

// ==================== QWERTY KEYBOARD CONTROLLER ====================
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

// ==================== EVENT WIRING ====================
function bindEvents() {
  midiHost.bind();
  kbdController.bind();

  el.midiChannel.addEventListener('change', () => {
    kbdController.releaseAll();
    state.channel = Number(el.midiChannel.value) || 1;
    savePrefs();
    setActionStatus(`MIDI Channel -> ${state.channel}`);
  });

  el.chkFollowKnobs.addEventListener('change', () => {
    state.followKnobs = el.chkFollowKnobs.checked;
    savePrefs();
    setActionStatus(
      state.followKnobs ? 'Follow Knobs ON (listening for SNDP SysEx)' : 'Follow Knobs OFF',
      state.followKnobs ? 'ok' : ''
    );
  });

  el.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));
    savePrefs();
  });

  el.hwNameInput.addEventListener('input', () => {
    state.patch.name = el.hwNameInput.value;
    writeNameToBytes(state.patch.bytes, state.patch.name || 'Init');
    markScratchChanged();
  });

  el.btnResend.addEventListener('click', () => sendPatchToEditBuffer(state.patch, state.origin.label));

  el.btnStoreOrigin.addEventListener('click', () => {
    if (!isWritableOrigin()) return;
    storeScratchToRam(state.origin.bank, state.origin.patchNum, state.patch.name);
  });
  el.btnStoreTo.addEventListener('click', () => openStoreToDialogAsync());

  el.storeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const bank = Number(el.storeBankSelect.value) || 0;
    const patchNum = Number(el.storePatchSelect.value) || 0;
    const writeToSynth = el.storeAlsoSynth ? el.storeAlsoSynth.checked : true;
    state.alsoStoreToSynth = writeToSynth;
    savePrefs();
    const ok = await storeScratchToRam(bank, patchNum, el.storeNameInput.value, { writeToSynth });
    closeStoreToDialog(ok);
  });
  el.storeAlsoSynth?.addEventListener('change', () => {
    if (el.btnStoreSubmit) {
      el.btnStoreSubmit.textContent = el.storeAlsoSynth.checked ? 'Store Patch' : 'Save in Group';
    }
  });
  el.btnStoreCancel.addEventListener('click', () => closeStoreToDialog(false));
  el.storeDialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeStoreToDialog(false);
  });

  el.btnFetchFrom.addEventListener('click', () => {
    el.fetchBankSelect.value = String(isWritableOrigin() ? state.origin.bank : 0);
    el.fetchPatchSelect.value = String(isWritableOrigin() ? state.origin.patchNum : 0);
    el.fetchDialog.showModal();
  });
  el.btnFetchClose.addEventListener('click', () => el.fetchDialog.close());
  el.btnFetchConfirm.addEventListener('click', async () => {
    const bank = Number(el.fetchBankSelect.value) || 0;
    const patchNum = Number(el.fetchPatchSelect.value) || 0;
    el.fetchDialog.close();
    if (!(await guardUnsavedChanges(`fetch ${formatSlotCode(bank, patchNum)}`))) return;
    fetchPatchFromHardware(bank, patchNum);
  });
  el.btnFetchEditBuf.addEventListener('click', async () => {
    el.fetchDialog.close();
    if (!(await guardUnsavedChanges('fetch Edit Buffer'))) return;
    fetchEditBufferFromHardware();
  });
  el.btnFetchSelectOnly.addEventListener('click', () => {
    const bank = Number(el.fetchBankSelect.value) || 0;
    const patchNum = Number(el.fetchPatchSelect.value) || 0;
    if (!ensureMidiOut()) return;
    const msgs = encodeBankAndProgramChange(state.channel, bank, patchNum);
    sendRawMidi(msgs[0], `Bank Select CC32 = ${BANK_LETTERS[bank]}`);
    sendRawMidi(msgs[1], `Program Change -> ${formatSlotCode(bank, patchNum)}`);
    setActionStatus(`Selected ${formatSlotCode(bank, patchNum)} on Blofeld (Scratch unchanged)`, 'ok');
  });

  el.btnCompareScratch.addEventListener('click', toggleCompareOriginal);

  el.btnRevertScratch.addEventListener('click', () => {
    if (!state.scratchDirty) return;
    state.comparingOriginal = false;
    paramControls.clearStash();
    state.patch = clonePatch(state.cleanPatch);
    state.scratchDirty = false;
    editThrottle.clear();
    persistScratchNow();
    refreshAllControls();
    renderBankSidebar();
    if (state.midiOut) sendPatchToEditBuffer(state.patch, state.origin.label, { quiet: true });
    setActionStatus(`Reverted Scratch to ${state.origin.label}`, 'ok');
  });

  // 1-Osc Solo Mode
  el.btnOneOscMode.addEventListener('click', () => {
    if (state.comparingOriginal) return;
    for (const key of ['osc2level', 'noiselevel']) {
      onUserParamChange(key, 0, true);
    }
    setActionStatus('1-Osc Mode: muted Osc 2 & Noise', 'ok');
  });

  el.btnInitSaw.addEventListener('click', () => applyTemplate('saw', 'Init Saw'));
  el.btnInitWt.addEventListener('click', () => applyTemplate('wavetable', 'Init Wavetable'));
  el.btnInitPad.addEventListener('click', () => applyTemplate('pad', 'Init Pad'));
  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportCurrentPatchSysEx);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', (e) => {
    importSingleOrBankSyx(e.target.files?.[0]);
    e.target.value = '';
  });

  // Sidebar bank controls
  groupSidebar.bind();

  el.ramGroupSelect.addEventListener('change', async () => {
    const prevId = state.workingBank.groupId;
    const nextGroup = getGroupInfo(el.ramGroupSelect.value);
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
  el.storeGroupForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const targetGroupId = Number(el.storeGroupRangeSelect.value);
    el.storeGroupDialog.close();
    sendWholeGroupToHardware(targetGroupId);
  });
  el.btnStoreGroupCancel.addEventListener('click', () => el.storeGroupDialog.close());

  el.btnFetchBank.addEventListener('click', () => fetchWholeGroupFromHardware());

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
    if (!(await guardUnsavedChanges(`paste "${state.copiedSlot.name}" into Scratch`))) return;
    loadIntoScratch(state.copiedSlot.patch, {
      ...state.origin,
      label: `Pasted · ${state.copiedSlot.name}`,
    });
    setActionStatus(`Pasted "${state.copiedSlot.name}" into Scratch`, 'ok');
  });

  groupFileIO.bind();
  archiveBrowser.bind();

  el.btnCopySysex.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el.sysexHexPreview.textContent);
      setActionStatus('Copied 392-byte SysEx hex to clipboard', 'ok');
    } catch {
      setActionStatus('Clipboard copy unavailable', 'error');
    }
  });
  el.btnClearLog.addEventListener('click', () => {
    el.midiLog.innerHTML = '';
  });

  document.querySelectorAll('.deep-tab').forEach((btn) => {
    btn.addEventListener('click', () => openDeepDiveTab(btn.dataset.tab));
  });
}

// ==================== BOOTSTRAP ====================
async function boot() {
  if (!window.name) window.name = 'webmidi-editor-blofeld';
  populateStaticSelects();
  paramControls.build();
  buildModMatrix();
  buildModifiers();
  buildArpStepGrid();

  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();

  const prefs = loadPrefs();
  if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
  if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
  if (typeof prefs.kbdBaseNote === 'number' && prefs.kbdBaseNote >= 24 && prefs.kbdBaseNote <= 72) {
    state.kbdBaseNote = prefs.kbdBaseNote;
  }
  if (typeof prefs.followKnobs === 'boolean') state.followKnobs = prefs.followKnobs;
  if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;
  if (typeof prefs.alsoStoreToSynth === 'boolean') state.alsoStoreToSynth = prefs.alsoStoreToSynth;

  el.midiChannel.value = String(state.channel);
  el.chkKbdPlay.checked = state.kbdPlay;
  el.chkFollowKnobs.checked = state.followKnobs;
  el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
  el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));

  const savedScratch = loadScratchState();
  if (savedScratch) {
    state.patch = savedScratch.patch;
    state.cleanPatch = savedScratch.cleanPatch;
    state.origin = savedScratch.origin;
    state.scratchDirty = savedScratch.dirty;
  } else {
    const addr0 = slotToHardwareAddress(state.workingBank.groupId, 0);
    const s0 = state.workingBank.slots[0];
    const name0 = s0.name || s0.patch.name;
    state.patch = clonePatch(s0.patch);
    state.cleanPatch = clonePatch(s0.patch);
    state.origin = {
      kind: 'ram',
      bank: addr0.bank,
      patchNum: addr0.patchNum,
      label: name0 ? `${addr0.code} · ${name0}` : addr0.code,
    };
    state.scratchDirty = false;
  }

  refreshAllControls();
  renderBankSidebar();
  bindEvents();
  kbdController.updateDisplay();
  midiHost.init();
  await groupFileIO.restoreHandle();
  renderBankSidebar();
}

boot();
