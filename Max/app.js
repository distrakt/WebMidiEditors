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
  origin: { kind: 'ram', slot: 80, label: 'RAM #80 · Init Saw' },
  scratchDirty: false,
  comparingOriginal: false,

  // 19-slot RAM bank (80–98; #99 reserved for live scratchpad)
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
const stashedParamEdits = new Map(); // paramId -> user's edited value (for grey-green reclaim)
let kbdController = null;
let promptUnsaved = null;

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
  bankNameInput: document.getElementById('bank-name-input'),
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
  btnStoreCancel: document.getElementById('btn-store-cancel'),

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

const logMidi = createMidiLogger(el.midiLog, { maxEntries: 150, compactLongThreshold: 40 });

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
    opt1.textContent = `RAM #${s}`;
    el.storeSlotSelect.appendChild(opt1);

    const opt2 = document.createElement('option');
    opt2.value = String(s);
    opt2.textContent = `RAM #${s}`;
    el.browserDestSlot.appendChild(opt2);
  }

  const ramGroup = document.createElement('optgroup');
  ramGroup.label = 'RAM (80–99)';
  for (let p = 80; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = p === SCRATCH_RAM_SLOT ? '99 — RAM (Live Scratch)' : `${p} — RAM`;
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

function getContainerForParam(p) {
  if (p.section === 'oscillator' && p.group === 'waves') {
    const sub = p.type === 'toggle' ? 'waves-toggles' : 'waves-sliders';
    return document.querySelector(`[data-section="oscillator"][data-group="${sub}"]`);
  }
  return document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`);
}

function formatParamDisplay(p, val) {
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val).padStart(2, '0');
}

function updateParamBadge(p, badgeEl, displayedVal) {
  if (!badgeEl) return;
  const cleanVal = state.cleanPatch?.[p.id];
  if (state.comparingOriginal) {
    const edited = state.patch?.[p.id] !== cleanVal;
    badgeEl.classList.remove('modified');
    badgeEl.classList.toggle('reverted', edited);
    badgeEl.title = edited ? 'Viewing original value (Compare mode)' : '';
    return;
  }
  const isDiff = displayedVal !== cleanVal;
  const hasStash = !isDiff && stashedParamEdits.has(p.id);
  badgeEl.classList.toggle('modified', isDiff);
  badgeEl.classList.toggle('reverted', hasStash);
  if (isDiff) {
    badgeEl.title = `Modified (orig ${formatParamDisplay(p, cleanVal)}) — click badge to revert`;
  } else if (hasStash) {
    badgeEl.title = `At original — click badge to reclaim edit (${formatParamDisplay(p, stashedParamEdits.get(p.id))})`;
  } else {
    badgeEl.title = '';
  }
}

function toggleParamAB(paramId) {
  if (state.comparingOriginal) return;
  const p = PARAM_BY_ID.get(paramId);
  if (!p) return;
  const cleanVal = state.cleanPatch[paramId];
  const curVal = state.patch[paramId];

  if (curVal !== cleanVal) {
    stashedParamEdits.set(paramId, curVal);
    onUserParamChange(paramId, cleanVal, true, { keepStash: true });
    setActionStatus(`${p.shortName}: original (${formatParamDisplay(p, cleanVal)}) — click badge to reclaim`);
  } else if (stashedParamEdits.has(paramId)) {
    const reclaimed = stashedParamEdits.get(paramId);
    stashedParamEdits.delete(paramId);
    onUserParamChange(paramId, reclaimed, true, { keepStash: false });
    setActionStatus(`${p.shortName}: reclaimed edit (${formatParamDisplay(p, reclaimed)})`);
  }
}

function wireParamBadge(badgeEl, paramId) {
  if (!badgeEl) return;
  badgeEl.addEventListener('click', (e) => {
    if (!badgeEl.classList.contains('modified') && !badgeEl.classList.contains('reverted')) return;
    e.preventDefault();
    e.stopPropagation();
    toggleParamAB(paramId);
  });
}

function buildParameterControls() {
  const defaultPatch = createBasicSound('saw');

  for (const p of PARAMETERS) {
    const container = getContainerForParam(p);
    if (!container) continue;

    const numStr = `#${String(p.id).padStart(2, '0')}`;

    if (p.type === 'slider') {
      const row = document.createElement('div');
      row.className = 'param-slider-row';
      row.title = `${numStr} ${p.name}${p.hint ? ' — ' + p.hint : ''} (Double-click to reset)`;

      const labelRow = document.createElement('div');
      labelRow.className = 'param-label-row';

      const nameSpan = document.createElement('label');
      nameSpan.className = 'param-name';
      nameSpan.htmlFor = `param-${p.id}`;
      nameSpan.innerHTML = `<span class="param-num">${numStr}</span><span>${p.shortName}</span>`;
      const badgeEl = nameSpan.querySelector('.param-num');
      wireParamBadge(badgeEl, p.id);

      const valSpan = document.createElement('span');
      valSpan.className = 'param-value';

      labelRow.append(nameSpan, valSpan);

      const input = document.createElement('input');
      input.type = 'range';
      input.className = 'max-slider';
      input.id = `param-${p.id}`;
      input.min = String(p.min);
      input.max = String(p.max);
      input.step = '1';

      const syncSlider = (val) => {
        input.value = String(val);
        const pct = p.max === p.min ? 0 : ((val - p.min) / (p.max - p.min)) * 100;
        input.style.setProperty('--pct', `${pct}%`);
        valSpan.textContent = formatParamDisplay(p, val);
        updateParamBadge(p, badgeEl, val);
      };

      input.addEventListener('input', () => onUserParamChange(p.id, Number(input.value), false));
      input.addEventListener('change', () => onUserParamChange(p.id, Number(input.value), true));
      input.addEventListener('dblclick', () => onUserParamChange(p.id, defaultPatch[p.id], true));

      row.append(labelRow, input);
      container.appendChild(row);
      controlUpdaters.set(p.id, syncSlider);
    } else if (p.type === 'toggle') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toggle-btn';
      btn.id = `param-${p.id}`;
      btn.title = `${numStr} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;
      btn.innerHTML = `
        <span class="toggle-left">
          <span class="param-num">${numStr}</span>
          <span>${p.shortName}</span>
        </span>
        <span class="toggle-led" aria-hidden="true"></span>
      `;
      const badgeEl = btn.querySelector('.param-num');
      wireParamBadge(badgeEl, p.id);
      const syncToggle = (val) => {
        btn.setAttribute('aria-pressed', val ? 'true' : 'false');
        updateParamBadge(p, badgeEl, val);
      };
      btn.addEventListener('click', () => onUserParamChange(p.id, state.patch[p.id] ? 0 : 1, true));
      container.appendChild(btn);
      controlUpdaters.set(p.id, syncToggle);
    } else if (p.type === 'segmented') {
      const row = document.createElement('div');
      row.className = 'param-segmented-row';
      row.title = `${numStr} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'param-name';
      nameSpan.innerHTML = `<span class="param-num">${numStr}</span><span>${p.shortName}</span>`;
      const badgeEl = nameSpan.querySelector('.param-num');
      wireParamBadge(badgeEl, p.id);

      const group = document.createElement('div');
      group.className = 'segmented-control';
      group.setAttribute('role', 'group');

      const buttons = p.options.map((label, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.textContent = label;
        b.addEventListener('click', () => onUserParamChange(p.id, idx, true));
        group.appendChild(b);
        return b;
      });

      const syncSeg = (val) => {
        buttons.forEach((b, idx) => b.setAttribute('aria-pressed', idx === val ? 'true' : 'false'));
        updateParamBadge(p, badgeEl, val);
      };

      row.append(nameSpan, group);
      container.appendChild(row);
      controlUpdaters.set(p.id, syncSeg);
    }
  }
}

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
    el.ledPresetType.textContent = 'RAM';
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
    el.btnStoreOrigin.classList.remove('hidden');
    el.storeOriginLabel.textContent = `Store to #${o.slot}`;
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
  const activePatch = displayedPatch();
  for (const p of PARAMETERS) {
    const updater = controlUpdaters.get(p.id);
    if (updater) updater(activePatch[p.id]);
  }
  updateAllEnvelopePreviews();
  updateOriginDisplay();
}

