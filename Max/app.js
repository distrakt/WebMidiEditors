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
  todayDateString,
  cloneParams,
  createEmptySlot,
  createEmptyBank,
  countPopulatedSlots,
  loadWorkingBank,
  saveWorkingBank,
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

// ==================== APPLICATION STATE ====================
const STORAGE_KEY = 'sci-max-midi-editor-v1';

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 3, // MAX defaults to Basic Channel 3 on power-up
  preset: 80, // 0..99
  ramSlot: 80, // 80..99 (writable RAM target)
  sendEveryChange: false,
  kbdPlay: true,
  kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
  sidebarOpen: true,
  enabledMidiOutIds: new Set(),
  pendingFetchTimer: null,
  pendingFetchPreset: null,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,
  auditionActive: false,
  patch: createBasicSound('saw'),

  // 20-slot RAM bank (80–99) state
  workingBank: null,
  archives: [],
  sessionRefBanks: [], // External disk files opened read-only in Borrow browser
  selectedBrowserBankId: null,
  activeFileHandle: null,
  activeFileName: '',
  fileDirty: false,
  copiedSlot: null,
  slotRevertSnapshot: null,
};

// Right-to-left 4-row chromatic keyboard scale (40 semitones: '/' lowest -> '1' highest)
const KBD_SCALE = '/;p0.lo9,ki8mju7nhy6bgt5vfr4cde3xsw2zaq1';
const CHAR_TO_SEMITONE = new Map(Array.from(KBD_SCALE, (ch, idx) => [ch, idx]));
const CODE_TO_CHAR = {
  Slash: '/',
  Semicolon: ';',
  Period: '.',
  Comma: ',',
  Digit0: '0',
  Digit1: '1',
  Digit2: '2',
  Digit3: '3',
  Digit4: '4',
  Digit5: '5',
  Digit6: '6',
  Digit7: '7',
  Digit8: '8',
  Digit9: '9',
  KeyA: 'a',
  KeyB: 'b',
  KeyC: 'c',
  KeyD: 'd',
  KeyE: 'e',
  KeyF: 'f',
  KeyG: 'g',
  KeyH: 'h',
  KeyI: 'i',
  KeyJ: 'j',
  KeyK: 'k',
  KeyL: 'l',
  KeyM: 'm',
  KeyN: 'n',
  KeyO: 'o',
  KeyP: 'p',
  KeyQ: 'q',
  KeyR: 'r',
  KeyS: 's',
  KeyT: 't',
  KeyU: 'u',
  KeyV: 'v',
  KeyW: 'w',
  KeyX: 'x',
  KeyY: 'y',
  KeyZ: 'z',
};
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// Tracks currently held computer keys -> { note, channel } to prevent stuck notes
const activeKbdNotes = new Map();

// Map paramId -> UI updater function
const controlUpdaters = new Map();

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

  ledPresetNum: document.getElementById('led-preset-num'),
  ledPresetType: document.getElementById('led-preset-type'),
  presetSelect: document.getElementById('preset-select'),
  ramSlotGroup: document.getElementById('ram-slot-group'),
  ramSlotSelect: document.getElementById('ram-slot-select'),
  btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
  workspaceLayout: document.getElementById('workspace-layout'),

  // Bank sidebar elements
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
  btnRevertSlot: document.getElementById('btn-revert-slot'),
  btnClearSlot: document.getElementById('btn-clear-slot'),
  btnBankOpen: document.getElementById('btn-bank-open'),
  btnBankSave: document.getElementById('btn-bank-save'),
  btnBankSaveAs: document.getElementById('btn-bank-save-as'),
  btnBankExportSyx: document.getElementById('btn-bank-export-syx'),
  btnStashNew: document.getElementById('btn-stash-new'),
  btnOpenArchive: document.getElementById('btn-open-archive'),
  archiveCount: document.getElementById('archive-count'),
  fileOpenBank: document.getElementById('file-open-bank'),

  // Archive & Borrow browser dialog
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

  // Stash & Start New dialog
  stashDialog: document.getElementById('stash-dialog'),
  stashForm: document.getElementById('stash-form'),
  stashArchiveName: document.getElementById('stash-archive-name'),
  stashNextName: document.getElementById('stash-next-name'),
  chkStashDownload: document.getElementById('chk-stash-download'),
  btnStashCancel: document.getElementById('btn-stash-cancel'),

  btnFetch: document.getElementById('btn-fetch'),
  btnSelectMax: document.getElementById('btn-select-max'),
  chkSendEvery: document.getElementById('chk-send-every'),
  btnSend: document.getElementById('btn-send'),

  btnPushCcs: document.getElementById('btn-push-ccs'),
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

  envSvgOsc: document.getElementById('env-svg-osc'),
  envSvgFilter: document.getElementById('env-svg-filter'),
  envSvgAmp: document.getElementById('env-svg-amp'),

  sysexSlotLabel: document.getElementById('sysex-slot-label'),
  sysexHexPreview: document.getElementById('sysex-hex-preview'),
  btnCopySysex: document.getElementById('btn-copy-sysex'),
  btnClearLog: document.getElementById('btn-clear-log'),
  midiLog: document.getElementById('midi-log'),
};

// ==================== PERSISTENCE ====================
function loadPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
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
        preset: state.preset,
        ramSlot: state.ramSlot,
        sendEveryChange: state.sendEveryChange,
        kbdPlay: state.kbdPlay,
        kbdBaseNote: state.kbdBaseNote,
        sidebarOpen: state.sidebarOpen,
      })
    );
  } catch {
    // Ignore storage errors in private mode
  }
}

// ==================== STATUS & LOGGING ====================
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

function logMidi(dir, summary, bytes = null) {
  const now = new Date();
  const ts = now.toTimeString().slice(0, 8) + '.' + String(now.getMilliseconds()).padStart(3, '0');
  const row = document.createElement('div');
  row.className = `log-entry ${dir}`;
  const hexPart = bytes ? ` [${toHex(bytes)}]` : '';
  row.innerHTML = `<span class="ts">${ts}</span><span class="dir">${dir.toUpperCase()}</span><span></span>`;
  row.lastElementChild.textContent = `${summary}${hexPart}`;
  el.midiLog.appendChild(row);
  while (el.midiLog.children.length > 150) {
    el.midiLog.removeChild(el.midiLog.firstChild);
  }
  el.midiLog.scrollTop = el.midiLog.scrollHeight;
}

