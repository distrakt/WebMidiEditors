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
  enabledMidiOutIds: new Set(),
  pendingFetchTimer: null,
  pendingFetchPreset: null,
  auditionActive: false,
  patch: createBasicSound('saw'),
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

  // RAM Dump Slots 80..99
  for (let p = 80; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = `RAM #${p}`;
    el.ramSlotSelect.appendChild(opt);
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

async function pushAllCCs() {
  if (!ensureMidiOut()) return;
  ensureMaxMidiEnabled();
  setActionStatus('Pushing all 35 CCs to MAX Scratchpad…');
  for (const p of PARAMETERS) {
    const msg = encodeParamCC(state.channel, p.id, state.patch[p.id]);
    state.midiOut.send(msg);
    // Pace at ~10ms per CC so MAX Z80 never drops messages
    await new Promise((r) => setTimeout(r, 10));
  }
  logMidi('tx', `Pushed all 35 parameter CCs on Ch ${state.channel}`);
  setActionStatus(`Pushed all 35 CCs to MAX Scratchpad (Ch ${state.channel})`, 'ok');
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

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
        state.pendingFetchPreset = null;
      }

      state.patch = decoded.patch;
      state.preset = decoded.preset;
      if (decoded.preset >= 80) {
        state.ramSlot = decoded.preset;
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

  if (e.key === 'Escape') {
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
  setActionStatus('Generated random patch', 'ok');
  if (state.sendEveryChange && state.midiOut) {
    pushAllCCs();
  }
}

function exportSyxFile() {
  const sysex = encodeSoundDumpSysEx(state.ramSlot, state.patch);
  const blob = new Blob([sysex], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `sci-max-patch-${String(state.ramSlot).padStart(2, '0')}.syx`;
  a.click();
  URL.revokeObjectURL(url);
  setActionStatus(`Exported ${a.download}`, 'ok');
}

async function importSyxFile(file) {
  if (!file) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  const decoded = decodeSoundDumpSysEx(buf);
  if (!decoded) {
    setActionStatus('Invalid .syx file (expected 37-byte MAX or Six-Trak sound dump)', 'error');
    return;
  }
  state.patch = decoded.patch;
  state.preset = decoded.preset;
  if (decoded.preset >= 80) state.ramSlot = decoded.preset;
  ccThrottle.clear();
  updatePresetDisplay();
  syncAllControlsFromPatch();
  setActionStatus(`Imported ${file.name} (Preset #${String(decoded.preset).padStart(2, '0')})`, 'ok');
  if (state.sendEveryChange && state.midiOut) {
    pushAllCCs();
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
    state.preset = Number(el.presetSelect.value);
    if (state.preset >= 80) {
      state.ramSlot = state.preset;
    }
    el.presetSelect.blur();
    updatePresetDisplay();
    savePrefs();
    const isRam = state.preset >= 80;
    setActionStatus(
      isRam
        ? `Selected RAM Preset #${state.preset} (click Fetch to read from MAX)`
        : `Selected ROM Preset #${String(state.preset).padStart(2, '0')} (read-only; SEND writes to RAM #${state.ramSlot})`
    );
  });

  el.ramSlotSelect.addEventListener('change', () => {
    state.ramSlot = Number(el.ramSlotSelect.value);
    if (state.preset >= 80) {
      state.preset = state.ramSlot;
    }
    el.ramSlotSelect.blur();
    updatePresetDisplay();
    savePrefs();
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
    setActionStatus('Loaded Basic Sound #1 (Sawtooth)', 'ok');
    if (state.sendEveryChange && state.midiOut) pushAllCCs();
  });

  el.btnInitPulse.addEventListener('click', () => {
    state.patch = createBasicSound('pulse');
    ccThrottle.clear();
    syncAllControlsFromPatch();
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
function boot() {
  populateStaticSelects();
  buildParameterControls();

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

  el.midiChannel.value = String(state.channel);
  el.chkSendEvery.checked = state.sendEveryChange;
  el.chkKbdPlay.checked = state.kbdPlay;
  updateKbdDisplay();

  updatePresetDisplay();
  syncAllControlsFromPatch();
  bindEvents();
  initWebMIDI();
}

boot();