function isScratchModified() {
  if (state.patchName !== state.cleanPatchName) return true;
  return PARAMETERS.some((p) => state.patch[p.id] !== state.cleanPatch[p.id]);
}

function loadIntoScratch(params, origin, { sendToSynth = true, patchName = '' } = {}) {
  state.comparingOriginal = false;
  stashedParamEdits.clear();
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
  if (!keepStash) stashedParamEdits.delete(paramId);
  const val = clampParam(paramId, rawVal);
  const changed = state.patch[paramId] !== val;
  state.patch[paramId] = val;

  const updater = controlUpdaters.get(paramId);
  if (updater) updater(val);
  updateAllEnvelopePreviews();
  updateSysExPreview();

  if (changed) {
    state.scratchDirty = isScratchModified();
    updateOriginDisplay();
    persistScratch();
  }

  // Always live: send CC silently when MIDI Out is connected
  if (state.midiOut && (changed || isFinal)) {
    scheduleCCSend(paramId, val, isFinal);
  }
}

// ==================== UNSAVED CHANGES GUARD ====================
async function guardUnsavedChanges(nextActionLabel) {
  if (!state.scratchDirty) return true;

  const writable = isWritableOrigin();
  const choice = await promptUnsaved({
    originLabel: state.origin.label,
    writableOriginLabel: writable ? `#${state.origin.slot}` : null,
    nextActionLabel,
  });

  if (choice === 'cancel') return false;
  if (choice === 'discard') return true;
  if (choice === 'store-origin' && writable) {
    storeScratchToSlot(state.origin.slot, state.patchName);
    return true;
  }
  if (choice === 'store-as') {
    const stored = await openStoreToDialogAsync();
    return stored;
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
  if (!sendRawMidi(sysex, `Live Scratch Dump -> RAM #${SCRATCH_RAM_SLOT} (${label})`)) return false;
  setTimeout(() => {
    if (!state.midiOut) return;
    sendRawMidi(encodeProgramChange(state.channel, SCRATCH_RAM_SLOT), `Program Change -> #${SCRATCH_RAM_SLOT} (activate Scratch)`);
  }, 55);
  ccThrottle.clear();
  return true;
}

/**
 * Store current scratch buffer into a writable user RAM slot (80–98):
 * updates the local bank slot AND sends SysEx + Program Change to MAX if connected.
 */
function storeScratchToSlot(slotNum, customName = null) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return false;
  const slot = state.workingBank.slots[slotNum];
  slot.params = cloneParams(state.patch);
  if (customName !== null) {
    slot.name = customName.trim();
  }
  slot.empty = false;

  let sentHw = false;
  if (state.midiOut) {
    const sysex = encodeSoundDumpSysEx(slotNum, state.patch);
    if (sendRawMidi(sysex, `Store Patch -> RAM #${slotNum} "${slot.name || 'Untitled'}"`)) {
      sentHw = true;
      setTimeout(() => {
        if (!state.midiOut) return;
        sendRawMidi(encodeProgramChange(state.channel, slotNum), `Program Change -> #${slotNum}`);
      }, 55);
    }
  }
  slot.synced = sentHw;

  const label = slot.name ? `RAM #${slotNum} · ${slot.name}` : `RAM #${slotNum}`;
  state.comparingOriginal = false;
  stashedParamEdits.clear();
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
      ? `Stored "${slot.name || '#' + slotNum}" to bank & MAX RAM #${slotNum}`
      : `Stored "${slot.name || '#' + slotNum}" to local bank #${slotNum} (offline)`,
    'ok'
  );
  return true;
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
            label: existingName ? `RAM #${pStr} · ${existingName}` : `${srcLabel} RAM #${pStr}`,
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
  ccThrottle.clear();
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
      '<strong>Web MIDI API not available in this browser.</strong> Open this page in <strong>Chrome, Edge, or Opera</strong> over <code>localhost</code> or HTTPS to connect to your Sequential Circuits MAX.'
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
    setActionStatus(`Imported ${countPopulatedSlots(importedBank)} patches from ${file.name} into RAM bank`, 'ok');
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