// ==================== UI CONSTRUCTION ====================
function populateStaticSelects() {
  // MIDI Channels 1..16
  for (let ch = 1; ch <= 16; ch++) {
    const opt = document.createElement('option');
    opt.value = String(ch);
    opt.textContent = ch === 3 ? '3 (def)' : String(ch);
    el.midiChannel.appendChild(opt);
  }

  // Presets 00..99 (ROM 00–79, RAM 80–99)
  const ramGroup = document.createElement('optgroup');
  ramGroup.label = 'RAM Slots (80–99) — Writable';
  for (let p = 80; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `${String(p).padStart(2, '0')} — RAM`;
    ramGroup.appendChild(opt);
  }
  el.presetSelect.appendChild(ramGroup);

  const romGroup = document.createElement('optgroup');
  romGroup.label = 'ROM Factory Presets (00–79) — Read-Only';
  for (let p = 0; p <= 79; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `${String(p).padStart(2, '0')} — ROM`;
    romGroup.appendChild(opt);
  }
  el.presetSelect.appendChild(romGroup);

  // RAM Dump Slots 80..99 (toolbar + borrow dialog)
  for (let p = 80; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `RAM #${p}`;
    el.ramSlotSelect.appendChild(opt);

    const opt2 = document.createElement('option');
    opt2.value = String(p);
    opt2.textContent = `RAM #${p}`;
    el.browserDestSlot.appendChild(opt2);
  }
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

function buildParameterControls() {
  const defaultPatch = createBasicSound('saw');

  for (const p of PARAMETERS) {
    const container = getContainerForParam(p);
    if (!container) {
      console.warn('No container for parameter', p);
      continue;
    }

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

      const valSpan = document.createElement('span');
      valSpan.className = 'param-value';
      valSpan.id = `val-${p.id}`;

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
      };

      input.addEventListener('input', () => {
        onUserParamChange(p.id, Number(input.value), false);
      });

      input.addEventListener('change', () => {
        onUserParamChange(p.id, Number(input.value), true);
      });

      input.addEventListener('dblclick', () => {
        onUserParamChange(p.id, defaultPatch[p.id], true);
      });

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

      const syncToggle = (val) => {
        btn.setAttribute('aria-pressed', val ? 'true' : 'false');
      };

      btn.addEventListener('click', () => {
        const next = state.patch[p.id] ? 0 : 1;
        onUserParamChange(p.id, next, true);
      });

      container.appendChild(btn);
      controlUpdaters.set(p.id, syncToggle);
    } else if (p.type === 'segmented') {
      const row = document.createElement('div');
      row.className = 'param-segmented-row';
      row.title = `${numStr} ${p.name}${p.hint ? ' — ' + p.hint : ''}`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'param-name';
      nameSpan.innerHTML = `<span class="param-num">${numStr}</span><span>${p.shortName}</span>`;

      const group = document.createElement('div');
      group.className = 'segmented-control';
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', p.name);

      const buttons = p.options.map((label, idx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'seg-btn';
        b.textContent = label;
        b.dataset.value = String(idx);
        b.addEventListener('click', () => {
          onUserParamChange(p.id, idx, true);
        });
        group.appendChild(b);
        return b;
      });

      const syncSeg = (val) => {
        buttons.forEach((b, idx) => {
          b.setAttribute('aria-pressed', idx === val ? 'true' : 'false');
        });
      };

      row.append(nameSpan, group);
      container.appendChild(row);
      controlUpdaters.set(p.id, syncSeg);
    }
  }
}

// ==================== ENVELOPE SVG PREVIEWS ====================
function renderEnvelopeSvg(svgEl, a, d, s, r, color, inverted = false) {
  const w = 180;
  const h = 44;
  const padX = 6;
  const padY = 5;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const segW = innerW / 4;
  const ax = padX + (a / 15) * segW + 2;
  const dx = ax + (d / 15) * segW + 4;
  const sx = dx + segW * 0.85;
  const rx = Math.min(w - padX, sx + (r / 15) * segW + 3);

  const yLevel = (norm) => {
    const n = inverted ? 1 - norm : norm;
    return padY + (1 - n) * innerH;
  };

  const baseY = yLevel(0);
  const peakY = yLevel(1);
  const susY = yLevel(s / 15);

  const pathD = `M ${padX} ${baseY} L ${ax} ${peakY} L ${dx} ${susY} L ${sx} ${susY} L ${rx} ${baseY}`;
  const fillD = `${pathD} L ${padX} ${baseY} Z`;

  svgEl.innerHTML = `
    <path d="${fillD}" fill="${color}" fill-opacity="0.16" />
    <path d="${pathD}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
  `;
}

function updateAllEnvelopePreviews() {
  const p = state.patch;
  renderEnvelopeSvg(el.envSvgOsc, p[8], p[9], p[10], p[11], '#f05a3e', Boolean(p[7]));
  renderEnvelopeSvg(el.envSvgFilter, p[25], p[26], p[27], p[28], '#48b8f0', Boolean(p[24]));
  renderEnvelopeSvg(el.envSvgAmp, p[32], p[33], p[34], p[35], '#2fd67b', false);
}

// ==================== PATCH & DISPLAY SYNC ====================
function updatePresetDisplay() {
  const p = state.preset;
  const isRam = p >= 80;
  el.ledPresetNum.textContent = String(p).padStart(2, '0');
  el.ledPresetType.textContent = isRam ? 'RAM' : 'ROM';
  el.ledPresetType.className = `led-badge ${isRam ? 'ram' : 'rom'}`;
  el.presetSelect.value = String(p);
  el.ramSlotSelect.value = String(state.ramSlot);
  el.ramSlotGroup.classList.toggle('rom-active', !isRam);
  el.sysexSlotLabel.textContent = String(state.ramSlot);
  updateSysExPreview();
}

function updateSysExPreview() {
  const sysex = encodeSoundDumpSysEx(state.ramSlot, state.patch);
  el.sysexHexPreview.textContent = toHex(sysex);
}

function syncAllControlsFromPatch() {
  for (const p of PARAMETERS) {
    const updater = controlUpdaters.get(p.id);
    if (updater) updater(state.patch[p.id]);
  }
  updateAllEnvelopePreviews();
  updateSysExPreview();
}

function onUserParamChange(paramId, rawVal, isFinal) {
  const val = clampParam(paramId, rawVal);
  const changed = state.patch[paramId] !== val;
  state.patch[paramId] = val;

  const updater = controlUpdaters.get(paramId);
  if (updater) updater(val);
  updateAllEnvelopePreviews();
  updateSysExPreview();

  if (changed && state.preset >= RAM_SLOT_MIN) {
    commitPatchToWorkingSlot(state.preset);
  }

  if (state.sendEveryChange && (changed || isFinal)) {
    scheduleCCSend(paramId, val, isFinal);
  }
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
  const msg = encodeParamCC(state.channel, paramId, value);
  sendRawMidi(msg, `CC #${paramId} ${p.shortName} = ${value}`);
}

/**
 * Throttled CC transmission so dragging a slider feels instant
 * without flooding MAX's 1984 31.25kbps MIDI input buffer.
 */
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

async function pushParamsAsCCs(params, label = 'MAX Scratchpad') {
  if (!ensureMidiOut()) return false;
  ensureMaxMidiEnabled();
  setActionStatus(`Pushing 35 CCs -> ${label}…`);
  for (const p of PARAMETERS) {
    const msg = encodeParamCC(state.channel, p.id, params[p.id] ?? 0);
    state.midiOut.send(msg);
    // Pace at ~10ms per CC so MAX Z80 never drops messages
    await new Promise((r) => setTimeout(r, 10));
  }
  logMidi('tx', `Pushed all 35 parameter CCs (${label}) on Ch ${state.channel}`);
  setActionStatus(`Auditioning ${label} (Ch ${state.channel})`, 'ok');
  return true;
}

