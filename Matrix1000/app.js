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

// ==================== APPLICATION STATE ====================
const STORAGE_KEY = 'oberheim-m1000-editor-prefs-v1';

const state = {
  midiAccess: null,
  midiIn: null,
  midiOut: null,
  channel: 1, // Matrix-1000 defaults to Channel 1 / OMNI
  bank: 0,    // 0..9 (0..1 RAM, 2..9 ROM)
  patchNum: 0,// 0..99 within bank
  activeSlotIdx: 0, // 0..19 within current 20-slot working bank
  sendEveryChange: false,
  kbdPlay: true,
  kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
  sidebarOpen: true,

  pendingFetchTimer: null,
  bankFetchResolver: null,
  bankTransferActive: false,
  bankTransferCancel: false,

  patch: createInitPatch('saw'),

  // 20-slot RAM group bank state
  workingBank: null,
  archives: [],
  sessionRefBanks: [],
  selectedBrowserBankId: null,
  activeFileHandle: null,
  activeFileName: '',
  fileDirty: false,
  copiedSlot: null,
  slotRevertSnapshot: null,
};

// Control updaters keyed by patch byte (8..103) and mod bus (0..9)
const controlUpdaters = new Map();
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
  bankSelect: document.getElementById('bank-select'),
  patchSelect: document.getElementById('patch-select'),
  hwNameInput: document.getElementById('hw-name-input'),

  btnFetch: document.getElementById('btn-fetch'),
  btnSelectHw: document.getElementById('btn-select-hw'),
  chkSendEvery: document.getElementById('chk-send-every'),
  btnSend: document.getElementById('btn-send'),
  btnStoreRam: document.getElementById('btn-store-ram'),

  btnFetchEdit: document.getElementById('btn-fetch-edit'),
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

  // Deep dive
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

  // Monitor
  sysexChecksum: document.getElementById('sysex-checksum'),
  sysexHexPreview: document.getElementById('sysex-hex-preview'),
  btnCopySysex: document.getElementById('btn-copy-sysex'),
  btnClearLog: document.getElementById('btn-clear-log'),
  midiLog: document.getElementById('midi-log'),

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
        bank: state.bank,
        patchNum: state.patchNum,
        activeSlotIdx: state.activeSlotIdx,
        sendEveryChange: state.sendEveryChange,
        kbdPlay: state.kbdPlay,
        kbdBaseNote: state.kbdBaseNote,
        sidebarOpen: state.sidebarOpen,
      })
    );
  } catch {
    // Ignore storage errors
  }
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