async function selectBankSlot(slotNum, { skipConfirm = false, sendToSynth = true } = {}) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return;
  if (!skipConfirm && !(await guardUnsavedChanges(`load RAM #${slotNum}`))) return;

  const slot = state.workingBank.slots[slotNum];
  const label = slot.name ? `RAM #${slotNum} · ${slot.name}` : `RAM #${slotNum}`;
  loadIntoScratch(slot.params, { kind: 'ram', slot: slotNum, label }, { sendToSynth, patchName: slot.name || '' });
  setActionStatus(`Loaded ${label} into Scratch`);
}

function beginInlineSlotRename(slotNum, rowEl) {
  const slot = state.workingBank.slots[slotNum];
  const nameEl = rowEl.querySelector('.slot-name');
  if (!nameEl) return;

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'slot-name-input';
  input.maxLength = 40;
  input.value = slot.name || '';
  input.placeholder = `Patch #${slotNum}`;
  nameEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (commit) => {
    if (finished) return;
    finished = true;
    if (commit) {
      const trimmed = input.value.trim();
      if (trimmed !== slot.name) {
        slot.name = trimmed;
        if (trimmed) slot.empty = false;
        markBankModified(true);
        if (isWritableOrigin() && state.origin.slot === slotNum) {
          state.origin.label = trimmed ? `RAM #${slotNum} · ${trimmed}` : `RAM #${slotNum}`;
          if (!state.scratchDirty) {
            state.patchName = trimmed;
            state.cleanPatchName = trimmed;
          }
          persistScratch();
          updateOriginDisplay();
        }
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

function swapBankSlots(fromSlot, toSlot) {
  if (fromSlot === toSlot) return;
  const tmp = state.workingBank.slots[fromSlot];
  state.workingBank.slots[fromSlot] = state.workingBank.slots[toSlot];
  state.workingBank.slots[toSlot] = tmp;
  state.workingBank.slots[fromSlot].synced = false;
  state.workingBank.slots[toSlot].synced = false;
  markBankModified(true);
  renderBankSidebar();
  setActionStatus(`Swapped RAM #${fromSlot} <-> #${toSlot}`, 'ok');
}

function renderBankSidebar() {
  const bank = state.workingBank;
  if (!bank) return;

  el.bankNameInput.value = bank.name || '';
  el.bankSlotCount.textContent = `${countPopulatedSlots(bank)} / ${RAM_SLOT_COUNT}`;
  el.archiveCount.textContent = String(state.archives.length);
  updateBankFileStatus();
  el.btnPasteSlot.disabled = !state.copiedSlot;

  for (const opt of el.storeSlotSelect.options) {
    const num = Number(opt.value);
    const s = bank.slots[num];
    opt.textContent = s.name ? `RAM #${num} · ${s.name}` : `RAM #${num}${s.empty ? ' (empty)' : ''}`;
  }
  for (const opt of el.browserDestSlot.options) {
    const num = Number(opt.value);
    const s = bank.slots[num];
    opt.textContent = s.name ? `RAM #${num} (${s.name})` : `RAM #${num}`;
  }

  let dragSourceSlot = null;
  const activeSlot = isWritableOrigin() ? state.origin.slot : null;
  el.bankSlotList.innerHTML = '';

  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const slot = bank.slots[s];
    const row = document.createElement('div');
    const isActive = activeSlot === s;
    row.className = `bank-slot-row${isActive ? ' active' : ''}${slot.empty ? ' empty' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    row.draggable = true;
    row.title = `Slot #${s} — click to load into Scratch, double-click to rename, drag to swap`;

    const numEl = document.createElement('span');
    numEl.className = 'slot-num';
    numEl.textContent = String(s);

    const nameEl = document.createElement('span');
    nameEl.className = 'slot-name';
    nameEl.textContent = slot.name || (slot.empty ? '— empty —' : `Patch #${s}`);

    const metaEl = document.createElement('span');
    metaEl.className = 'slot-meta';

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'slot-rename-btn';
    renameBtn.title = `Rename slot #${s}`;
    renameBtn.textContent = '✎';
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      beginInlineSlotRename(s, row);
    });

    const dotEl = document.createElement('span');
    dotEl.className = `slot-dot${slot.synced ? ' synced' : slot.empty ? '' : ' modified'}`;
    dotEl.title = slot.synced ? 'Synced with MAX' : slot.empty ? 'Empty slot' : 'Stored locally (not yet sent to MAX)';

    metaEl.append(renameBtn, dotEl);
    row.append(numEl, nameEl, metaEl);

    row.addEventListener('click', () => selectBankSlot(s));
    row.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      beginInlineSlotRename(s, row);
    });
    row.addEventListener('dragstart', (e) => {
      dragSourceSlot = s;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(s));
    });
    row.addEventListener('dragover', (e) => { e.preventDefault(); row.classList.add('drag-over'); });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const from = dragSourceSlot ?? Number(e.dataTransfer.getData('text/plain'));
      if (from >= RAM_SLOT_MIN && from <= RAM_SLOT_MAX) swapBankSlots(from, s);
    });

    el.bankSlotList.appendChild(row);
  }
}