async function pushAllCCs() {
  await pushParamsAsCCs(state.patch, 'MAX Scratchpad');
}

function sendPatchSysEx() {
  if (!ensureMidiOut()) return;
  const slot = state.ramSlot; // always 80..99
  const sysex = encodeSoundDumpSysEx(slot, state.patch);
  if (!sendRawMidi(sysex, `SysEx Sound Dump -> RAM #${slot} (37 bytes)`)) return;

  // Per Manual p.13, MAX stores the dump in RAM 80–99; send Program Change so MAX loads it to Scratchpad
  setTimeout(() => {
    if (!state.midiOut) return;
    const pc = encodeProgramChange(state.channel, slot);
    sendRawMidi(pc, `Program Change -> #${slot} (load RAM slot into Scratchpad)`);
  }, 55);

  // Sync the sent patch into our local working bank slot and mark synced
  const targetSlot = state.workingBank.slots[slot];
  targetSlot.params = cloneParams(state.patch);
  targetSlot.empty = false;
  targetSlot.synced = true;
  if (!targetSlot.name && state.preset < RAM_SLOT_MIN) {
    targetSlot.name = `From ROM #${String(state.preset).padStart(2, '0')}`;
  }
  markBankModified(true);
  renderBankSidebar();
  recordRevertSnapshot(slot);

  // Clear CC cache so subsequent slider tweaks always transmit cleanly
  ccThrottle.clear();
  setActionStatus(`Sent SysEx patch to RAM #${slot} & selected #${slot}`, 'ok');
}

function fetchPresetFromMax() {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (connected to MAX MIDI OUT) to Fetch', 'error');
    return;
  }

  if (state.pendingFetchTimer) {
    clearTimeout(state.pendingFetchTimer);
    state.pendingFetchTimer = null;
  }

  const target = state.preset;
  state.pendingFetchPreset = target;
  const req = encodeSoundDumpRequest(target);
  if (!sendRawMidi(req, `SysEx Dump Request -> Preset #${String(target).padStart(2, '0')}`)) return;

  setActionStatus(`Waiting for Preset #${String(target).padStart(2, '0')} from MAX…`);

  state.pendingFetchTimer = setTimeout(() => {
    state.pendingFetchTimer = null;
    state.pendingFetchPreset = null;
    setActionStatus(
      `No SysEx reply for #${String(target).padStart(2, '0')} — verify MAX MIDI OUT -> MIDI In`,
      'error'
    );
    logMidi('err', `Timed out waiting for Sound Dump #${String(target).padStart(2, '0')}`);
  }, 2500);
}

// ==================== MIDI RECEIVE ====================
function handleMidiMessage(event) {
  const data = event.data;
  if (!data || data.length === 0) return;

  // Ignore Real-Time Clock / Active Sensing spam
  if (data[0] >= 0xF8) return;

  // SysEx message
  if (data[0] === 0xF0) {
    const decoded = decodeSoundDumpSysEx(data);
    if (decoded) {
      const srcLabel = decoded.deviceId === 0x05 ? 'Six-Trak' : 'MAX';
      logMidi(
        'rx',
        `Received ${srcLabel} Sound Dump #${String(decoded.preset).padStart(2, '0')} (${data.length} bytes)`,
        data
      );

      // If a sequential Fetch Bank operation is awaiting this reply, hand it over
      if (state.bankFetchResolver) {
        state.bankFetchResolver(decoded);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
        state.pendingFetchPreset = null;
      }

      state.patch = decoded.patch;
      state.preset = decoded.preset;
      if (decoded.preset >= RAM_SLOT_MIN) {
        state.ramSlot = decoded.preset;
        const slot = state.workingBank.slots[decoded.preset];
        slot.params = cloneParams(decoded.patch);
        slot.empty = false;
        slot.synced = true;
        if (!slot.name) slot.name = `${srcLabel} #${decoded.preset}`;
        markBankModified(true);
        recordRevertSnapshot(decoded.preset);
        renderBankSidebar();
      }
      ccThrottle.clear();
      updatePresetDisplay();
      syncAllControlsFromPatch();
      savePrefs();
      setActionStatus(
        `Loaded Preset #${String(decoded.preset).padStart(2, '0')} from ${srcLabel}`,
        'ok'
      );
      return;
    }

    logMidi('rx', `SysEx (${data.length} bytes)`, data);
    return;
  }

  // Program Change from MAX front panel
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

  // MIDI In
  el.midiIn.innerHTML = '<option value="">— No MIDI In —</option>';
  for (const input of inputs) {
    const opt = document.createElement('option');
    opt.value = input.id;
    opt.textContent = input.name || `MIDI Input (${input.id})`;
    el.midiIn.appendChild(opt);
  }

  // MIDI Out
  el.midiOut.innerHTML = '<option value="">— No MIDI Out —</option>';
  for (const output of outputs) {
    const opt = document.createElement('option');
    opt.value = output.id;
    opt.textContent = output.name || `MIDI Output (${output.id})`;
    el.midiOut.appendChild(opt);
  }

  // Restore previous or saved port by id then by name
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

  if (inputs.length === 0 && outputs.length === 0) {
    setMidiStatus('No MIDI devices found', 'warn');
  } else if (state.midiOut && state.midiIn) {
    setMidiStatus('MIDI In & Out ready', 'ok');
  } else if (state.midiOut) {
    setMidiStatus('MIDI Out ready', 'ok');
  } else {
    setMidiStatus(`${inputs.length} in / ${outputs.length} out`, 'warn');
  }
}

function selectMidiIn(id, shouldSave = true) {
  if (state.midiIn) {
    state.midiIn.onmidimessage = null;
  }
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
      '<strong>Web MIDI API not available in this browser.</strong> Open this page in <strong>Chrome, Edge, or Opera</strong> over <code>localhost</code> or HTTPS to connect to your Sequential Circuits MAX. You can still edit parameters and import/export <code>.syx</code> files offline.'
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
      `<strong>Web MIDI SysEx access was blocked (${err.message}).</strong> Make sure you allowed MIDI + SysEx permissions and are serving this page over <code>http://localhost</code> or HTTPS.`
    );
    logMidi('err', `requestMIDIAccess({ sysex: true }) failed: ${err.message}`);
  }
}

// ==================== AUDITION, RANDOMIZE & SYX FILE I/O ====================
function noteOnC4() {
  if (state.auditionActive || !ensureMidiOut()) return;
  state.auditionActive = true;
  el.btnTestNote.classList.add('active');
  const status = 0x90 | (state.channel - 1);
  sendRawMidi([status, 60, 0x64], `Note On C4 (60) Ch ${state.channel}`);
}