function isEditingWorkingGroupSlot() {
  if (state.bank > 1) return false;
  const g = getGroupInfo(state.workingBank.groupId);
  return state.bank === g.bank && state.patchNum >= g.start && state.patchNum < g.start + GROUP_SIZE;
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
    opt.textContent = b <= 1 ? `${b} (RAM)` : `${b} (ROM)`;
    el.bankSelect.appendChild(opt);
  }

  for (let p = 0; p <= 99; p++) {
    const opt = document.createElement('option');
    opt.value = String(p);
    opt.textContent = String(p).padStart(2, '0');
    el.patchSelect.appendChild(opt);
  }

  for (const g of RAM_GROUPS) {
    const opt = document.createElement('option');
    opt.value = String(g.id);
    opt.textContent = g.label;
    el.ramGroupSelect.appendChild(opt);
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

function buildParameterControls() {
  const defaultPatch = createInitPatch('saw');

  for (const p of PARAMETERS) {
    const container = document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`);
    if (!container) {
      console.warn('Missing container for parameter', p);
      continue;
    }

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
      const syncToggle = (val) => btn.setAttribute('aria-pressed', val ? 'true' : 'false');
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

      const btnWrap = document.createElement('div');
      btnWrap.className = 'bitmask-buttons';

      const buttons = p.options.map((optLabel, bitIdx) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'toggle-btn';
        b.innerHTML = `<span>${optLabel}</span><span class="toggle-led" aria-hidden="true"></span>`;
        b.addEventListener('click', () => {
          const cur = state.patch.params[p.byte] ?? 0;
          const next = cur ^ (1 << bitIdx);
          onUserParamChange(p.byte, next, true);
        });
        btnWrap.appendChild(b);
        return b;
      });

      const syncBits = (val) => {
        buttons.forEach((b, bitIdx) => {
          b.setAttribute('aria-pressed', (val & (1 << bitIdx)) ? 'true' : 'false');
        });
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
      };

      sel.addEventListener('change', () => {
        onUserParamChange(p.byte, Number(sel.value), true);
        sel.blur();
      });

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
      const pct = ((mod.amt + 63) / 126) * 100;
      amtSlider.style.setProperty('--pct', `${pct}%`);
      amtVal.textContent = mod.amt > 0 ? `+${mod.amt}` : String(mod.amt);
      const isActive = mod.src > 0 && mod.dst > 0 && mod.amt !== 0;
      row.classList.toggle('active', isActive);
    };

    const emitChange = (isFinal) => {
      const next = {
        src: Number(srcSel.value),
        amt: Number(amtSlider.value),
        dst: Number(dstSel.value),
      };
      onUserModChange(path, next, isFinal);
    };

    srcSel.addEventListener('change', () => {
      emitChange(true);
      srcSel.blur();
    });
    dstSel.addEventListener('change', () => {
      emitChange(true);
      dstSel.blur();
    });
    amtSlider.addEventListener('input', () => emitChange(false));
    amtSlider.addEventListener('change', () => emitChange(true));
    amtSlider.addEventListener('dblclick', () => {
      amtSlider.value = '0';
      emitChange(true);
    });
    clearBtn.addEventListener('click', () => {
      onUserModChange(path, { src: 0, amt: 0, dst: 0 }, true);
    });

    row.append(num, srcSel, amtCell, dstSel, clearBtn);
    el.modMatrixRows.appendChild(row);
    modUpdaters[path] = syncBus;
  }
}

// ==================== ENVELOPE PREVIEWS & DISPLAY SYNC ====================
function updateAllEnvelopes() {
  const p = state.patch.params;
  renderEnvelopeSvg(el.envSvgEnv1, p[51], p[52], p[53], p[54], 63, '#48b8f0');
  renderEnvelopeSvg(el.envSvgEnv2, p[60], p[61], p[62], p[63], 63, '#2fd67b');
  renderEnvelopeSvg(el.envSvgEnv3, p[69], p[70], p[71], p[72], 63, '#ff9f24');
}

function updatePresetDisplay() {
  const isRam = state.bank <= 1;
  el.ledPresetNum.textContent = formatPatch3(state.bank, state.patchNum);
  el.ledPresetType.textContent = isRam ? 'RAM' : 'ROM';
  el.ledPresetType.className = `led-badge ${isRam ? 'ram' : 'rom'}`;
  el.bankSelect.value = String(state.bank);
  el.patchSelect.value = String(state.patchNum);
  if (document.activeElement !== el.hwNameInput) {
    el.hwNameInput.value = state.patch.name || '';
  }
  updateSysExPreview();
}

function updateSysExPreview() {
  const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_EDIT_BUFFER });
  el.sysexChecksum.textContent = sysex[273].toString(16).toUpperCase().padStart(2, '0') + 'H';
  el.sysexHexPreview.textContent = toHex(sysex);
}

function updateModCountBadge() {
  const count = state.patch.mods.filter((m) => m.src > 0 && m.dst > 0 && m.amt !== 0).length;
  el.modActiveCount.textContent = `${count} active mod ${count === 1 ? 'bus' : 'buses'}`;
}

function syncAllControlsFromPatch() {
  for (const p of PARAMETERS) {
    const fn = controlUpdaters.get(p.byte);
    if (fn) fn(state.patch.params[p.byte]);
  }
  state.patch.mods.forEach((m, i) => {
    if (modUpdaters[i]) modUpdaters[i](m);
  });
  if (document.activeElement !== el.hwNameInput) {
    el.hwNameInput.value = state.patch.name || '';
  }
  updateAllEnvelopes();
  updateModCountBadge();
  updateSysExPreview();
}

function onUserParamChange(byteIdx, rawVal, isFinal) {
  const def = PARAM_BY_BYTE.get(byteIdx);
  if (!def) return;
  const val = clampParam(def, rawVal);
  const changed = state.patch.params[byteIdx] !== val;
  state.patch.params[byteIdx] = val;

  const fn = controlUpdaters.get(byteIdx);
  if (fn) fn(val);
  updateAllEnvelopes();
  updateSysExPreview();

  if (changed && isEditingWorkingGroupSlot()) {
    commitPatchToActiveSlot();
  }

  if (state.sendEveryChange && (changed || isFinal)) {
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

  if (changed && isEditingWorkingGroupSlot()) {
    commitPatchToActiveSlot();
  }

  if (state.sendEveryChange && (changed || isFinal)) {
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

function sendPatchToEditBuffer(patchObj = state.patch, label = '') {
  if (!ensureMidiOut()) return false;
  const sysex = encodePatchSysEx(patchObj, { opcode: OPCODE_EDIT_BUFFER });
  const desc = label
    ? `SysEx Edit Buffer (0DH) — ${label}`
    : `SysEx Edit Buffer (0DH) "${patchObj.name || 'UNTITLED'}"`;
  if (!sendRawMidi(sysex, desc)) return false;
  editThrottle.clear();
  setActionStatus(`Sent "${patchObj.name || 'patch'}" to Matrix-1000 Edit Buffer`, 'ok');
  return true;
}

async function storePatchToRam() {
  if (!ensureMidiOut()) return;
  // Determine RAM destination (if currently browsing ROM 2..9, store into active working group slot)
  let targetBank = state.bank;
  let targetNum = state.patchNum;
  if (targetBank > 1) {
    const addr = slotToHardwareAddress(state.workingBank.groupId, state.activeSlotIdx);
    targetBank = addr.bank;
    targetNum = addr.patchNum;
  }

  sendRawMidi(encodeSetBank(targetBank), `Set Bank ${targetBank}`);
  await new Promise((r) => setTimeout(r, 40));

  const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: targetNum });
  const fullStr = formatPatch3(targetBank, targetNum);
  if (!sendRawMidi(sysex, `Store Patch -> RAM #${fullStr} "${state.patch.name || 'UNTITLED'}"`)) return;

  await new Promise((r) => setTimeout(r, 50));
  sendRawMidi(encodeProgramChange(state.channel, targetNum), `Program Change -> #${fullStr}`);

  // Update local working slot if address falls in active 20-slot group
  const g = getGroupInfo(state.workingBank.groupId);
  if (targetBank === g.bank && targetNum >= g.start && targetNum < g.start + GROUP_SIZE) {
    const idx = targetNum - g.start;
    const slot = state.workingBank.slots[idx];
    slot.patch = clonePatch(state.patch);
    slot.name = state.patch.name || slot.name || `Patch ${fullStr}`;
    slot.empty = false;
    slot.synced = true;
    markBankModified(true);
    recordRevertSnapshot(idx);
    renderBankSidebar();
  }

  editThrottle.clear();
  setActionStatus(`Stored "${state.patch.name || 'patch'}" to RAM #${fullStr} (ensure Memory Protect is OFF)`, 'ok');
}

async function selectPatchOnHardware() {
  if (!ensureMidiOut()) return;
  sendRawMidi(encodeSetBank(state.bank), `Set Bank ${state.bank}`);
  await new Promise((r) => setTimeout(r, 35));
  sendRawMidi(encodeProgramChange(state.channel, state.patchNum), `Program Change -> #${formatPatch3(state.bank, state.patchNum)}`);
  setActionStatus(`Selected #${formatPatch3(state.bank, state.patchNum)} on Matrix-1000`, 'ok');
}

async function fetchPatchFromHardware() {
  if (!ensureMidiOut()) return;
  if (!state.midiIn) {
    setActionStatus('Select a MIDI In port (Matrix-1000 MIDI OUT) to Fetch', 'error');
    return;
  }
  if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);

  const fullStr = formatPatch3(state.bank, state.patchNum);
  sendRawMidi(encodeSetBank(state.bank), `Set Bank ${state.bank}`);
  await new Promise((r) => setTimeout(r, 40));
  sendRawMidi(encodeRequestPatch(state.patchNum), `Request Patch #${fullStr}`);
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
  if (data[0] >= 0xF8) return; // Ignore clock/active sensing

  if (data[0] === 0xF0) {
    const decoded = decodePatchSysEx(data);
    if (decoded) {
      const cksumNote = decoded.checksumOk ? '' : ' [checksum mismatch]';
      const label = decoded.isEditBuffer
        ? `Edit Buffer "${decoded.patch.name}"${cksumNote}`
        : `Patch #${formatPatch3(state.bank, decoded.patchNum)} "${decoded.patch.name}"${cksumNote}`;
      logMidi('rx', `Received ${label}`, data);

      if (state.bankFetchResolver) {
        state.bankFetchResolver(decoded);
        return;
      }

      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }

      state.patch = decoded.patch;
      if (!decoded.isEditBuffer) {
        state.patchNum = decoded.patchNum;
        if (isEditingWorkingGroupSlot()) {
          const g = getGroupInfo(state.workingBank.groupId);
          const idx = state.patchNum - g.start;
          state.activeSlotIdx = idx;
          const slot = state.workingBank.slots[idx];
          slot.patch = clonePatch(decoded.patch);
          slot.name = decoded.patch.name || slot.name || `Patch ${formatPatch3(state.bank, state.patchNum)}`;
          slot.empty = false;
          slot.synced = true;
          markBankModified(true);
          recordRevertSnapshot(idx);
          renderBankSidebar();
        }
      }
      editThrottle.clear();
      updatePresetDisplay();
      syncAllControlsFromPatch();
      savePrefs();
      setActionStatus(`Loaded ${label}`, decoded.checksumOk ? 'ok' : 'error');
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
      '<strong>Web MIDI API not available in this browser.</strong> Open this page in <strong>Chrome, Edge, or Opera</strong> over <code>localhost</code> or HTTPS to connect to your Oberheim Matrix-1000. Offline bank &amp; <code>.syx</code> editing still works.'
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
function applyTemplate(templateKey, label) {
  state.patch = createInitPatch(templateKey);
  editThrottle.clear();
  syncAllControlsFromPatch();
  if (isEditingWorkingGroupSlot()) {
    commitPatchToActiveSlot(state.patch.name);
  }
  updatePresetDisplay();
  setActionStatus(`Loaded ${label}`, 'ok');
  if (state.sendEveryChange && state.midiOut) {
    sendPatchToEditBuffer(state.patch, label);
  }
}

function randomizePatch() {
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
  p[30] = Math.random() < 0.55 ? 0 : randInt(4, 36); // Tasty Filter FM
  p[90] = randInt(-20, 56); // Env 1 -> VCF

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

  state.patch = patch;
  editThrottle.clear();
  syncAllControlsFromPatch();
  if (isEditingWorkingGroupSlot()) {
    commitPatchToActiveSlot(patch.name);
  }
  updatePresetDisplay();
  setActionStatus(`Generated musical random patch "${patch.name}"`, 'ok');
  if (state.sendEveryChange && state.midiOut) {
    sendPatchToEditBuffer(state.patch, patch.name);
  }
}

function exportSingleSyx() {
  const sysex = encodePatchSysEx(state.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum: state.patchNum });
  const slug = sanitizeFilename(state.patch.name || 'patch');
  const filename = `m1000-${formatPatch3(state.bank, state.patchNum)}-${slug}.syx`;
  triggerDownload(filename, sysex, 'application/octet-stream');
  setActionStatus(`Exported ${filename} (275 bytes)`, 'ok');
}

async function importSingleOrBankSyx(file) {
  if (!file) return;
  const buf = new Uint8Array(await file.arrayBuffer());
  const patches = decodeMultiSysEx(buf);
  if (patches.length === 0) {
    setActionStatus('No valid 275-byte Matrix-1000 / Matrix-6 SysEx patches found', 'error');
    return;
  }
  if (patches.length > 1) {
    const baseName = file.name.replace(/\.syx$/i, '');
    const imported = bankFromSysExPatches(patches, baseName, state.workingBank.groupId);
    loadBankIntoWorkspace(imported, null, '');
    setActionStatus(`Imported ${countPopulatedSlots(imported)} patches from ${file.name} into 20-slot group`, 'ok');
    return;
  }
  state.patch = clonePatch(patches[0].patch);
  if (isEditingWorkingGroupSlot()) {
    commitPatchToActiveSlot(state.patch.name || file.name.replace(/\.syx$/i, '').slice(0, 8));
    recordRevertSnapshot(state.activeSlotIdx);
  }
  editThrottle.clear();
  updatePresetDisplay();
  syncAllControlsFromPatch();
  setActionStatus(`Imported "${state.patch.name || file.name}"`, 'ok');
  if (state.sendEveryChange && state.midiOut) {
    sendPatchToEditBuffer(state.patch);
  }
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

function updateRevertButtonState() {
  const snap = state.slotRevertSnapshot;
  const inGroup = isEditingWorkingGroupSlot();
  const curSlot = state.workingBank?.slots?.[state.activeSlotIdx];
  const canRevert =
    Boolean(snap) &&
    inGroup &&
    snap.slotIdx === state.activeSlotIdx &&
    Boolean(curSlot) &&
    (snap.name !== curSlot.name ||
      JSON.stringify(snap.patch) !== JSON.stringify(curSlot.patch));
  el.btnRevertSlot.disabled = !canRevert;
}

function recordRevertSnapshot(slotIdx) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) {
    state.slotRevertSnapshot = null;
    updateRevertButtonState();
    return;
  }
  const slot = state.workingBank.slots[slotIdx];
  state.slotRevertSnapshot = {
    slotIdx,
    name: slot.name,
    empty: slot.empty,
    patch: clonePatch(slot.patch),
  };
  updateRevertButtonState();
}

function commitPatchToActiveSlot(defaultName = '') {
  const idx = state.activeSlotIdx;
  if (idx < 0 || idx >= GROUP_SIZE) return;
  const slot = state.workingBank.slots[idx];
  slot.patch = clonePatch(state.patch);
  if (defaultName) {
    slot.name = defaultName;
  } else if (!slot.name && state.patch.name) {
    slot.name = state.patch.name;
  }
  slot.empty = false;
  slot.synced = false;
  markBankModified(true);
  updateRevertButtonState();
  renderBankSidebar();
}

function selectGroupSlot(slotIdx, { sendToEdit = true } = {}) {
  if (slotIdx < 0 || slotIdx >= GROUP_SIZE) return;
  const slot = state.workingBank.slots[slotIdx];
  const addr = slotToHardwareAddress(state.workingBank.groupId, slotIdx);

  state.activeSlotIdx = slotIdx;
  state.bank = addr.bank;
  state.patchNum = addr.patchNum;
  state.patch = clonePatch(slot.patch);
  editThrottle.clear();
  recordRevertSnapshot(slotIdx);
  updatePresetDisplay();
  syncAllControlsFromPatch();
  renderBankSidebar();
  savePrefs();

  const fullStr = formatPatch3(addr.bank, addr.patchNum);
  const displayName = slot.name || slot.patch.name || (slot.empty ? '(empty)' : `Patch ${fullStr}`);
  setActionStatus(`Slot #${fullStr}: ${displayName}`);

  if (sendToEdit && state.sendEveryChange && state.midiOut && !slot.empty) {
    sendPatchToEditBuffer(state.patch, `#${fullStr} ${displayName}`);
  }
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
      const trimmed = input.value.trim();
      slot.name = trimmed;
      slot.patch.name = normalizeHardwareName(trimmed).trim();
      if (trimmed) slot.empty = false;
      slot.synced = false;
      if (isEditingWorkingGroupSlot() && state.activeSlotIdx === slotIdx) {
        state.patch.name = slot.patch.name;
        updatePresetDisplay();
      }
      markBankModified(true);
      updateRevertButtonState();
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
  selectGroupSlot(toIdx, { sendToEdit: false });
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
  updateRevertButtonState();
  el.btnPasteSlot.disabled = !state.copiedSlot;

  // Keep Borrow dialog destination options in sync with hardware RAM addresses
  for (let i = 0; i < GROUP_SIZE; i++) {
    const opt = el.browserDestSlot.options[i];
    if (!opt) continue;
    const addr = slotToHardwareAddress(bank.groupId, i);
    const s = bank.slots[i];
    const lbl = s.name || s.patch.name;
    opt.textContent = lbl ? `#${formatPatch3(addr.bank, addr.patchNum)} (${lbl})` : `#${formatPatch3(addr.bank, addr.patchNum)}`;
  }

  let dragSourceIdx = null;
  const inWorkingGroup = isEditingWorkingGroupSlot();
  el.bankSlotList.innerHTML = '';

  for (let i = 0; i < GROUP_SIZE; i++) {
    const slot = bank.slots[i];
    const addr = slotToHardwareAddress(bank.groupId, i);
    const fullStr = formatPatch3(addr.bank, addr.patchNum);
    const isActive = inWorkingGroup && state.activeSlotIdx === i;

    const row = document.createElement('div');
    row.className = `bank-slot-row${isActive ? ' active' : ''}${slot.empty ? ' empty' : ''}`;
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', isActive ? 'true' : 'false');
    row.draggable = true;
    row.title = `RAM #${fullStr} — click to edit, double-click to rename, drag to swap`;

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
    dotEl.title = slot.synced ? 'Synced with Matrix-1000' : slot.empty ? 'Empty slot' : 'Modified locally';

    metaEl.append(renameBtn, dotEl);
    row.append(numEl, nameEl, metaEl);

    row.addEventListener('click', () => selectGroupSlot(i));
    row.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      beginInlineSlotRename(i, row);
    });
    row.addEventListener('dragstart', (e) => {
      dragSourceIdx = i;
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
      const sysex = encodePatchSysEx(slot.patch, { opcode: OPCODE_SINGLE_PATCH, patchNum });
      state.midiOut.send(sysex);
      slot.synced = true;
      const pct = Math.round(((i + 1) / GROUP_SIZE) * 100);
      setBankProgress(true, pct, `Sending #${formatPatch3(g.bank, patchNum)} (${i + 1}/20)…`);
      // Safe pacing for Matrix-1000 6809 RAM write (275 bytes ~88ms on wire + write time)
      await new Promise((r) => setTimeout(r, 120));
    }

    const activeAddr = slotToHardwareAddress(state.workingBank.groupId, state.activeSlotIdx);
    state.midiOut.send(encodeProgramChange(state.channel, activeAddr.patchNum));
    saveWorkingBank(state.workingBank);
    renderBankSidebar();
    logMidi('tx', `Uploaded 20-slot group ${g.label} to Matrix-1000`);
    setActionStatus(`Uploaded ${g.label} to Matrix-1000 (ensure Memory Protect is OFF)`, 'ok');
  } catch (err) {
    logMidi('err', `Group send error: ${err.message}`);
    setActionStatus(`Send Group failed: ${err.message}`, 'error');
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
        slot.patch = clonePatch(decoded.patch);
        slot.name = decoded.patch.name || slot.name || `Patch ${fullStr}`;
        slot.empty = false;
        slot.synced = true;
      }
      await new Promise((r) => setTimeout(r, 30));
    }

    if (fetched > 0) {
      markBankModified(true);
      selectGroupSlot(state.activeSlotIdx, { sendToEdit: false });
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

// ==================== MUSIC DRIVE FILE I/O ====================
function loadBankIntoWorkspace(bank, fileHandle = null, fileName = '') {
  state.workingBank = bank;
  state.activeFileHandle = fileHandle;
  state.activeFileName = fileName;
  state.fileDirty = false;
  saveWorkingBank(bank);
  saveRememberedFileHandle(fileHandle);

  const firstPopulated = bank.slots.findIndex((s) => !s.empty);
  selectGroupSlot(firstPopulated >= 0 ? firstPopulated : 0, { sendToEdit: false });
}

async function openBankFromFileObject(file, handle = null) {
  if (!file) return;
  try {
    if (/\.syx$/i.test(file.name)) {
      const buf = new Uint8Array(await file.arrayBuffer());
      const patches = decodeMultiSysEx(buf);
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

function exportWholeGroupSyx() {
  const bytes = encodeBankSysEx(state.workingBank);
  const g = getGroupInfo(state.workingBank.groupId);
  const rangeTag = `${formatPatch3(g.bank, g.start)}-${formatPatch3(g.bank, g.start + 19)}`;
  const filename = `${sanitizeFilename(state.workingBank.name)}-${rangeTag}.syx`;
  triggerDownload(filename, bytes, 'application/octet-stream');
  setActionStatus(`Exported 20-slot SysEx (${bytes.length} bytes) -> ${filename}`, 'ok');
}

// ==================== STASH & ARCHIVE / BORROW BROWSER ====================
function openStashDialog() {
  const today = todayDateString();
  const cur = (state.workingBank.name || 'Matrix Bank').trim();
  el.stashArchiveName.value = /^\d{4}-\d{2}-\d{2}/.test(cur) ? cur : `${today} ${cur}`;
  el.stashNextName.value = `${today} Matrix Bank`;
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

  const fresh = createEmptyBank(nextName, state.workingBank.groupId);
  loadBankIntoWorkspace(fresh, null, '');
  setActionStatus(`Archived "${archiveName}" & started fresh 20-slot group`, 'ok');
}

function getAllBrowserBanks() {
  const archived = state.archives.map((b) => ({ ...b, _source: 'archive' }));
  const external = state.sessionRefBanks.map((b) => ({ ...b, _source: 'file' }));
  return [...external, ...archived];
}

function openBankBrowserDialog() {
  el.browserDestSlot.value = String(state.activeSlotIdx);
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
      '<div class="browser-empty-msg">No archived banks yet.<br/>Use <strong>Stash &amp; New</strong> or click <strong>Open File from Disk…</strong> to inspect any saved <code>.json</code> or <code>.syx</code> bank.</div>';
  } else {
    for (const b of all) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `browser-bank-item${b.id === state.selectedBrowserBankId ? ' selected' : ''}`;
      const badge = b._source === 'file' ? 'Disk' : b.created || 'Archived';
      btn.innerHTML = `<span class="b-name"></span><span class="b-meta"></span>`;
      btn.querySelector('.b-name').textContent = b.name;
      btn.querySelector('.b-meta').textContent = `${badge} · ${countPopulatedSlots(b)}/20 patches`;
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
      '<div class="browser-empty-msg">Choose an archived bank on the left, or open any old <code>.json</code> / <code>.syx</code> bank from your music drive.</div>';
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
      if (isEditingWorkingGroupSlot() && state.activeSlotIdx === targetIdx) {
        state.patch = clonePatch(target.patch);
        recordRevertSnapshot(targetIdx);
        updatePresetDisplay();
        syncAllControlsFromPatch();
      }
      renderBankSidebar();
      const addr = slotToHardwareAddress(state.workingBank.groupId, targetIdx);
      setActionStatus(`Pulled "${target.name}" into #${formatPatch3(addr.bank, addr.patchNum)}`, 'ok');
      for (let next = targetIdx + 1; next < GROUP_SIZE; next++) {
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
    if (state.midiAccess) {
      populateMidiPorts();
      setActionStatus('Refreshed MIDI ports');
    } else {
      initWebMIDI();
    }
  });

  // Bank & Patch selectors
  const onBankOrPatchSelect = () => {
    state.bank = Number(el.bankSelect.value);
    state.patchNum = Number(el.patchSelect.value);
    el.bankSelect.blur();
    el.patchSelect.blur();

    if (isEditingWorkingGroupSlot()) {
      const g = getGroupInfo(state.workingBank.groupId);
      selectGroupSlot(state.patchNum - g.start, { sendToEdit: false });
      return;
    }
    recordRevertSnapshot(-1);
    updatePresetDisplay();
    renderBankSidebar();
    savePrefs();
    const fullStr = formatPatch3(state.bank, state.patchNum);
    setActionStatus(
      state.bank <= 1
        ? `Selected RAM #${fullStr} (click Fetch to read from Matrix-1000)`
        : `Selected ROM #${fullStr} (read-only; click Fetch to read, SEND to audition in Edit Buffer)`
    );
  };
  el.bankSelect.addEventListener('change', onBankOrPatchSelect);
  el.patchSelect.addEventListener('change', onBankOrPatchSelect);

  // 8-char hardware patch name input
  el.hwNameInput.addEventListener('input', () => {
    const clean = el.hwNameInput.value.toUpperCase().slice(0, 8);
    state.patch.name = clean;
    if (isEditingWorkingGroupSlot()) {
      const slot = state.workingBank.slots[state.activeSlotIdx];
      slot.patch.name = clean;
      slot.name = clean;
      slot.empty = false;
      slot.synced = false;
      markBankModified(true);
      renderBankSidebar();
    }
    updateSysExPreview();
  });

  el.btnFetch.addEventListener('click', fetchPatchFromHardware);
  el.btnFetchEdit.addEventListener('click', fetchEditBufferFromHardware);
  el.btnSelectHw.addEventListener('click', selectPatchOnHardware);
  el.btnSend.addEventListener('click', () => sendPatchToEditBuffer(state.patch));
  el.btnStoreRam.addEventListener('click', storePatchToRam);

  el.chkSendEvery.addEventListener('change', () => {
    state.sendEveryChange = el.chkSendEvery.checked;
    savePrefs();
    setActionStatus(
      state.sendEveryChange
        ? 'Live SysEx edit ON (06H / 0BH paced at 35ms)'
        : 'Live SysEx edit OFF — use SEND for Edit Buffer or Store RAM'
    );
  });

  // 1-Osc MAX Mode shortcut (on Matrix-1000 hardware, Mix = 63 is 100% DCO 1)
  el.btnOneOscMode.addEventListener('click', () => {
    onUserParamChange(20, 63, true);
    if (state.patch.params[13] === 0) onUserParamChange(13, 2, true); // Ensure DCO 1 Wave on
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

  // Audition & Computer Keyboard MIDI Play (shared helper)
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
    isBlockingModalOpen: () => el.stashDialog.open,
    isEscapeBlocked: () => el.bankBrowserDialog.open,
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

  // Templates & single/bank SysEx
  el.btnInitSaw.addEventListener('click', () => applyTemplate('saw', 'Init 1-Osc Saw'));
  el.btnInitBrass.addEventListener('click', () => applyTemplate('brass', 'Init 2-Osc Brass'));
  el.btnInitPad.addEventListener('click', () => applyTemplate('pad', 'Init PWM Pad'));
  el.btnRandomize.addEventListener('click', randomizePatch);
  el.btnExportSyx.addEventListener('click', exportSingleSyx);
  el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
  el.fileImportSyx.addEventListener('change', (e) => {
    importSingleOrBankSyx(e.target.files?.[0]);
    e.target.value = '';
  });

  // Sidebar & Bank controls
  el.btnToggleSidebar.addEventListener('click', () => {
    state.sidebarOpen = !state.sidebarOpen;
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', state.sidebarOpen ? 'true' : 'false');
    savePrefs();
  });

  el.bankNameInput.addEventListener('input', () => {
    state.workingBank.name = el.bankNameInput.value;
    markBankModified(true);
  });

  el.ramGroupSelect.addEventListener('change', () => {
    state.workingBank.groupId = Number(el.ramGroupSelect.value);
    el.ramGroupSelect.blur();
    for (let i = 0; i < GROUP_SIZE; i++) state.workingBank.slots[i].synced = false;
    markBankModified(true);
    selectGroupSlot(state.activeSlotIdx, { sendToEdit: false });
    setActionStatus(`Target RAM range set to ${getGroupInfo(state.workingBank.groupId).label}`);
  });

  el.btnSendBank.addEventListener('click', sendWholeGroupToHardware);
  el.btnFetchBank.addEventListener('click', fetchWholeGroupFromHardware);

  el.btnCopySlot.addEventListener('click', () => {
    const label = state.patch.name || `Patch ${formatPatch3(state.bank, state.patchNum)}`;
    state.copiedSlot = { name: label, patch: clonePatch(state.patch) };
    el.btnPasteSlot.disabled = false;
    setActionStatus(`Copied "${label}"`);
  });

  el.btnPasteSlot.addEventListener('click', () => {
    if (!state.copiedSlot) return;
    const idx = state.activeSlotIdx;
    const target = state.workingBank.slots[idx];
    target.patch = clonePatch(state.copiedSlot.patch);
    target.name = state.copiedSlot.name;
    target.empty = false;
    target.synced = false;
    markBankModified(true);
    selectGroupSlot(idx, { sendToEdit: true });
    setActionStatus(`Pasted "${target.name}" into slot ${idx + 1}`, 'ok');
  });

  el.btnRevertSlot.addEventListener('click', () => {
    const snap = state.slotRevertSnapshot;
    if (!snap || snap.slotIdx !== state.activeSlotIdx) return;
    const slot = state.workingBank.slots[snap.slotIdx];
    slot.name = snap.name;
    slot.empty = snap.empty;
    slot.patch = clonePatch(snap.patch);
    slot.synced = false;
    state.patch = clonePatch(snap.patch);
    markBankModified(true);
    updatePresetDisplay();
    syncAllControlsFromPatch();
    renderBankSidebar();
    setActionStatus('Reverted slot', 'ok');
    if (state.sendEveryChange && state.midiOut) sendPatchToEditBuffer(state.patch);
  });

  el.btnClearSlot.addEventListener('click', () => {
    const idx = state.activeSlotIdx;
    state.workingBank.slots[idx] = createEmptySlot(idx, null);
    markBankModified(true);
    selectGroupSlot(idx, { sendToEdit: false });
    setActionStatus(`Cleared slot ${idx + 1}`);
  });

  // File I/O & Archive dialogs
  el.btnBankOpen.addEventListener('click', openBankFromDisk);
  el.fileOpenBank.addEventListener('change', (e) => {
    openBankFromFileObject(e.target.files?.[0], null);
    e.target.value = '';
  });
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
  el.fileBrowserRef.addEventListener('change', (e) => {
    openReferenceBankFile(e.target.files?.[0]);
    e.target.value = '';
  });
  el.btnBrowserLoadWhole.addEventListener('click', () => {
    const selected = getAllBrowserBanks().find((b) => b.id === state.selectedBrowserBankId);
    if (!selected) return;
    if (state.fileDirty && !confirm(`Replace your current bank ("${state.workingBank.name}") with "${selected.name}"?`)) return;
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

  // Monitor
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
  populateStaticSelects();
  buildParameterControls();
  buildModMatrixControls();

  state.workingBank = loadWorkingBank();
  state.archives = loadArchiveBanks();

  const prefs = loadPrefs();
  if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
  if (typeof prefs.bank === 'number' && prefs.bank >= 0 && prefs.bank <= 9) state.bank = prefs.bank;
  if (typeof prefs.patchNum === 'number' && prefs.patchNum >= 0 && prefs.patchNum <= 99) state.patchNum = prefs.patchNum;
  if (typeof prefs.activeSlotIdx === 'number' && prefs.activeSlotIdx >= 0 && prefs.activeSlotIdx < GROUP_SIZE) {
    state.activeSlotIdx = prefs.activeSlotIdx;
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

  if (isEditingWorkingGroupSlot()) {
    const g = getGroupInfo(state.workingBank.groupId);
    state.activeSlotIdx = state.patchNum - g.start;
    state.patch = clonePatch(state.workingBank.slots[state.activeSlotIdx].patch);
    recordRevertSnapshot(state.activeSlotIdx);
  } else if (state.bank <= 1) {
    // Default into active working slot on first boot
    const addr = slotToHardwareAddress(state.workingBank.groupId, state.activeSlotIdx);
    state.bank = addr.bank;
    state.patchNum = addr.patchNum;
    state.patch = clonePatch(state.workingBank.slots[state.activeSlotIdx].patch);
    recordRevertSnapshot(state.activeSlotIdx);
  }

  updatePresetDisplay();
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