function setBankProgress(visible, pct = 0, text = '') {
  el.bankProgress.classList.toggle('hidden', !visible);
  el.bankProgressBar.style.width = `${pct}%`;
  el.bankProgressText.textContent = text;
}

async function sendWholeBankToMax() {
  if (state.bankTransferActive) return;
  if (!ensureMidiOut()) return;

  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnSendBank.disabled = true;
  el.btnFetchBank.disabled = true;

  try {
    for (let i = 0; i < RAM_SLOT_COUNT; i++) {
      if (state.bankTransferCancel) break;
      const slotNum = RAM_SLOT_MIN + i;
      const slot = state.workingBank.slots[slotNum];
      state.midiOut.send(encodeSoundDumpSysEx(slotNum, slot.params));
      slot.synced = true;
      const pct = Math.round(((i + 1) / RAM_SLOT_COUNT) * 100);
      setBankProgress(true, pct, `Storing RAM #${slotNum} (${i + 1}/${RAM_SLOT_COUNT})…`);
      await new Promise((r) => setTimeout(r, 45));
    }

    // Re-activate current scratch patch in #99 so MAX continues sounding like Scratch
    sendScratchToMaxLive(state.patch, state.origin.label);
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    logMidi('tx', 'Stored 19-slot RAM bank (80–98) to MAX');
    setActionStatus('Stored all 19 RAM patches (80–98) to MAX', 'ok');
  } catch (err) {
    logMidi('err', `Bank store error: ${err.message}`);
    setActionStatus(`Bank store failed: ${err.message}`, 'error');
  } finally {
    state.bankTransferActive = false;
    el.btnSendBank.disabled = false;
    el.btnFetchBank.disabled = false;
    setTimeout(() => setBankProgress(false), 700);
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

async function fetchWholeBankFromMax() {
  if (state.bankTransferActive) {
    state.bankTransferCancel = true;
    return;
  }
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (MAX MIDI OUT) to Fetch Group', 'error');
    return;
  }

  state.bankTransferActive = true;
  state.bankTransferCancel = false;
  el.btnSendBank.disabled = true;
  el.btnFetchBank.textContent = 'Cancel';

  let fetchedCount = 0;
  try {
    for (let i = 0; i < RAM_SLOT_COUNT; i++) {
      if (state.bankTransferCancel) break;
      const slotNum = RAM_SLOT_MIN + i;
      const pct = Math.round(((i + 1) / RAM_SLOT_COUNT) * 100);
      setBankProgress(true, pct, `Fetching RAM #${slotNum} (${i + 1}/${RAM_SLOT_COUNT})…`);

      const decoded = await requestSingleSlotAsync(slotNum, 1200);
      if (decoded) {
        fetchedCount++;
        const slot = state.workingBank.slots[slotNum];
        slot.params = cloneParams(decoded.patch);
        slot.empty = false;
        slot.synced = true;
        if (!slot.name) slot.name = `MAX #${slotNum}`;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    if (fetchedCount > 0) {
      markBankModified(true);
      renderBankSidebar();
      setActionStatus(
        state.bankTransferCancel
          ? `Fetch canceled (${fetchedCount} slots loaded)`
          : `Fetched ${fetchedCount}/${RAM_SLOT_COUNT} RAM slots (80–98) from MAX`,
        'ok'
      );
    } else {
      setActionStatus('No SysEx responses received — check MAX MIDI OUT -> MIDI In', 'error');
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

async function openBankFromFileObject(file, handle = null) {
  if (!file) return;
  try {
    if (/\.syx$/i.test(file.name)) {
      const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
      if (patches.length === 0) {
        setActionStatus('No valid MAX/Six-Trak SysEx patches found in file', 'error');
        return;
      }
      const bank = bankFromSysExPatches(patches, file.name.replace(/\.syx$/i, ''));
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
  const suggestedName = `${sanitizeFilename(state.workingBank.name)}.maxbank.json`;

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

function exportWholeBankSyx() {
  const bytes = encodeBankSysEx(state.workingBank);
  const filename = `${sanitizeFilename(state.workingBank.name)}-ram-80-98.syx`;
  triggerDownload(filename, bytes, 'application/octet-stream');
  setActionStatus(`Exported 19-slot SysEx group (${bytes.length} bytes) -> ${filename}`, 'ok');
}

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
async function openStashDialog() {
  if (!(await guardUnsavedChanges('archive this group'))) return;
  const today = todayDateString();
  const currentName = (state.workingBank.name || 'MAX Group').trim();
  el.stashArchiveName.value = /^\d{4}-\d{2}-\d{2}/.test(currentName) ? currentName : `${today} ${currentName}`;
  el.stashNextName.value = `${today} MAX Group`;
  el.stashDialog.showModal();
  el.stashArchiveName.focus();
  el.stashArchiveName.select();
}

async function confirmStashAndNew(e) {
  e.preventDefault();
  const archiveName = el.stashArchiveName.value.trim() || `${todayDateString()} MAX Group`;
  const nextName = el.stashNextName.value.trim() || `${todayDateString()} MAX Group`;
  const shouldDownload = el.chkStashDownload.checked;

  const { snapshot, archives } = addBankToArchive(state.workingBank, archiveName);
  state.archives = archives;
  el.stashDialog.close();

  if (shouldDownload) {
    const jsonText = serializeBankJson(snapshot);
    const filename = `${sanitizeFilename(archiveName)}.maxbank.json`;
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

  loadBankIntoWorkspace(createEmptyBank(nextName), null, '');
  setActionStatus(`Archived "${archiveName}" & started fresh group`, 'ok');
}

function getAllBrowserBanks() {
  const archived = state.archives.map((b) => ({ ...b, _source: 'archive' }));
  const external = state.sessionRefBanks.map((b) => ({ ...b, _source: 'file' }));
  return [...external, ...archived];
}

function openBankBrowserDialog() {
  const defDest = isWritableOrigin() ? state.origin.slot : RAM_SLOT_MIN;
  el.browserDestSlot.value = String(defDest);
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
      btn.querySelector('.b-meta').textContent = `${badge} · ${countPopulatedSlots(b)}/${RAM_SLOT_COUNT} patches`;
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
  el.browserSelectedMeta.textContent = `${countPopulatedSlots(selected)}/${RAM_SLOT_COUNT} populated`;
  el.btnBrowserLoadWhole.disabled = false;
  el.btnBrowserDelete.disabled = selected._source !== 'archive';

  const destSlot = Number(el.browserDestSlot.value) || RAM_SLOT_MIN;

  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const slot = selected.slots[s];
    const row = document.createElement('div');
    row.className = `browser-patch-row${slot.empty ? ' empty' : ''}`;

    const num = document.createElement('span');
    num.className = 'slot-num';
    num.textContent = String(s);

    const name = document.createElement('span');
    name.className = 'slot-name';
    name.textContent = slot.name || (slot.empty ? '— empty —' : `Patch #${s}`);

    const btnAudition = document.createElement('button');
    btnAudition.type = 'button';
    btnAudition.className = 'btn btn-mini';
    btnAudition.textContent = '♪ Audition';
    btnAudition.title = 'Send directly to MAX reserved live scratchpad (#99) without altering your working bank';
    btnAudition.addEventListener('click', () => {
      if (!ensureMidiOut()) return;
      sendScratchToMaxLive(slot.params, `${slot.name || '#' + s} (Audition)`);
      setActionStatus(`Auditioning "${slot.name || '#' + s}" on MAX (#99)`, 'ok');
    });

    const btnPull = document.createElement('button');
    btnPull.type = 'button';
    btnPull.className = 'btn btn-mini btn-secondary';
    btnPull.textContent = `Pull → #${destSlot}`;
    btnPull.addEventListener('click', () => {
      const targetNum = Number(el.browserDestSlot.value) || RAM_SLOT_MIN;
      const target = state.workingBank.slots[targetNum];
      target.params = cloneParams(slot.params);
      target.name = slot.name || `Pulled #${s}`;
      target.empty = false;
      target.synced = false;
      markBankModified(true);
      renderBankSidebar();
      setActionStatus(`Pulled "${target.name}" into group slot #${targetNum}`, 'ok');
      for (let next = targetNum + 1; next <= RAM_SLOT_MAX; next++) {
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
        setActionStatus('No valid MAX/Six-Trak SysEx patches found in file', 'error');
        return;
      }
      bank = bankFromSysExPatches(patches, file.name);
    } else {
      bank = parseBankJson(await file.text());
    }
    bank.id = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    state.sessionRefBanks.unshift(bank);
    state.selectedBrowserBankId = bank.id;
    renderBankBrowser();
    setActionStatus(`Opened reference group "${bank.name}"`, 'ok');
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

  el.patchNameInput.addEventListener('input', () => {
    const val = el.patchNameInput.value.slice(0, 40);
    if (state.patchName !== val) {
      state.patchName = val;
      state.scratchDirty = isScratchModified();
      updateOriginDisplay();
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
    storeScratchToSlot(slotNum, name);
    finishStoreDialog(true);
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
  el.bankNameInput.addEventListener('input', () => {
    state.workingBank.name = el.bankNameInput.value;
    markBankModified(true);
  });
  el.btnSendBank.addEventListener('click', sendWholeBankToMax);
  el.btnFetchBank.addEventListener('click', fetchWholeBankFromMax);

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

  el.btnClearSlot.addEventListener('click', () => {
    const targetNum = isWritableOrigin() ? state.origin.slot : RAM_SLOT_MIN;
    if (!confirm(`Clear sidebar bank slot RAM #${targetNum} to empty?`)) return;
    state.workingBank.slots[targetNum] = createEmptySlot(targetNum, false);
    markBankModified(true);
    renderBankSidebar();
    setActionStatus(`Cleared bank slot RAM #${targetNum}`);
  });

  el.btnBankOpen.addEventListener('click', openBankFromDisk);
  el.fileOpenBank.addEventListener('change', (e) => { openBankFromFileObject(e.target.files?.[0], null); e.target.value = ''; });
  el.btnBankSave.addEventListener('click', () => saveBankToDisk(false));
  el.btnBankSaveAs.addEventListener('click', () => saveBankToDisk(true));
  el.btnBankExportSyx.addEventListener('click', exportWholeBankSyx);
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
    if (!(await guardUnsavedChanges(`load bank "${selected.name}"`))) return;
    if (state.fileDirty && !confirm(`Replace your current working bank ("${state.workingBank.name}") with "${selected.name}"?`)) return;
    loadBankIntoWorkspace(parseBankJson(serializeBankJson(selected)), null, '');
    el.bankBrowserDialog.close();
    setActionStatus(`Loaded bank "${selected.name}" into workspace`, 'ok');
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
  buildParameterControls();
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
      label: s80.name ? `RAM #${RAM_SLOT_MIN} · ${s80.name}` : `RAM #${RAM_SLOT_MIN}`,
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