function noteOffC4() {
  if (!state.auditionActive) return;
  state.auditionActive = false;
  el.btnTestNote.classList.remove('active');
  if (!state.midiOut) return;
  const status = 0x90 | (state.channel - 1);
  sendRawMidi([status, 60, 0x00], `Note Off C4 (60) Ch ${state.channel}`);
}

// ==================== COMPUTER KEYBOARD MIDI PLAY ====================
function midiNoteName(note) {
  const oct = Math.floor(note / 12) - 1;
  return `${NOTE_NAMES[note % 12]}${oct}`;
}

function updateKbdDisplay() {
  el.kbdOctLabel.textContent = midiNoteName(state.kbdBaseNote);
  el.kbdToggleLabel.classList.toggle('playing', activeKbdNotes.size > 0);
}

function shiftKbdOctave(deltaOctaves) {
  const next = Math.max(24, Math.min(72, state.kbdBaseNote + deltaOctaves * 12));
  if (next === state.kbdBaseNote) return;
  state.kbdBaseNote = next;
  updateKbdDisplay();
  savePrefs();
  const topNote = Math.min(127, next + KBD_SCALE.length - 1);
  setActionStatus(`Keyboard range: ${midiNoteName(next)} – ${midiNoteName(topNote)}`);
}

function releaseAllKbdNotes(sendPanicCC = false) {
  for (const [, entry] of activeKbdNotes) {
    if (state.midiOut) {
      const status = 0x90 | (entry.channel - 1);
      sendRawMidi([status, entry.note, 0x00], `Note Off ${midiNoteName(entry.note)} (${entry.note}) Ch ${entry.channel}`);
    }
  }
  activeKbdNotes.clear();
  if (sendPanicCC && state.midiOut) {
    const ccStatus = 0xB0 | (state.channel - 1);
    sendRawMidi([ccStatus, 0x7B, 0x00], `All Notes Off (Ch ${state.channel})`);
  }
  updateKbdDisplay();
}

function isTypingElement(target) {
  if (!target || target === document.body) return false;
  const tag = target.tagName;
  if (tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (target.type || '').toLowerCase();
    return type !== 'range' && type !== 'checkbox' && type !== 'button' && type !== 'radio';
  }
  return Boolean(target.isContentEditable);
}

function getSemitoneFromKeyEvent(e) {
  const keyChar = (e.key || '').toLowerCase();
  if (CHAR_TO_SEMITONE.has(keyChar)) {
    return CHAR_TO_SEMITONE.get(keyChar);
  }
  // Fallback to physical US key code (handles Shift/CapsLock altering punctuation)
  const mappedChar = CODE_TO_CHAR[e.code];
  if (mappedChar !== undefined && CHAR_TO_SEMITONE.has(mappedChar)) {
    return CHAR_TO_SEMITONE.get(mappedChar);
  }
  return null;
}

function handleKbdKeyDown(e) {
  if (!state.kbdPlay) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.repeat) return;
  if (isTypingElement(document.activeElement)) return;
  if (el.stashDialog.open) return;

  if (e.key === 'Escape') {
    if (el.bankBrowserDialog.open) return; // Let Escape close modal dialog naturally
    releaseAllKbdNotes(true);
    setActionStatus('All Notes Off');
    return;
  }

  if (e.key === '[' || e.code === 'BracketLeft') {
    e.preventDefault();
    shiftKbdOctave(-1);
    return;
  }
  if (e.key === ']' || e.code === 'BracketRight') {
    e.preventDefault();
    shiftKbdOctave(1);
    return;
  }

  const semitone = getSemitoneFromKeyEvent(e);
  if (semitone === null) return;

  e.preventDefault();
  const keyId = e.code || (e.key || '').toLowerCase();
  if (activeKbdNotes.has(keyId)) return;

  if (!ensureMidiOut()) return;

  const note = Math.max(0, Math.min(127, state.kbdBaseNote + semitone));
  const ch = state.channel;
  activeKbdNotes.set(keyId, { note, channel: ch });

  const status = 0x90 | (ch - 1);
  sendRawMidi([status, note, 0x64], `Note On ${midiNoteName(note)} (${note}) Ch ${ch}`);
  updateKbdDisplay();

  const heldNames = Array.from(activeKbdNotes.values(), (n) => midiNoteName(n.note)).join(' ');
  setActionStatus(`♪ ${heldNames}`);
}

function handleKbdKeyUp(e) {
  const keyId = e.code || (e.key || '').toLowerCase();
  const entry = activeKbdNotes.get(keyId);
  if (!entry) return;

  activeKbdNotes.delete(keyId);
  if (state.midiOut) {
    const status = 0x90 | (entry.channel - 1);
    sendRawMidi([status, entry.note, 0x00], `Note Off ${midiNoteName(entry.note)} (${entry.note}) Ch ${entry.channel}`);
    const heldNames = Array.from(activeKbdNotes.values(), (n) => midiNoteName(n.note)).join(' ');
    setActionStatus(`♪ ${heldNames}`);
  }
  updateKbdDisplay();
}

function randomizePatch() {
  const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  const p = {};
  for (const param of PARAMETERS) {
    p[param.id] = randInt(param.min, param.max);
  }
  // Keep random patches playable and musical
  p[2] = [12, 24, 24, 36][randInt(0, 3)]; // Octave-aligned coarse pitch
  p[3] = Math.random() < 0.7 ? 0 : randInt(0, 6); // Mostly in tune
  if (!p[12] && !p[13] && !p[14]) p[12] = 1; // At least one waveform on
  p[15] = randInt(8, 55); // Audible pulse width
  p[20] = Math.random() < 0.8 ? randInt(0, 8) : randInt(0, 24); // Mostly oscillator
  p[21] = randInt(32, 120); // Audible cutoff
  p[22] = randInt(0, 48); // Controlled resonance
  p[32] = randInt(0, 7); // Reasonable amp attack
  p[34] = randInt(4, 15); // Audible sustain
  p[35] = randInt(0, 8); // Reasonable release
  p[36] = randInt(11, 15); // Audible volume

  state.patch = p;
  ccThrottle.clear();
  syncAllControlsFromPatch();
  if (state.preset >= RAM_SLOT_MIN) {
    commitPatchToWorkingSlot(state.preset, 'Random');
  }
  setActionStatus('Generated random patch', 'ok');
  if (state.sendEveryChange && state.midiOut) {
    pushAllCCs();
  }
}

function exportSyxFile() {
  const sysex = encodeSoundDumpSysEx(state.ramSlot, state.patch);
  const slotName = state.workingBank.slots[state.ramSlot]?.name;
  const suffix = slotName ? `-${sanitizeFilename(slotName)}` : '';
  const filename = `sci-max-patch-${String(state.ramSlot).padStart(2, '0')}${suffix}.syx`;
  triggerDownload(filename, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${filename}`, 'ok');
}

async function importSyxFile(file) {
  if (!file) return;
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
  state.patch = decoded.patch;
  state.preset = decoded.preset;
  if (decoded.preset >= RAM_SLOT_MIN) {
    state.ramSlot = decoded.preset;
    const baseName = file.name.replace(/\.syx$/i, '').slice(0, 32);
    commitPatchToWorkingSlot(decoded.preset, baseName);
    recordRevertSnapshot(decoded.preset);
  }
  ccThrottle.clear();
  updatePresetDisplay();
  syncAllControlsFromPatch();
  setActionStatus(`Imported ${file.name} (Preset #${String(decoded.preset).padStart(2, '0')})`, 'ok');
  if (state.sendEveryChange && state.midiOut) {
    pushAllCCs();
  }
}

// ==================== 20-SLOT RAM BANK MANAGER ====================
function markBankModified(isDirtyOnDisk = true) {
  saveWorkingBank(state.workingBank);
  if (isDirtyOnDisk) {
    state.fileDirty = true;
  }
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
    pill.title = 'Auto-saved in browser storage; use Save / Save As to back up to your music drive';
  }
}

function updateRevertButtonState() {
  const snap = state.slotRevertSnapshot;
  const canRevert =
    Boolean(snap) &&
    state.preset >= RAM_SLOT_MIN &&
    snap.slotNum === state.preset &&
    (snap.name !== state.workingBank.slots[state.preset].name ||
      PARAMETERS.some((p) => snap.params[p.id] !== state.workingBank.slots[state.preset].params[p.id]));
  el.btnRevertSlot.disabled = !canRevert;
}

function recordRevertSnapshot(slotNum) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) {
    state.slotRevertSnapshot = null;
    updateRevertButtonState();
    return;
  }
  const slot = state.workingBank.slots[slotNum];
  state.slotRevertSnapshot = {
    slotNum,
    name: slot.name,
    empty: slot.empty,
    params: cloneParams(slot.params),
  };
  updateRevertButtonState();
}

function commitPatchToWorkingSlot(slotNum, defaultNameIfEmpty = '') {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return;
  const slot = state.workingBank.slots[slotNum];
  slot.params = cloneParams(state.patch);
  if (slot.empty && !slot.name && defaultNameIfEmpty) {
    slot.name = defaultNameIfEmpty;
  }
  slot.empty = false;
  slot.synced = false;
  markBankModified(true);
  updateRevertButtonState();
  renderBankSidebar();
}

function selectBankSlot(slotNum, { syncToHardware = true } = {}) {
  if (slotNum < RAM_SLOT_MIN || slotNum > RAM_SLOT_MAX) return;
  const slot = state.workingBank.slots[slotNum];
  state.preset = slotNum;
  state.ramSlot = slotNum;
  state.patch = cloneParams(slot.params);
  ccThrottle.clear();
  recordRevertSnapshot(slotNum);
  updatePresetDisplay();
  syncAllControlsFromPatch();
  renderBankSidebar();
  savePrefs();

  const displayName = slot.name || (slot.empty ? '(empty)' : `Patch #${slotNum}`);
  setActionStatus(`Slot #${slotNum}: ${displayName}`);

  if (syncToHardware && state.sendEveryChange && state.midiOut) {
    if (slot.synced) {
      ensureMaxMidiEnabled();
      const pc = encodeProgramChange(state.channel, slotNum);
      sendRawMidi(pc, `Program Change -> #${slotNum} (${displayName})`);
    } else if (!slot.empty) {
      pushParamsAsCCs(state.patch, `Slot #${slotNum}`);
    }
  }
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
        updateRevertButtonState();
      }
    }
    renderBankSidebar();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(false);
    }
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
  selectBankSlot(toSlot, { syncToHardware: false });
  setActionStatus(`Swapped RAM #${fromSlot} <-> #${toSlot}`, 'ok');
}

function renderBankSidebar() {
  const bank = state.workingBank;
  if (!bank) return;

  el.bankNameInput.value = bank.name || '';
  el.bankSlotCount.textContent = `${countPopulatedSlots(bank)} / ${RAM_SLOT_COUNT}`;
  el.archiveCount.textContent = String(state.archives.length);
  updateBankFileStatus();
  updateRevertButtonState();
  el.btnPasteSlot.disabled = !state.copiedSlot;

  // Keep preset/RAM dropdown labels in sync with custom patch names
  for (const opt of el.presetSelect.options) {
    const num = Number(opt.value);
    if (num >= RAM_SLOT_MIN && num <= RAM_SLOT_MAX) {
      const s = bank.slots[num];
      opt.textContent = s.name ? `${num} — ${s.name}` : `${num} — RAM`;
    }
  }
  for (const opt of el.ramSlotSelect.options) {
    const num = Number(opt.value);
    const s = bank.slots[num];
    opt.textContent = s.name ? `RAM #${num} · ${s.name}` : `RAM #${num}`;
  }
  for (const opt of el.browserDestSlot.options) {
    const num = Number(opt.value);
    const s = bank.slots[num];
    opt.textContent = s.name ? `RAM #${num} (${s.name})` : `RAM #${num}`;
  }

  let dragSourceSlot = null;
  el.bankSlotList.innerHTML = '';

  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const slot = bank.slots[s];
    const row = document.createElement('div');
    const isActive = state.preset === s;
    row.className = `bank-slot-row${isActive ? ' active' : ''}${slot.empty ? ' empty' : ''}`;
    row.dataset.slot = String(s);
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    row.draggable = true;
    row.title = `Slot #${s} — click to edit, double-click to rename, drag to swap`;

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
    dotEl.title = slot.synced
      ? 'Synced with MAX'
      : slot.empty
      ? 'Empty slot'
      : 'Modified locally (not yet sent to MAX)';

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
    row.addEventListener('dragover', (e) => {
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drag-over');
      const from = dragSourceSlot ?? Number(e.dataTransfer.getData('text/plain'));
      if (from >= RAM_SLOT_MIN && from <= RAM_SLOT_MAX) {
        swapBankSlots(from, s);
      }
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
      const sysex = encodeSoundDumpSysEx(slotNum, slot.params);
      state.midiOut.send(sysex);
      slot.synced = true;
      const pct = Math.round(((i + 1) / RAM_SLOT_COUNT) * 100);
      setBankProgress(true, pct, `Sending RAM #${slotNum} (${i + 1}/20)…`);
      // Pace 45 ms per 37-byte SysEx dump so MAX Z80 finishes writing RAM
      await new Promise((r) => setTimeout(r, 45));
    }

    // Select active RAM slot so MAX loads it into Scratchpad
    const activeSlot = state.ramSlot;
    const pc = encodeProgramChange(state.channel, activeSlot);
    state.midiOut.send(pc);

    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    logMidi('tx', `Sent full 20-slot RAM bank (80–99) to MAX & selected #${activeSlot}`);
    setActionStatus(`Uploaded all 20 RAM patches (80–99) to MAX & selected #${activeSlot}`, 'ok');
  } catch (err) {
    logMidi('err', `Bank send error: ${err.message}`);
    setActionStatus(`Bank send failed: ${err.message}`, 'error');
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
    setActionStatus('Select a MIDI In port (MAX MIDI OUT) to Fetch Bank', 'error');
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
      setBankProgress(true, pct, `Fetching RAM #${slotNum} (${i + 1}/20)…`);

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
      if (state.preset >= RAM_SLOT_MIN) {
        state.patch = cloneParams(state.workingBank.slots[state.preset].params);
        recordRevertSnapshot(state.preset);
        syncAllControlsFromPatch();
      }
      renderBankSidebar();
      setActionStatus(
        state.bankTransferCancel
          ? `Fetch canceled (${fetchedCount} slots loaded)`
          : `Fetched ${fetchedCount}/20 RAM slots from MAX`,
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
    el.btnFetchBank.textContent = 'Fetch Bank';
    setTimeout(() => setBankProgress(false), 700);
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

  // Focus first populated RAM slot (or slot 80)
  let firstSlot = RAM_SLOT_MIN;
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    if (!bank.slots[s].empty) {
      firstSlot = s;
      break;
    }
  }
  selectBankSlot(firstSlot, { syncToHardware: false });
}

async function openBankFromFileObject(file, handle = null) {
  if (!file) return;
  try {
    if (/\.syx$/i.test(file.name)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const patches = decodeMultiSysEx(buf);
      if (patches.length === 0) {
        setActionStatus('No valid MAX/Six-Trak SysEx patches found in file', 'error');
        return;
      }
      const baseName = file.name.replace(/\.syx$/i, '');
      const bank = bankFromSysExPatches(patches, baseName);
      loadBankIntoWorkspace(bank, null, '');
      setActionStatus(`Loaded ${countPopulatedSlots(bank)} patches from ${file.name}`, 'ok');
    } else {
      const text = await file.text();
      const bank = parseBankJson(text);
      loadBankIntoWorkspace(bank, handle, handle ? file.name : '');
      setActionStatus(`Opened bank "${bank.name}" from ${file.name}`, 'ok');
    }
  } catch (err) {
    setActionStatus(`Could not open ${file.name}: ${err.message}`, 'error');
  }
}

async function openBankFromDisk() {
  if (supportsFileSystemAccess()) {
    try {
      const { handle, file } = await pickOpenBankFile();
      await openBankFromFileObject(file, /\.syx$/i.test(file.name) ? null : handle);
    } catch (err) {
      if (err.name !== 'AbortError') {
        setActionStatus(`Open failed: ${err.message}`, 'error');
      }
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
      if (!handle) {
        handle = await pickSaveBankFile(suggestedName);
      }
      await writeTextToHandle(handle, jsonText);
      state.activeFileHandle = handle;
      state.activeFileName = handle.name;
      state.fileDirty = false;
      saveRememberedFileHandle(handle);
      updateBankFileStatus();
      setActionStatus(`Saved bank to ${handle.name}`, 'ok');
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
  const filename = `${sanitizeFilename(state.workingBank.name)}-ram-80-99.syx`;
  triggerDownload(filename, bytes, 'application/octet-stream');
  setActionStatus(`Exported 20-slot SysEx bank (${bytes.length} bytes) -> ${filename}`, 'ok');
}

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
function openStashDialog() {
  const today = todayDateString();
  const currentName = (state.workingBank.name || 'MAX Bank').trim();
  const hasDatePrefix = /^\d{4}-\d{2}-\d{2}/.test(currentName);
  el.stashArchiveName.value = hasDatePrefix ? currentName : `${today} ${currentName}`;
  el.stashNextName.value = `${today} Working Bank`;
  el.stashDialog.showModal();
  el.stashArchiveName.focus();
  el.stashArchiveName.select();
}

async function confirmStashAndNew(e) {
  e.preventDefault();
  const archiveName = el.stashArchiveName.value.trim() || `${todayDateString()} MAX Bank`;
  const nextName = el.stashNextName.value.trim() || `${todayDateString()} Working Bank`;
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
        if (err.name !== 'AbortError') {
          triggerDownload(filename, jsonText, 'application/json');
        }
      }
    } else {
      triggerDownload(filename, jsonText, 'application/json');
    }
  }

  const fresh = createEmptyBank(nextName);
  loadBankIntoWorkspace(fresh, null, '');
  setActionStatus(`Archived "${archiveName}" & started fresh 20-slot bank`, 'ok');
}

function getAllBrowserBanks() {
  const archived = state.archives.map((b) => ({ ...b, _source: 'archive' }));
  const external = state.sessionRefBanks.map((b) => ({ ...b, _source: 'file' }));
  return [...external, ...archived];
}

function openBankBrowserDialog() {
  el.browserDestSlot.value = String(state.ramSlot);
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
      '<div class="browser-empty-msg">No archived banks yet.<br/>Use <strong>Stash &amp; New</strong> or click <strong>Open File from Disk…</strong> to inspect any saved <code>.maxbank.json</code> or <code>.syx</code> file.</div>';
  } else {
    for (const b of all) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `browser-bank-item${b.id === state.selectedBrowserBankId ? ' selected' : ''}`;
      const badge = b._source === 'file' ? 'Disk' : b.created || 'Archived';
      const used = countPopulatedSlots(b);
      btn.innerHTML = `<span class="b-name"></span><span class="b-meta"></span>`;
      btn.querySelector('.b-name').textContent = b.name;
      btn.querySelector('.b-meta').textContent = `${badge} · ${used}/20 patches`;
      btn.addEventListener('click', () => {
        state.selectedBrowserBankId = b.id;
        renderBankBrowser();
      });
      el.browserBankList.appendChild(btn);
    }
  }

  const selected = all.find((b) => b.id === state.selectedBrowserBankId) || null;
  el.browserPatchList.innerHTML = '';

  if (!selected) {
    el.browserSelectedTitle.textContent = 'Select a bank';
    el.browserSelectedMeta.textContent = '';
    el.btnBrowserLoadWhole.disabled = true;
    el.btnBrowserDelete.disabled = true;
    el.browserPatchList.innerHTML =
      '<div class="browser-empty-msg">Choose an archived bank on the left, or open any old <code>.maxbank.json</code> / <code>.syx</code> file from your music drive.</div>';
    return;
  }

  el.browserSelectedTitle.textContent = selected.name;
  el.browserSelectedMeta.textContent = `${countPopulatedSlots(selected)}/20 populated`;
  el.btnBrowserLoadWhole.disabled = false;
  el.btnBrowserDelete.disabled = selected._source !== 'archive';

  const destSlot = Number(el.browserDestSlot.value) || state.ramSlot;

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
    btnAudition.title = 'Push CCs to MAX Scratchpad (does not modify your working bank or RAM)';
    btnAudition.addEventListener('click', () => {
      pushParamsAsCCs(slot.params, `${slot.name || '#' + s} (Audition)`);
    });

    const btnPull = document.createElement('button');
    btnPull.type = 'button';
    btnPull.className = 'btn btn-mini btn-secondary';
    btnPull.textContent = `Pull → #${destSlot}`;
    btnPull.title = `Copy this patch into RAM #${destSlot} of your active working bank`;
    btnPull.addEventListener('click', () => {
      const targetNum = Number(el.browserDestSlot.value) || state.ramSlot;
      const target = state.workingBank.slots[targetNum];
      target.params = cloneParams(slot.params);
      target.name = slot.name || `Pulled #${s}`;
      target.empty = false;
      target.synced = false;
      markBankModified(true);
      if (state.preset === targetNum) {
        state.patch = cloneParams(target.params);
        recordRevertSnapshot(targetNum);
        syncAllControlsFromPatch();
      }
      renderBankSidebar();
      setActionStatus(`Pulled "${target.name}" into RAM #${targetNum}`, 'ok');
      // Advance destination slot to next empty slot for fast multi-pulling
      for (let next = targetNum + 1; next <= RAM_SLOT_MAX; next++) {
        if (state.workingBank.slots[next].empty) {
          el.browserDestSlot.value = String(next);
          break;
        }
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
      const buf = new Uint8Array(await file.arrayBuffer());
      const patches = decodeMultiSysEx(buf);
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
    setActionStatus(`Opened reference bank "${bank.name}"`, 'ok');
  } catch (err) {
    setActionStatus(`Could not read ${file.name}: ${err.message}`, 'error');
  }
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  el.midiIn.addEventListener('change', () => {
    selectMidiIn(el.midiIn.value);
    el.midiIn.blur();
  });
  el.midiOut.addEventListener('change', () => {
    selectMidiOut(el.midiOut.value);
    el.midiOut.blur();
  });

  el.midiChannel.addEventListener('change', () => {
    state.channel = Number(el.midiChannel.value);
    el.midiChannel.blur();
    savePrefs();
    setActionStatus(`MIDI Channel set to ${state.channel}`);
  });

  el.btnRefreshMidi.addEventListener('click', () => {
    if (state.midiAccess) {
      populateMidiPorts();
      setActionStatus('Refreshed MIDI ports');
    } else {
      initWebMIDI();
    }
  });

  el.presetSelect.addEventListener('change', () => {
    const nextPreset = Number(el.presetSelect.value);
    el.presetSelect.blur();
    if (nextPreset >= RAM_SLOT_MIN) {
      selectBankSlot(nextPreset, { syncToHardware: false });
      setActionStatus(`Selected RAM #${nextPreset} (click Fetch to read from MAX)`);
    } else {
      state.preset = nextPreset;
      recordRevertSnapshot(-1);
      updatePresetDisplay();
      renderBankSidebar();
      savePrefs();
      setActionStatus(
        `Selected ROM Preset #${String(state.preset).padStart(2, '0')} (read-only; SEND writes to RAM #${state.ramSlot})`
      );
    }
  });

  el.ramSlotSelect.addEventListener('change', () => {
    const nextRam = Number(el.ramSlotSelect.value);
    el.ramSlotSelect.blur();
    if (state.preset >= RAM_SLOT_MIN) {
      selectBankSlot(nextRam, { syncToHardware: false });
    } else {
      state.ramSlot = nextRam;
      updatePresetDisplay();
      savePrefs();
    }
  });

  // Sidebar toggle
  el.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', state.sidebarOpen ? 'true' : 'false');
    savePrefs();
  });

  // Bank name & sync buttons
  el.bankNameInput.addEventListener('input', () => {
    state.workingBank.name = el.bankNameInput.value;
    markBankModified(true);
  });
  el.btnSendBank.addEventListener('click', sendWholeBankToMax);
  el.btnFetchBank.addEventListener('click', fetchWholeBankFromMax);

  // Slot utility buttons (Copy / Paste / Revert / Clear)
  el.btnCopySlot.addEventListener('click', () => {
    const isRam = state.preset >= RAM_SLOT_MIN;
    const srcName = isRam ? state.workingBank.slots[state.preset].name : `ROM #${String(state.preset).padStart(2, '0')}`;
    state.copiedSlot = {
      name: srcName || `Patch #${state.preset}`,
      params: cloneParams(state.patch),
    };
    el.btnPasteSlot.disabled = false;
    setActionStatus(`Copied "${state.copiedSlot.name}"`);
  });

  el.btnPasteSlot.addEventListener('click', () => {
    if (!state.copiedSlot) return;
    const targetNum = state.ramSlot;
    const target = state.workingBank.slots[targetNum];
    target.params = cloneParams(state.copiedSlot.params);
    target.name = state.copiedSlot.name;
    target.empty = false;
    target.synced = false;
    state.preset = targetNum;
    state.patch = cloneParams(target.params);
    markBankModified(true);
    recordRevertSnapshot(targetNum);
    updatePresetDisplay();
    syncAllControlsFromPatch();
    renderBankSidebar();
    setActionStatus(`Pasted "${target.name}" into RAM #${targetNum}`, 'ok');
    if (state.sendEveryChange && state.midiOut) pushAllCCs();
  });

  el.btnRevertSlot.addEventListener('click', () => {
    const snap = state.slotRevertSnapshot;
    if (!snap || snap.slotNum !== state.preset) return;
    const slot = state.workingBank.slots[snap.slotNum];
    slot.name = snap.name;
    slot.empty = snap.empty;
    slot.params = cloneParams(snap.params);
    slot.synced = false;
    state.patch = cloneParams(snap.params);
    markBankModified(true);
    syncAllControlsFromPatch();
    renderBankSidebar();
    setActionStatus(`Reverted RAM #${snap.slotNum}`, 'ok');
    if (state.sendEveryChange && state.midiOut) pushAllCCs();
  });

  el.btnClearSlot.addEventListener('click', () => {
    const targetNum = state.ramSlot;
    state.workingBank.slots[targetNum] = createEmptySlot(targetNum, false);
    markBankModified(true);
    if (state.preset === targetNum) {
      state.patch = cloneParams(state.workingBank.slots[targetNum].params);
      recordRevertSnapshot(targetNum);
      syncAllControlsFromPatch();
    }
    renderBankSidebar();
    setActionStatus(`Cleared RAM #${targetNum}`);
  });

  // Bank file & archive buttons
  el.btnBankOpen.addEventListener('click', openBankFromDisk);
  el.fileOpenBank.addEventListener('change', (e) => {
    openBankFromFileObject(e.target.files?.[0], null);
    e.target.value = '';
  });
  el.btnBankSave.addEventListener('click', () => saveBankToDisk(false));
  el.btnBankSaveAs.addEventListener('click', () => saveBankToDisk(true));
  el.btnBankExportSyx.addEventListener('click', exportWholeBankSyx);
  el.btnStashNew.addEventListener('click', openStashDialog);
  el.btnOpenArchive.addEventListener('click', openBankBrowserDialog);

  // Cmd/Ctrl+S to save working bank to disk
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveBankToDisk(false);
    }
  });

  // Stash dialog events
  el.stashForm.addEventListener('submit', confirmStashAndNew);
  el.btnStashCancel.addEventListener('click', () => el.stashDialog.close());

  // Archive / Borrow dialog events
  el.btnCloseBrowser.addEventListener('click', () => el.bankBrowserDialog.close());
  el.browserDestSlot.addEventListener('change', () => {
    el.browserDestSlot.blur();
    renderBankBrowser();
  });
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
  el.fileBrowserRef.addEventListener('change', (e) => {
    openReferenceBankFile(e.target.files?.[0]);
    e.target.value = '';
  });
  el.btnBrowserLoadWhole.addEventListener('click', () => {
    const selected = getAllBrowserBanks().find((b) => b.id === state.selectedBrowserBankId);
    if (!selected) return;
    if (
      state.fileDirty &&
      !confirm(`Replace your current working bank ("${state.workingBank.name}") with "${selected.name}"?`)
    ) {
      return;
    }
    const copy = parseBankJson(serializeBankJson(selected));
    loadBankIntoWorkspace(copy, null, '');
    el.bankBrowserDialog.close();
    setActionStatus(`Loaded bank "${copy.name}" into workspace`, 'ok');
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

  el.btnFetch.addEventListener('click', fetchPresetFromMax);

  el.btnSelectMax.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    ensureMaxMidiEnabled();
    const pc = encodeProgramChange(state.channel, state.preset);
    if (sendRawMidi(pc, `Program Change -> #${String(state.preset).padStart(2, '0')}`)) {
      setActionStatus(`Selected Preset #${String(state.preset).padStart(2, '0')} on MAX`, 'ok');
    }
  });

  el.chkSendEvery.addEventListener('change', () => {
    state.sendEveryChange = el.chkSendEvery.checked;
    savePrefs();
    if (state.sendEveryChange) {
      if (state.midiOut) ensureMaxMidiEnabled();
      setActionStatus('Live CC mode ON — slider changes transmit immediately', 'ok');
    } else {
      setActionStatus('Live CC mode OFF — use SEND to transmit patch');
    }
  });

  el.btnSend.addEventListener('click', sendPatchSysEx);
  el.btnPushCcs.addEventListener('click', pushAllCCs);

  el.btnEnableMidi.addEventListener('click', () => {
    if (!ensureMidiOut()) return;
    const msg = encodeEnableAllMIDI();
    if (sendRawMidi(msg, 'Enable All MIDI Send/Receives (F0 01 7E F7)')) {
      state.enabledMidiOutIds.add(state.midiOut.id);
      setActionStatus('Sent Enable All MIDI (7E) to MAX', 'ok');
    }
  });

  // Audition C4 (hold or keyboard)
  el.btnTestNote.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    noteOnC4();
  });
  window.addEventListener('pointerup', noteOffC4);
  el.btnTestNote.addEventListener('pointerleave', noteOffC4);
  el.btnTestNote.addEventListener('keydown', (e) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      noteOnC4();
    }
  });
  el.btnTestNote.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') noteOffC4();
  });

  // Computer keyboard MIDI note playing
  el.chkKbdPlay.addEventListener('change', () => {
    state.kbdPlay = el.chkKbdPlay.checked;
    if (!state.kbdPlay) releaseAllKbdNotes(false);
    savePrefs();
    setActionStatus(
      state.kbdPlay
        ? `Keyboard play ON (/ = ${midiNoteName(state.kbdBaseNote)}, [ / ] octave, Esc panic)`
        : 'Keyboard play OFF'
    );
  });
  el.btnOctDown.addEventListener('click', () => shiftKbdOctave(-1));
  el.btnOctUp.addEventListener('click', () => shiftKbdOctave(1));
  window.addEventListener('keydown', handleKbdKeyDown);
  window.addEventListener('keyup', handleKbdKeyUp);
  window.addEventListener('blur', () => releaseAllKbdNotes(false));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAllKbdNotes(false);
  });

  el.btnInitSaw.addEventListener('click', () => {
    state.patch = createBasicSound('saw');
    ccThrottle.clear();
    syncAllControlsFromPatch();
    if (state.preset >= RAM_SLOT_MIN) {
      commitPatchToWorkingSlot(state.preset, 'Init Saw');
    }
    setActionStatus('Loaded Basic Sound #1 (Sawtooth)', 'ok');
    if (state.sendEveryChange && state.midiOut) pushAllCCs();
  });

  el.btnInitPulse.addEventListener('click', () => {
    state.patch = createBasicSound('pulse');
    ccThrottle.clear();
    syncAllControlsFromPatch();
    if (state.preset >= RAM_SLOT_MIN) {
      commitPatchToWorkingSlot(state.preset, 'Init Pulse');
    }
    setActionStatus('Loaded Basic Sound #2 (50% Pulse)', 'ok');
    if (state.sendEveryChange && state.midiOut) pushAllCCs();
  });

  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportSyxFile);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', (e) => {
    importSyxFile(e.target.files?.[0]);
    e.target.value = '';
  });

  el.btnCopySysex.addEventListener('click', async () => {
    const hex = el.sysexHexPreview.textContent;
    try {
      await navigator.clipboard.writeText(hex);
      setActionStatus('Copied 37-byte SysEx hex to clipboard', 'ok');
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
  populateStaticSelects();
  buildParameterControls();

  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();

  const prefs = loadPrefs();
  if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
  if (typeof prefs.preset === 'number' && prefs.preset >= 0 && prefs.preset <= 99) {
    state.preset = prefs.preset;
  }
  if (typeof prefs.ramSlot === 'number' && prefs.ramSlot >= 80 && prefs.ramSlot <= 99) {
    state.ramSlot = prefs.ramSlot;
  }
  state.sendEveryChange = Boolean(prefs.sendEveryChange);
  if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
  if (typeof prefs.kbdBaseNote === 'number' && prefs.kbdBaseNote >= 24 && prefs.kbdBaseNote <= 72) {
    state.kbdBaseNote = prefs.kbdBaseNote;
  }
  if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;

  el.midiChannel.value = String(state.channel);
  el.chkSendEvery.checked = state.sendEveryChange;
  el.chkKbdPlay.checked = state.kbdPlay;
  el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
  el.btnToggleSidebar.setAttribute('aria-pressed', state.sidebarOpen ? 'true' : 'false');
  updateKbdDisplay();

  if (state.preset >= RAM_SLOT_MIN) {
    state.ramSlot = state.preset;
    state.patch = cloneParams(state.workingBank.slots[state.preset].params);
    recordRevertSnapshot(state.preset);
  }

  updatePresetDisplay();
  syncAllControlsFromPatch();
  renderBankSidebar();
  bindEvents();
  initWebMIDI();

  // Restore last opened/saved disk file handle if available
  const savedHandle = await loadRememberedFileHandle();
  if (savedHandle && savedHandle.name) {
    state.activeFileHandle = savedHandle;
    state.activeFileName = savedHandle.name;
    updateBankFileStatus();
  }
}

boot();
