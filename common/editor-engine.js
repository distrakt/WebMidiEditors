/**
 * Shared Synth-Agnostic Editor Engine
 *
 * Owns the common editor shell lifecycle across all WebMidiEditors synths:
 * Web MIDI host, preferences & scratch persistence, parameter controls,
 * envelope SVG previews, Compare A/B & Revert, Copy/Paste, Init/Randomize,
 * single & multi-patch .syx I/O, Patch Group sidebar, Document <-> Disk file I/O,
 * Archive/Borrow browser, Unsaved guards, Store/Fetch modals, bulk group
 * Store/Fetch loops, Deep Dive tabs, and Qwerty Play keyboard controller.
 *
 * Each synth supplies a compact driver object (meta, bankStore, addressing,
 * patch, params, envelopes, initTemplates, randomize, midi, dialogs, ui).
 */

import { createKeyboardController } from './kbd-play.js';
import { renderEnvelopeSvg, createMidiLogger } from './ui-helpers.js';
import { createUnsavedDialog, createUnsavedGuards } from './dialogs.js';
import { createWebMidiHost } from './webmidi-host.js';
import { createParamControls } from './param-controls.js';
import { createArchiveBrowser } from './archive-browser.js';
import { createGroupFileIO } from './group-file-io.js';
import { createGroupSidebar, suggestGroupFilename } from './group-sidebar.js';
import { mountEditorChrome, mountMultiModeChrome } from './editor-chrome.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function optById(id) {
  try {
    return document.getElementById(id);
  } catch {
    return null;
  }
}

export function createEditorEngine(driver, hostCtx = null) {
  if (driver.chrome && !hostCtx?.skipChromeMount) {
    mountEditorChrome(driver);
  }
  const idPrefix = hostCtx?.idPrefix || '';
  const pid = (name) => (idPrefix ? `${idPrefix}-${name}` : name);
  const byId = (name) => document.getElementById(pid(name));
  const optPaneById = (name) => optById(pid(name));
  const isActive = hostCtx?.isActive || (() => true);
  const isSharedHost = Boolean(hostCtx?.sharedMidiHost);

  const {
    meta,
    bankStore,
    addressing,
    patch: patchApi,
    params: paramsApi,
    envelopes = [],
    initTemplates = [],
    randomize = null,
    oneOscMode = null,
    midi: midiApi,
    dialogs: dialogsApi,
    ui: uiApi = {},
  } = driver;

  const storeMod = bankStore.module;
  const supportsRanges = meta.supportsRanges !== false;
  const supportsStoreToRange =
    meta.supportsStoreToRange !== undefined ? Boolean(meta.supportsStoreToRange) : supportsRanges;
  const supportsFollowKnobs = Boolean(meta.supportsFollowKnobs);
  const defaultChannel = meta.defaultChannel ?? 1;
  const persistDebounceMs = meta.persistScratchDebounceMs ?? 0;
  const editThrottleMs = midiApi.editThrottleMs ?? 25;

  // ==================== APPLICATION STATE ====================
  const GLOBAL_KBD_PORT_STORAGE_KEY = 'webmidi-editors-kbd-in-v1';
  const KBD_PERF_CCS = new Set([1, 2, 4, 7, 10, 11, 64, 66, 67, 120, 121, 123]);

  const state = {
    midiAccess: null,
    kbdIn: null,
    midiIn: null,
    midiOut: null,
    channel: defaultChannel,
    kbdPlay: true,
    kbdBaseNote: 48, // C3 ('/' = C3, 'm' = Middle C4, '1' = D#6)
    followKnobs: true,
    sidebarOpen: true,
    alsoStoreToSynth: true,
    setupGuideDismissed: false,

    pendingFetchTimer: null,
    bankFetchResolver: null,
    bankTransferActive: false,
    bankTransferCancel: false,

    // Disconnected Scratch Buffer (never overwrites stored slots until Save/Store)
    patch: patchApi.createDefault(),
    cleanPatch: patchApi.createDefault(),
    patchName: '',
    cleanPatchName: '',
    origin: addressing.makeNonRamOrigin('init', 'Init'),
    scratchDirty: false,
    comparingOriginal: false,

    // Working Patch Group & Disk Document state
    workingBank: null,
    activeFileHandle: null,
    lastDirHandle: null,
    activeFileName: '',
    fileDirty: false,
    pendingStoreResolve: null,
  };

  const editThrottle = new Map();
  const kbdHeldNotes = new Map();
  let kbdSustainChannel = null;
  let windowFocused =
    !document.hidden && (typeof document.hasFocus === 'function' ? document.hasFocus() : true);
  const midiLedTimers = { kbd: null, in: null, out: null };
  let persistTimer = null;
  let followLedTimer = null;

  // ==================== DOM REFERENCES ====================
  const nameInputId = meta.nameInputId || pid('patch-name-input');
  const el = {
    midiKbdIn: document.getElementById('midi-kbd-in'),
    midiIn: document.getElementById('midi-in'),
    midiOut: document.getElementById('midi-out'),
    ledMidiKbd: optById('led-midi-kbd'),
    ledMidiIn: optById('led-midi-in'),
    ledMidiOut: optById('led-midi-out'),
    midiChannel: document.getElementById('midi-channel'),
    btnRefreshMidi: document.getElementById('btn-refresh-midi'),
    midiStatus: document.getElementById('midi-status'),
    midiBanner: document.getElementById('midi-banner'),

    btnToggleSidebar: byId('btn-toggle-sidebar'),
    workspaceLayout: byId('workspace-layout'),
    ledPresetNum: byId('led-preset-num'),
    ledPresetType: byId('led-preset-type'),
    originLabel: byId('origin-label'),
    originDirty: byId('origin-dirty'),
    patchNameInput: document.getElementById(nameInputId),
    btnFetchFrom: byId('btn-fetch-from'),
    btnResend: byId('btn-resend'),
    btnStoreOrigin: byId('btn-store-origin'),
    storeOriginLabel: byId('store-origin-label'),
    btnStoreTo: byId('btn-store-to'),

    btnCompareScratch: byId('btn-compare-scratch'),
    btnRevertScratch: byId('btn-revert-scratch'),
    synthGrid: optPaneById('synth-grid') || document.querySelector('.synth-grid'),
    deepDrawer: optPaneById('deep-drawer'),
    btnTestNote: byId('btn-test-note'),
    chkKbdPlay: byId('chk-kbd-play'),
    kbdToggleLabel:
      document.querySelector(`label[for="${pid('chk-kbd-play')}"]`) ||
      document.querySelector(`.kbd-toggle[for="${pid('chk-kbd-play')}"]`) ||
      document.querySelector('.kbd-toggle'),
    kbdOctLabel: byId('kbd-oct-label'),
    btnOctDown: byId('btn-oct-down'),
    btnOctUp: byId('btn-oct-up'),
    chkFollowKnobs: supportsFollowKnobs ? byId('chk-follow-knobs') : null,
    followKnobsLabel: supportsFollowKnobs ? byId('follow-knobs-label') : null,
    btnRandomize: byId('btn-randomize'),
    btnImportSyx: byId('btn-import-syx'),
    btnExportSyx: byId('btn-export-syx'),
    fileImportSyx: byId('file-import-syx'),
    actionStatus: byId('action-status'),

    // Sidebar
    bankSidebar: byId('bank-sidebar'),
    bankEyebrow: optPaneById('bank-eyebrow'),
    bankSlotCount: byId('bank-slot-count'),
    bankDocDot: byId('bank-doc-dot'),
    bankNameInput: byId('bank-name-input'),
    ramGroupSelect: supportsRanges ? byId('ram-group-select') : null,
    btnSendBank: byId('btn-send-bank'),
    btnFetchBank: byId('btn-fetch-bank'),
    bankSynthStrip: byId('bank-synth-strip'),
    bankSynthStripText: byId('bank-synth-strip-text'),
    bankProgressBar: byId('bank-progress-bar'),
    bankProgressText: byId('bank-progress-text'),
    bankSlotList: byId('bank-slot-list'),
    btnClearSlot: byId('btn-clear-slot'),
    btnBankNew: byId('btn-bank-new'),
    btnBankOpen: byId('btn-bank-open'),
    btnBankSave: byId('btn-bank-save'),
    btnBankSaveAs: byId('btn-bank-save-as'),
    btnBankExportSyx: byId('btn-bank-export-syx'),
    btnOpenBrowser: byId('btn-open-browser'),
    fileOpenBank: byId('file-open-bank'),

    // SysEx Inspector & MIDI Monitor
    sysexByteCount: optPaneById('sysex-byte-count'),
    sysexChecksum: optPaneById('sysex-checksum'),
    sysexSlotLabel: optPaneById('sysex-slot-label'),
    sysexHexPreview: byId('sysex-hex-preview'),
    btnCopySysex: byId('btn-copy-sysex'),
    btnClearLog: byId('btn-clear-log'),
    midiLog: byId('midi-log'),

    // Store / Store Group / Fetch / Unsaved dialogs
    storeDialog: byId('store-dialog'),
    storeForm: byId('store-form'),
    storeNameInput: byId('store-name-input'),
    storeAlsoSynth: byId('store-also-synth'),
    btnStoreCancel: byId('btn-store-cancel'),
    btnStoreSubmit: byId('btn-store-submit'),

    storeGroupDialog: supportsStoreToRange ? byId('store-group-dialog') : null,
    storeGroupForm: supportsStoreToRange ? byId('store-group-form') : null,
    storeGroupRangeSelect: supportsStoreToRange ? byId('store-group-range-select') : null,
    btnStoreGroupCancel: supportsStoreToRange ? byId('btn-store-group-cancel') : null,

    fetchDialog: byId('fetch-dialog'),
    btnFetchClose: byId('btn-fetch-close'),
    btnFetchSelectOnly: byId('btn-fetch-select-only'),
    btnFetchEditBuf: midiApi.requestEditBufferFetch ? byId('btn-fetch-editbuf') : null,
    btnFetchConfirm: byId('btn-fetch-confirm'),

    unsavedDialog: byId('unsaved-dialog'),

    // Synth Setup checklist dialog (optional)
    setupGuideDialog: optById('setup-guide-dialog'),
    chkSetupDontShow: optById('chk-setup-dont-show'),
    btnSetupClose: optById('btn-setup-close'),
    btnOpenSetupGuide: optById('btn-open-setup-guide'),

    // Pull from File dialog
    bankBrowserDialog: byId('bank-browser-dialog'),
    btnCloseBrowser: byId('btn-close-browser'),
    browserDestSlot: byId('browser-dest-slot'),
    btnBrowserOpenFile: byId('btn-browser-open-file'),
    fileBrowserRef: byId('file-browser-ref'),
    browserBankList: byId('browser-bank-list'),
    browserSelectedTitle: byId('browser-selected-title'),
    browserSelectedMeta: byId('browser-selected-meta'),
    btnBrowserLoadWhole: byId('btn-browser-load-whole'),
    browserPatchList: byId('browser-patch-list'),
  };
  const paneRoot = el.workspaceLayout?.parentElement || document;

  // Resolve envelope SVG elements once
  const envSpecs = envelopes.map((spec) => ({
    ...spec,
    svgEl: document.getElementById(spec.elementId),
  }));

  // ==================== PERSISTENCE & LOGGING ====================
  function loadGlobalKbdPortName() {
    try {
      return localStorage.getItem(GLOBAL_KBD_PORT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveGlobalKbdPortName(name) {
    try {
      localStorage.setItem(GLOBAL_KBD_PORT_STORAGE_KEY, name || '');
    } catch {
      // Ignore storage errors
    }
  }

  function loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(meta.prefsStorageKey) || '{}') || {};
    } catch {
      return {};
    }
  }

  function savePrefs() {
    try {
      const data = {
        midiInName: state.midiIn?.name ?? '',
        midiOutName: state.midiOut?.name ?? '',
        channel: state.channel,
        kbdPlay: state.kbdPlay,
        kbdBaseNote: state.kbdBaseNote,
        sidebarOpen: state.sidebarOpen,
        alsoStoreToSynth: state.alsoStoreToSynth,
        setupGuideDismissed: state.setupGuideDismissed,
      };
      if (supportsFollowKnobs) data.followKnobs = state.followKnobs;
      localStorage.setItem(meta.prefsStorageKey, JSON.stringify(data));
    } catch {
      // Ignore storage errors
    }
  }

  function persistScratchNow() {
    const payload = {
      patch: state.patch,
      cleanPatch: state.cleanPatch,
      origin: state.origin,
      dirty: state.scratchDirty,
    };
    if (patchApi.separateName) {
      payload.patchName = state.patchName;
      payload.cleanPatchName = state.cleanPatchName;
    }
    storeMod.saveScratchState(payload);
  }

  function persistScratch() {
    if (persistDebounceMs <= 0) {
      persistScratchNow();
      return;
    }
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistScratchNow();
    }, persistDebounceMs);
  }

  function setActionStatus(text, tone = '') {
    el.actionStatus.textContent = text;
    el.actionStatus.className = `toast-slot ${tone}`.trim();
  }

  function syncHeldMidiLeds() {
    if (hostCtx?.syncHeldMidiLeds) {
      hostCtx.syncHeldMidiLeds();
      return;
    }
    const extHeld = kbdHeldNotes.size > 0 || kbdSustainChannel !== null;
    const anyOutHeld =
      extHeld || Boolean(kbdController?.hasActiveNotes?.()) || Boolean(uiApi.hasActiveNotes?.());
    el.ledMidiKbd?.classList.toggle('held', extHeld);
    el.ledMidiOut?.classList.toggle('held', anyOutHeld);
  }

  function blinkMidiLed(which, style = 'active') {
    if (hostCtx?.blinkMidiLed) {
      hostCtx.blinkMidiLed(which, style);
      return;
    }
    const led =
      which === 'kbd' ? el.ledMidiKbd :
      which === 'in' ? el.ledMidiIn :
      which === 'out' ? el.ledMidiOut : null;
    if (!led) return;
    if (style === 'ignored') {
      if (!led.classList.contains('active')) led.classList.add('ignored');
    } else {
      led.classList.remove('ignored');
      led.classList.add('active');
    }
    if (midiLedTimers[which]) clearTimeout(midiLedTimers[which]);
    midiLedTimers[which] = setTimeout(() => {
      midiLedTimers[which] = null;
      led.classList.remove('active', 'ignored');
    }, 110);
  }

  const rawLogMidi = createMidiLogger(el.midiLog, {
    maxEntries: 150,
    compactLongThreshold: meta.logCompactThreshold ?? 18,
  });

  function logMidi(type, message, bytes) {
    if (type === 'tx') blinkMidiLed('out');
    rawLogMidi(type, message, bytes);
  }

  function ensureMidiOut() {
    if (!state.midiOut) {
      setActionStatus(`Select a To Synth port first`, 'error');
      return false;
    }
    return true;
  }

  function sendRawMidi(bytes, description) {
    if (!ensureMidiOut()) return false;
    try {
      state.midiOut.send(bytes);
      blinkMidiLed('out');
      if (bytes.length >= 2 && (bytes[0] & 0xF0) === 0xB0 && (bytes[1] === 120 || bytes[1] === 121 || bytes[1] === 123)) {
        kbdHeldNotes.clear();
        kbdSustainChannel = null;
        syncHeldMidiLeds();
      }
      if (description) rawLogMidi('tx', description, bytes);
      return true;
    } catch (err) {
      logMidi('err', `Send failed: ${err.message}`);
      setActionStatus(`MIDI send error: ${err.message}`, 'error');
      return false;
    }
  }

  function isWindowFocused() {
    if (!windowFocused || document.hidden) return false;
    if (typeof document.hasFocus === 'function') return document.hasFocus();
    return true;
  }

  function releaseKbdNotes(sendPanicCC = false) {
    let sentAny = false;
    if (state.midiOut && kbdHeldNotes.size > 0) {
      for (const [note, ch] of kbdHeldNotes) {
        try {
          state.midiOut.send([0x80 | ((ch - 1) & 0x0F), note & 0x7F, 0]);
          sentAny = true;
        } catch {
          // Ignore send failure during port switch
        }
      }
    }
    kbdHeldNotes.clear();
    if (state.midiOut && kbdSustainChannel !== null) {
      try {
        state.midiOut.send([0xB0 | ((kbdSustainChannel - 1) & 0x0F), 64, 0]);
        sentAny = true;
      } catch {
        // Ignore
      }
    }
    kbdSustainChannel = null;
    syncHeldMidiLeds();
    if (sendPanicCC && state.midiOut) {
      try {
        state.midiOut.send([0xB0 | ((state.channel - 1) & 0x0F), 123, 0]);
        sentAny = true;
      } catch {
        // Ignore
      }
    }
    if (sentAny) blinkMidiLed('out');
  }

  function handleKbdMidiMessage(event) {
    const data = event?.data;
    if (!data || data.length === 0) return;
    const status = data[0];
    if (status >= 0xF0) return; // Drop SysEx, System Common, and Realtime (clock/active sensing)
    if (!isWindowFocused()) return;

    blinkMidiLed('kbd');

    const type = status & 0xF0;
    const outStatus = type | ((state.channel - 1) & 0x0F);
    let outBytes = null;

    if (type === 0x80 && data.length >= 3) {
      const note = data[1] & 0x7F;
      const ch = kbdHeldNotes.get(note) ?? state.channel;
      kbdHeldNotes.delete(note);
      outBytes = [0x80 | ((ch - 1) & 0x0F), note, data[2] & 0x7F];
    } else if (type === 0x90 && data.length >= 3) {
      const note = data[1] & 0x7F;
      const vel = data[2] & 0x7F;
      if (vel === 0) {
        const ch = kbdHeldNotes.get(note) ?? state.channel;
        kbdHeldNotes.delete(note);
        outBytes = [0x90 | ((ch - 1) & 0x0F), note, 0];
      } else if (!state.bankTransferActive) {
        kbdHeldNotes.set(note, state.channel);
        outBytes = [outStatus, note, vel];
      }
    } else if (type === 0xA0 && data.length >= 3) {
      if (!state.bankTransferActive) {
        outBytes = [outStatus, data[1] & 0x7F, data[2] & 0x7F];
      }
    } else if (type === 0xB0 && data.length >= 3) {
      const cc = data[1] & 0x7F;
      const val = data[2] & 0x7F;
      if (KBD_PERF_CCS.has(cc)) {
        if (cc === 120 || cc === 123) {
          kbdHeldNotes.clear();
          kbdSustainChannel = null;
          outBytes = [outStatus, cc, val];
        } else if (!state.bankTransferActive) {
          if (cc === 64) {
            kbdSustainChannel = val >= 64 ? state.channel : null;
          } else if (cc === 121) {
            kbdSustainChannel = null;
          }
          outBytes = [outStatus, cc, val];
        }
      }
    } else if (type === 0xD0 && data.length >= 2) {
      if (!state.bankTransferActive) {
        outBytes = [outStatus, data[1] & 0x7F];
      }
    } else if (type === 0xE0 && data.length >= 3) {
      if (!state.bankTransferActive) {
        outBytes = [outStatus, data[1] & 0x7F, data[2] & 0x7F];
      }
    }

    syncHeldMidiLeds();
    if (!outBytes || !state.midiOut) return;
    try {
      state.midiOut.send(outBytes);
      blinkMidiLed('out');
    } catch {
      // Ignore transient MIDI send failure during hot-unplug
    }
  }

  function clearEditThrottle() {
    for (const entry of editThrottle.values()) {
      if (entry.timer) clearTimeout(entry.timer);
    }
    editThrottle.clear();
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
    if (elapsed >= editThrottleMs && entry.lastVal !== valueSig) {
      sendRawMidi(buildBytes(), description);
      entry.lastSentAt = now;
      entry.lastVal = valueSig;
    } else {
      entry.timer = setTimeout(() => {
        entry.timer = null;
        sendRawMidi(buildBytes(), description);
        entry.lastSentAt = performance.now();
        entry.lastVal = valueSig;
      }, Math.max(4, editThrottleMs - elapsed));
    }
    editThrottle.set(throttleKey, entry);
  }

  function displayedPatch() {
    return state.comparingOriginal ? state.cleanPatch : state.patch;
  }

  function currentPatchName() {
    return patchApi.getName(state.patch, state.patchName);
  }

  function displayedPatchName() {
    return state.comparingOriginal
      ? patchApi.getName(state.cleanPatch, state.cleanPatchName)
      : patchApi.getName(state.patch, state.patchName);
  }

  function isScratchModified() {
    return patchApi.isModified(state.patch, state.cleanPatch, state.patchName, state.cleanPatchName);
  }

  function toHexBytes(bytes) {
    return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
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

  function openSetupGuide() {
    if (!el.setupGuideDialog || el.setupGuideDialog.open) return;
    if (el.chkSetupDontShow) el.chkSetupDontShow.checked = Boolean(state.setupGuideDismissed);
    el.setupGuideDialog.showModal();
  }

  function closeSetupGuide() {
    if (!el.setupGuideDialog) return;
    if (el.chkSetupDontShow) {
      const next = Boolean(el.chkSetupDontShow.checked);
      if (next !== state.setupGuideDismissed) {
        state.setupGuideDismissed = next;
        savePrefs();
      }
    }
    if (el.setupGuideDialog.open) el.setupGuideDialog.close();
  }

  function openDeepDiveTab(tabId, { scroll = true } = {}) {
    if (el.deepDrawer) el.deepDrawer.open = true;
    (paneRoot.querySelectorAll ? paneRoot : document).querySelectorAll('.deep-tab').forEach((btn) => {
      const ds = btn.dataset?.tab;
      const on = ds === tabId || `tab-${ds}` === tabId;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    (paneRoot.querySelectorAll ? paneRoot : document).querySelectorAll('.deep-panel').forEach((panel) => {
      const on = panel.id === tabId || panel.id === `tab-${tabId}`;
      panel.classList.toggle('active', on);
    });
    if (scroll) el.deepDrawer?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
  }

  // ==================== WEB MIDI HOST ====================
  const midiHost = isSharedHost
    ? hostCtx.sharedMidiHost
    : createWebMidiHost({
    synthName: meta.hostSynthName || meta.synthName,
    readyLogMessage: meta.readyLogMessage || undefined,
    portNameMatch: meta.portNameMatch || undefined,
    elements: {
      midiKbdIn: el.midiKbdIn,
      midiIn: el.midiIn,
      midiOut: el.midiOut,
      btnRefreshMidi: el.btnRefreshMidi,
      midiStatus: el.midiStatus,
      midiBanner: el.midiBanner,
    },
    getSavedPortNames: () => {
      const p = loadPrefs();
      return {
        kbdInName: loadGlobalKbdPortName(),
        inName: p.midiInName,
        outName: p.midiOutName,
      };
    },
    onMidiMessage: (event) => {
      const data = event?.data;
      const handled = midiApi.onMidiMessage(ctx, event);
      if (data?.length && data[0] < 0xF8) {
        blinkMidiLed('in', handled === false ? 'ignored' : 'active');
      }
    },
    onKbdMessage: handleKbdMidiMessage,
    onConnectionChange: (info) => {
      if (info.kbdChanged) releaseKbdNotes(false);
      state.midiAccess = info.midiAccess;
      state.kbdIn = info.kbdIn;
      state.midiIn = info.midiIn;
      state.midiOut = info.midiOut;
      if (info.outChanged) {
        kbdHeldNotes.clear();
        kbdSustainChannel = null;
        syncHeldMidiLeds();
        clearEditThrottle();
      }
      if (info.userInitiated) {
        if (info.kbdChanged) saveGlobalKbdPortName(info.kbdIn?.name ?? '');
        if (info.inChanged || info.outChanged) savePrefs();
        if (info.kbdIn && info.midiIn && info.kbdIn.id === info.midiIn.id) {
          setActionStatus(
            `Keyboard matches From Synth — disable Local Control on ${meta.synthName} to avoid double notes`
          );
        }
      }
      if (info.outChanged && info.midiOut) {
        if (driver.chrome?.setupGuide?.logHint) {
          logMidi('info', driver.chrome.setupGuide.logHint);
        }
        if (el.setupGuideDialog && !state.setupGuideDismissed && !el.setupGuideDialog.open) {
          openSetupGuide();
        }
      }
      midiApi.onConnectionChange?.(ctx, info);
    },
    logMidi,
    setActionStatus,
  });

  // ==================== PARAMETER CONTROLS ====================
  const defaultResetPatch = patchApi.createDefault();
  const paramControls = createParamControls({
    parameters: paramsApi.list,
    getId: paramsApi.getId,
    getDomId: paramsApi.getDomId,
    getContainer: paramsApi.getContainer,
    getBadgeText: paramsApi.getBadgeText,
    getCompactBadgeText: paramsApi.getCompactBadgeText,
    getTooltip: paramsApi.getTooltip,
    formatValue: (p, val) => paramsApi.formatValue(p, val, displayedPatch()),
    getDefaultValue: (p) => paramsApi.getDefaultValue(p, defaultResetPatch),
    getValue: (id) => paramsApi.getValue(state.patch, id),
    getCleanValue: (id) => paramsApi.getValue(state.cleanPatch, id),
    isComparing: () => state.comparingOriginal,
    onChange: (id, val, metaInfo) =>
      onUserParamChange(id, val, Boolean(metaInfo.immediate), {
        keepStash: Boolean(metaInfo.keepStash),
        fromBadge: Boolean(metaInfo.fromBadge),
      }),
    setActionStatus,
  });

  // ==================== QWERTY KEYBOARD CONTROLLER ====================
  const kbdController = createKeyboardController({
    getEnabled: () => state.kbdPlay,
    setEnabled: (v) => {
      state.kbdPlay = v;
      savePrefs();
      hostCtx?.onKbdPrefChange?.({ kbdPlay: state.kbdPlay, kbdBaseNote: state.kbdBaseNote });
    },
    getBaseNote: () => state.kbdBaseNote,
    setBaseNote: (n) => {
      state.kbdBaseNote = n;
      savePrefs();
      hostCtx?.onKbdPrefChange?.({ kbdPlay: state.kbdPlay, kbdBaseNote: state.kbdBaseNote });
    },
    getChannel: () => state.channel,
    hasMidiOut: () => Boolean(state.midiOut),
    ensureMidiOut,
    sendRawMidi,
    setStatus: setActionStatus,
    onActiveChange: syncHeldMidiLeds,
    onNotePlayed: (note, vel) => uiApi.onNotePlayed?.(ctx, note, vel),
    isActive,
    isBlockingModalOpen: () => {
      const extras = uiApi.extraBlockingModals?.(el) || [];
      return Boolean(
        el.storeDialog.open ||
          el.storeGroupDialog?.open ||
          el.unsavedDialog.open ||
          el.setupGuideDialog?.open ||
          extras.some((d) => d?.open)
      );
    },
    isEscapeBlocked: () => Boolean(el.bankBrowserDialog.open || el.fetchDialog.open),
    elements: {
      chkKbdPlay: el.chkKbdPlay,
      kbdToggleLabel: el.kbdToggleLabel,
      kbdOctLabel: el.kbdOctLabel,
      btnOctDown: el.btnOctDown,
      btnOctUp: el.btnOctUp,
      btnTestNote: el.btnTestNote,
    },
  });

  // ==================== VISUAL SYNC & COMPARE ====================
  function updateAllEnvelopePreviews() {
    const active = displayedPatch();
    for (const spec of envSpecs) {
      if (!spec.svgEl) continue;
      const [a, d, s, r, inverted = false] = spec.getADSR(active);
      renderEnvelopeSvg(spec.svgEl, a, d, s, r, spec.max, spec.color, Boolean(inverted));
    }
  }

  function refreshSysExPreview() {
    const active = displayedPatch();
    const preview = patchApi.encodePreviewSyx(active, state.origin);
    if (preview.byteCountText && el.sysexByteCount) {
      el.sysexByteCount.textContent = preview.byteCountText;
    }
    if (preview.checksumText !== undefined && el.sysexChecksum) {
      el.sysexChecksum.textContent = preview.checksumText;
    }
    if (preview.slotLabel !== undefined && el.sysexSlotLabel) {
      el.sysexSlotLabel.textContent = String(preview.slotLabel);
    }
    el.sysexHexPreview.textContent = toHexBytes(preview.bytes);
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

  function refreshOriginDisplay() {
    const o = state.origin;
    const led = addressing.formatOriginLed(o);
    el.ledPresetNum.textContent = led.digits;
    el.ledPresetType.textContent = led.badge;
    el.ledPresetType.className = `led-badge ${led.badgeClass}`;

    el.originLabel.textContent = o?.label || 'Scratch';
    el.originDirty.classList.toggle('hidden', !state.scratchDirty);
    el.btnRevertScratch.disabled = !state.scratchDirty;
    refreshCompareUi();

    if (addressing.isWritableOrigin(o)) {
      const code = addressing.formatOriginCode(o);
      const inGroup = addressing.originToGroupSlotKey(state.workingBank, o) !== null;
      el.btnStoreOrigin.classList.remove('hidden');
      el.storeOriginLabel.textContent = `Store → ${code}`;
      el.btnStoreOrigin.title = inGroup
        ? `Save scratch patch to Group slot ${code} and store to ${meta.synthName} slot ${code}`
        : `Store scratch patch to ${meta.synthName} slot ${code}`;
    } else {
      el.btnStoreOrigin.classList.add('hidden');
    }

    if (document.activeElement !== el.patchNameInput) {
      el.patchNameInput.value = displayedPatchName() || '';
    }
    refreshSysExPreview();
  }

  function refreshAllControls() {
    paramControls.syncAll();
    updateAllEnvelopePreviews();
    uiApi.syncCustomControls?.(ctx, displayedPatch());
    refreshOriginDisplay();
  }

  function markScratchChanged() {
    state.scratchDirty = isScratchModified();
    refreshOriginDisplay();
    renderBankSidebar();
    persistScratch();
  }

  function syncDirtyAndPersist() {
    const wasDirty = state.scratchDirty;
    state.scratchDirty = isScratchModified();
    if (wasDirty !== state.scratchDirty) {
      refreshOriginDisplay();
      renderBankSidebar();
    }
    persistScratch();
  }

  function sendScratchLive(patchObj = state.patch, opts = {}) {
    return midiApi.sendLiveScratch(ctx, patchObj, opts);
  }

  function loadIntoScratch(patchObj, origin, { sendToSynth = true, patchName = null, statusMsg = '' } = {}) {
    state.comparingOriginal = false;
    paramControls.clearStash();
    state.patch = patchApi.clone(patchObj);
    state.cleanPatch = patchApi.clone(patchObj);
    if (patchApi.separateName) {
      const nm = String(patchName ?? '').slice(0, 40);
      state.patchName = nm;
      state.cleanPatchName = nm;
    } else if (patchName !== null) {
      const nm = String(patchName).slice(0, 40);
      patchApi.setName(state.patch, nm);
      patchApi.setName(state.cleanPatch, nm);
    }
    state.origin = { ...origin };
    state.scratchDirty = false;
    clearEditThrottle();
    persistScratchNow();
    midiApi.onPatchLoadedIntoScratch?.(ctx, state.patch);
    refreshAllControls();
    renderBankSidebar();

    if (sendToSynth && state.midiOut) {
      sendScratchLive(state.patch, { label: origin.label, quiet: true });
    }
    if (statusMsg) setActionStatus(statusMsg, 'ok');
  }

  function toggleCompareOriginal() {
    if (!state.comparingOriginal && !state.scratchDirty) return;
    state.comparingOriginal = !state.comparingOriginal;
    refreshAllControls();
    if (state.comparingOriginal) {
      if (state.midiOut) {
        sendScratchLive(state.cleanPatch, {
          label: `${state.origin.label} (Compare Original)`,
          quiet: true,
          isCompare: true,
        });
      }
      setActionStatus(`Comparing original (${state.origin.label}) — click Comparing Orig to return to edits`);
    } else {
      if (state.midiOut) {
        sendScratchLive(state.patch, {
          label: state.origin.label,
          quiet: true,
          isCompare: true,
        });
      }
      setActionStatus('Returned to your live edits', 'ok');
    }
  }

  function onUserParamChange(id, rawVal, isFinal, { keepStash = false, fromBadge = false } = {}) {
    if (state.comparingOriginal) return;
    if (!keepStash) paramControls.deleteStash(id);
    const res = paramsApi.setValue(state.patch, id, rawVal);
    if (!res) return;
    const { value, changed } = res;

    paramControls.syncOne(id, value);
    paramsApi.onAfterEdit?.(ctx, id, value, { isFinal, fromBadge, changed });
    updateAllEnvelopePreviews();
    refreshSysExPreview();

    if (changed) {
      const wasDirty = state.scratchDirty;
      state.scratchDirty = isScratchModified();
      refreshOriginDisplay();
      if (wasDirty !== state.scratchDirty) renderBankSidebar();
      persistScratch();
    }

    if (state.midiOut && (changed || isFinal || fromBadge)) {
      midiApi.onLiveParamEdit(ctx, id, value, { isFinal, fromBadge, changed });
    }
  }

  // ==================== UNSAVED GUARDS ====================
  const promptUnsaved = createUnsavedDialog(el.unsavedDialog);
  const {
    guardUnsavedChanges,
    guardUnsavedGroup,
    beforeSave,
    confirmClearSlot,
  } = createUnsavedGuards(promptUnsaved, {
    synthName: meta.synthName,
    isScratchDirty: () => state.scratchDirty,
    isFileDirty: () => state.fileDirty,
    hasMidiOut: () => Boolean(state.midiOut),
    getOriginLabel: () => state.origin?.label || 'Scratch',
    getWritableOrigin: () => {
      if (!addressing.isWritableOrigin(state.origin)) return null;
      return {
        code: addressing.formatOriginCode(state.origin),
        inGroup: addressing.originToGroupSlotKey(state.workingBank, state.origin) !== null,
      };
    },
    getGroupDocLabel: () =>
      state.activeFileName ||
      state.workingBank?.name ||
      addressing.getRangeInfo(state.workingBank).label,
    countUnsyncedSlots: () => {
      let n = 0;
      for (const key of bankStore.getSlotKeys(state.workingBank)) {
        const s = bankStore.getSlot(state.workingBank, key);
        if (s && ((!s.empty && !s.synced) || (s.empty && s.synthNeedsClear))) n++;
      }
      return n;
    },
    getAlsoStoreToSynth: () => state.alsoStoreToSynth,
    setAlsoStoreToSynth: (v) => {
      state.alsoStoreToSynth = v;
      savePrefs();
    },
    onSaveScratchToOrigin: ({ writeToSynth }) =>
      storeScratchToAddress(addressing.originToAddress(state.origin), currentPatchName(), {
        writeToSynth,
      }),
    onOpenStoreTo: openStoreToDialogAsync,
    onSaveGroupToDisk: () => groupFileIO.save(false),
    onStoreUnsyncedToSynth: () =>
      storeWholeGroupToHardware(state.workingBank?.groupId, { onlyUnsynced: true }),
  });

  // ==================== PATCH GROUP OPERATIONS ====================
  function markBankModified(dirtyOnDisk = true) {
    storeMod.saveWorkingBank(state.workingBank);
    if (dirtyOnDisk) state.fileDirty = true;
    groupFileIO.updateStatus();
  }

  function populateBrowserDestOptions(entries) {
    if (dialogsApi.populateBrowserDest) {
      dialogsApi.populateBrowserDest(ctx, el, entries);
      return;
    }
    const prev = el.browserDestSlot.value;
    el.browserDestSlot.innerHTML = '';
    for (const entry of entries) {
      const opt = document.createElement('option');
      opt.value = String(entry.key);
      const lbl = entry.slot?.name || (!patchApi.separateName ? bankStore.getSlotPatch(entry.slot)?.name : '');
      opt.textContent = lbl ? `${entry.code} (${lbl})` : entry.code;
      el.browserDestSlot.appendChild(opt);
    }
    if (entries.some((e) => String(e.key) === String(prev))) {
      el.browserDestSlot.value = prev;
    }
  }

  async function selectGroupSlot(slotKey, { skipConfirm = false, sendToSynth = true } = {}) {
    const slot = bankStore.getSlot(state.workingBank, slotKey);
    if (!slot) return;
    const slotMeta = addressing.getSlotMeta(state.workingBank, slotKey);
    if (!skipConfirm && !(await guardUnsavedChanges(`load ${slotMeta.code}`))) return;

    const rawPatch = patchApi.clone(bankStore.getSlotPatch(slot));
    const displayName = slot.empty
      ? ''
      : slot.name || (!patchApi.separateName ? rawPatch.name || '' : '');
    if (!patchApi.separateName) {
      patchApi.setName(rawPatch, displayName);
    }
    const origin = addressing.addressToOrigin(slotMeta.addr, displayName, { isEmpty: Boolean(slot.empty) });
    loadIntoScratch(rawPatch, origin, {
      sendToSynth,
      patchName: patchApi.separateName ? displayName : null,
      statusMsg: `Loaded ${origin.label} into Scratch`,
    });
  }

  function swapGroupSlots(fromKey, toKey) {
    if (fromKey === toKey) return;
    const slotA = bankStore.getSlot(state.workingBank, fromKey);
    const slotB = bankStore.getSlot(state.workingBank, toKey);
    if (!slotA || !slotB) return;
    const hadNonEmpty = !slotA.empty || !slotB.empty;
    const now = new Date().toISOString();
    bankStore.setSlot(state.workingBank, fromKey, slotB);
    bankStore.setSlot(state.workingBank, toKey, slotA);
    const nextA = bankStore.getSlot(state.workingBank, fromKey);
    const nextB = bankStore.getSlot(state.workingBank, toKey);
    nextA.synced = false;
    nextB.synced = false;
    nextA.diskSynced = false;
    nextB.diskSynced = false;
    nextA.synthNeedsClear = Boolean(hadNonEmpty && nextA.empty);
    nextB.synthNeedsClear = Boolean(hadNonEmpty && nextB.empty);
    if (!nextA.empty) nextA.updated = now;
    if (!nextB.empty) nextB.updated = now;
    markBankModified(true);
    renderBankSidebar();
    const metaA = addressing.getSlotMeta(state.workingBank, fromKey);
    const metaB = addressing.getSlotMeta(state.workingBank, toKey);
    setActionStatus(`Swapped ${metaA.code} ↔ ${metaB.code}`, 'ok');
  }

  function storeScratchToAddress(addr, customName = null, { writeToSynth = true } = {}) {
    const rawName = (customName !== null ? String(customName) : currentPatchName()).trim().slice(0, 40);
    const markingEmpty = Boolean(patchApi.isEmptyName?.(rawName));
    const cleanName = markingEmpty ? '' : rawName;

    if (patchApi.separateName) {
      state.patchName = cleanName;
    } else {
      patchApi.setName(state.patch, cleanName);
    }

    const slotKey = addressing.addressToGroupSlotKey(state.workingBank, addr);
    const inGroup = slotKey !== null;
    const shouldWriteHw = writeToSynth || !inGroup;

    const hwPatch = patchApi.prepareHardwarePatch
      ? patchApi.prepareHardwarePatch(patchApi.clone(state.patch), {
          isEmpty: markingEmpty,
          name: cleanName,
        })
      : patchApi.clone(state.patch);

    const finalize = (sentHw) => {
      const origin = addressing.addressToOrigin(addr, cleanName, { isEmpty: markingEmpty });
      const code = addressing.formatOriginCode(origin);

      if (inGroup) {
        const slot = bankStore.getSlot(state.workingBank, slotKey);
        const now = new Date().toISOString();
        if (markingEmpty) {
          const blank = bankStore.makeBlankSlot(slotKey);
          blank.synced = sentHw;
          blank.diskSynced = false;
          blank.synthNeedsClear = !sentHw;
          bankStore.setSlot(state.workingBank, slotKey, blank);
        } else {
          bankStore.setSlotPatch(slot, patchApi.clone(state.patch));
          slot.name = cleanName || slot.name || `Patch ${code}`;
          if (!slot.created || slot.empty) slot.created = now;
          slot.updated = now;
          slot.empty = false;
          slot.synced = sentHw;
          slot.diskSynced = false;
          slot.synthNeedsClear = false;
        }
        markBankModified(true);
      }

      state.comparingOriginal = false;
      paramControls.clearStash();
      state.origin = origin;
      state.cleanPatch = patchApi.clone(state.patch);
      if (patchApi.separateName) {
        state.cleanPatchName = state.patchName;
      }
      state.scratchDirty = false;
      clearEditThrottle();

      persistScratchNow();
      refreshAllControls();
      renderBankSidebar();

      if (markingEmpty) {
        setActionStatus(
          sentHw
            ? `Cleared ${meta.synthName} slot ${code}`
            : `Cleared Group slot ${code} (${meta.synthName} slot unchanged)`,
          'ok'
        );
      } else {
        const displayLabel = cleanName || code;
        setActionStatus(
          sentHw
            ? `Stored "${displayLabel}" to ${meta.synthName} slot ${code}${inGroup ? ' & Group slot' : ''}`
            : !inGroup
              ? `Cannot store to ${meta.synthName} slot ${code} while offline (slot is outside active Group)`
              : shouldWriteHw
                ? `Saved "${displayLabel}" in Group slot ${code} (offline — ${meta.synthName} slot unchanged)`
                : `Saved "${displayLabel}" in Group slot ${code} (${meta.synthName} slot unchanged)`,
          !sentHw && !inGroup ? 'error' : 'ok'
        );
      }
      return true;
    };

    if (shouldWriteHw && state.midiOut) {
      const res = midiApi.storeSlotToHardware(ctx, addr, hwPatch, {
        name: cleanName,
        isEmpty: markingEmpty,
        isScratchStore: true,
        isGroupStore: false,
      });
      if (res && typeof res.then === 'function') {
        return res.then((v) => finalize(Boolean(v)));
      }
      return finalize(Boolean(res));
    }
    return finalize(false);
  }

  function storeSingleSlotToSynth(slotKey) {
    const activeKey = addressing.isWritableOrigin(state.origin)
      ? addressing.originToGroupSlotKey(state.workingBank, state.origin)
      : null;
    const slotMeta = addressing.getSlotMeta(state.workingBank, slotKey);
    if (slotKey === activeKey && state.scratchDirty) {
      if (!ensureMidiOut()) return;
      return storeScratchToAddress(slotMeta.addr, currentPatchName(), { writeToSynth: true });
    }

    const slot = bankStore.getSlot(state.workingBank, slotKey);
    if (!slot || (slot.empty && !slot.synthNeedsClear)) return;
    if (!ensureMidiOut()) return;

    const rawPatch = patchApi.clone(bankStore.getSlotPatch(slot));
    const hwPatch = patchApi.prepareHardwarePatch
      ? patchApi.prepareHardwarePatch(rawPatch, {
          isEmpty: Boolean(slot.empty),
          name: slot.name || '',
        })
      : rawPatch;

    const finalizeSingleStore = (sent) => {
      if (!sent) return;
      slot.synced = true;
      slot.synthNeedsClear = false;
      storeMod.saveWorkingBank(state.workingBank);
      renderBankSidebar();
      const label = slot.empty ? 'empty patch' : `"${slot.name || slotMeta.code}"`;
      setActionStatus(`Stored ${label} to ${meta.synthName} slot ${slotMeta.code}`, 'ok');
    };

    const res = midiApi.storeSlotToHardware(ctx, slotMeta.addr, hwPatch, {
      name: slot.name || '',
      isEmpty: Boolean(slot.empty),
      isScratchStore: false,
      isGroupStore: false,
    });
    if (res && typeof res.then === 'function') {
      return res.then((v) => finalizeSingleStore(Boolean(v)));
    }
    finalizeSingleStore(Boolean(res));
  }

  // ==================== SIDEBAR CONTROLLER ====================
  const groupSidebar = createGroupSidebar({
    synthName: meta.synthName,
    supportsStoreToRange,
    elements: el,
    state,
    getWorkingBank: () => state.workingBank,
    getRangeInfo: (bank) => addressing.getRangeInfo(bank),
    getSlotEntries: (bank) =>
      bankStore.getSlotKeys(bank).map((key) => {
        const slot = bankStore.getSlot(bank, key);
        const sm = addressing.getSlotMeta(bank, key);
        const fallbackPatchName = !patchApi.separateName ? bankStore.getSlotPatch(slot)?.name || '' : '';
        return {
          key,
          numText: sm.numText,
          code: sm.code,
          slot,
          empty: Boolean(slot.empty),
          synced: Boolean(slot.synced),
          diskSynced: Boolean(slot.diskSynced),
          nameText: slot.empty
            ? '— empty —'
            : slot.name || fallbackPatchName || `Patch ${sm.code}`,
        };
      }),
    getActiveSlotKey: () =>
      addressing.isWritableOrigin(state.origin)
        ? addressing.originToGroupSlotKey(state.workingBank, state.origin)
        : null,
    onUpdateFileStatus: () => groupFileIO.updateStatus(),
    onPopulateBrowserDest: populateBrowserDestOptions,
    onSelectSlot: (key) => selectGroupSlot(key),
    onSaveScratchToSlot: (key) => {
      const sm = addressing.getSlotMeta(state.workingBank, key);
      storeScratchToAddress(sm.addr, currentPatchName(), { writeToSynth: false });
    },
    onStoreSlotToSynth: (key) => storeSingleSlotToSynth(key),
    onCommitRename: (slotKey, trimmed) => {
      const slot = bankStore.getSlot(state.workingBank, slotKey);
      const sm = addressing.getSlotMeta(state.workingBank, slotKey);
      const now = new Date().toISOString();
      const markingEmpty = Boolean(patchApi.isEmptyName?.(trimmed));
      if (markingEmpty) {
        const blank = bankStore.makeBlankSlot(slotKey);
        blank.synthNeedsClear = true;
        bankStore.setSlot(state.workingBank, slotKey, blank);
      } else {
        if (trimmed === slot.name && !slot.empty) return;
        slot.name = trimmed;
        if (!patchApi.separateName) {
          patchApi.setName(bankStore.getSlotPatch(slot), trimmed);
        }
        if (trimmed) {
          if (!slot.created || slot.empty) slot.created = now;
          slot.empty = false;
        }
        slot.updated = now;
        if (!patchApi.separateName) slot.synced = false;
        slot.diskSynced = false;
        slot.synthNeedsClear = false;
      }
      markBankModified(true);

      const activeKey = addressing.isWritableOrigin(state.origin)
        ? addressing.originToGroupSlotKey(state.workingBank, state.origin)
        : null;
      if (activeKey === slotKey) {
        const updatedSlot = bankStore.getSlot(state.workingBank, slotKey);
        const isNowEmpty = Boolean(updatedSlot.empty);
        const nextName = isNowEmpty ? '' : trimmed;
        state.origin = addressing.addressToOrigin(sm.addr, nextName, { isEmpty: isNowEmpty });
        if (!state.scratchDirty) {
          if (patchApi.separateName) {
            state.patchName = nextName;
            state.cleanPatchName = nextName;
          } else {
            patchApi.setName(state.patch, nextName);
            patchApi.setName(state.cleanPatch, nextName);
          }
          persistScratchNow();
        }
        refreshOriginDisplay();
      }
    },
    onSwapSlots: swapGroupSlots,
    confirmClearSlot,
    onClearSlot: (slotKey, entry) => {
      const blank = bankStore.makeBlankSlot(slotKey);
      blank.synthNeedsClear = true;
      bankStore.setSlot(state.workingBank, slotKey, blank);
      markBankModified(true);
      renderBankSidebar();
      const clearHint = meta.clearSlotHint || `clear on ${meta.synthName}`;
      setActionStatus(
        `Cleared Group slot ${entry.code} (click red synth dot or Store → Synth to ${clearHint})`
      );
    },
    onFilenameInput: (nextVal) => {
      state.workingBank.name = nextVal;
      if (state.activeFileName && nextVal.trim() !== state.activeFileName) {
        state.lastDirHandle = state.activeFileHandle || state.lastDirHandle;
        state.activeFileHandle = null;
        state.activeFileName = '';
        storeMod.saveRememberedFileHandle(null);
      }
      markBankModified(true);
    },
    onFilenameEnter: () => groupFileIO.save(false),
  });

  function renderBankSidebar() {
    if (!state.workingBank) return;
    if (bankStore.getEyebrowText && el.bankEyebrow) {
      el.bankEyebrow.textContent = bankStore.getEyebrowText(
        state.workingBank,
        addressing.getRangeInfo(state.workingBank)
      );
    }
    groupSidebar.render();
  }

  function setBankProgress(active, pct = 0, text = '', mode = 'store') {
    groupSidebar.setTransferProgress(active, pct, text, { mode });
  }

  // ==================== BULK GROUP STORE & FETCH ====================
  async function storeWholeGroupToHardware(destGroupId = state.workingBank?.groupId, { onlyUnsynced = false } = {}) {
    if (state.bankTransferActive) {
      state.bankTransferCancel = true;
      return;
    }
    if (!ensureMidiOut()) return;

    const targetBankRef =
      supportsRanges && destGroupId !== undefined
        ? { ...state.workingBank, groupId: destGroupId }
        : state.workingBank;
    const rangeInfo = addressing.getRangeInfo(targetBankRef);
    const sameRange = !supportsRanges || destGroupId === state.workingBank.groupId;
    const keys = bankStore.getSlotKeys(targetBankRef);
    const includeEmpty = Boolean(midiApi.groupStoreIncludeEmpty);

    const targetKeys = [];
    for (const key of keys) {
      const slot = bankStore.getSlot(state.workingBank, key);
      if (!slot) continue;
      if (includeEmpty && !onlyUnsynced) {
        targetKeys.push(key);
      } else if ((!slot.empty && (!onlyUnsynced || !sameRange || !slot.synced)) || (slot.empty && slot.synthNeedsClear)) {
        targetKeys.push(key);
      }
    }

    if (targetKeys.length === 0) {
      setActionStatus(`All slots in ${rangeInfo.label} are already synced`, 'ok');
      return;
    }

    state.bankTransferCancel = false;
    setBankProgress(true, 0, `Storing ${rangeInfo.label}…`, 'store');

    let sent = 0;
    try {
      if (midiApi.prepareGroupStore) {
        await midiApi.prepareGroupStore(ctx, rangeInfo);
      }
      const delayMs = midiApi.groupStoreDelayMs ?? 60;
      for (const key of targetKeys) {
        if (state.bankTransferCancel) break;
        const slot = bankStore.getSlot(state.workingBank, key);
        const sm = addressing.getSlotMeta(targetBankRef, key);
        sent++;
        setBankProgress(
          true,
          Math.round((sent / targetKeys.length) * 100),
          `Storing ${sm.code} (${sent}/${targetKeys.length})…`,
          'store'
        );

        const rawPatch = patchApi.clone(bankStore.getSlotPatch(slot));
        const hwPatch = patchApi.prepareHardwarePatch
          ? patchApi.prepareHardwarePatch(rawPatch, {
              isEmpty: Boolean(slot.empty),
              name: slot.name || '',
            })
          : rawPatch;

        const ok = await midiApi.storeSlotToHardware(ctx, sm.addr, hwPatch, {
          name: slot.name || '',
          isEmpty: Boolean(slot.empty),
          isScratchStore: false,
          isGroupStore: true,
        });
        if (!ok) break;
        blinkMidiLed('out');
        if (sameRange) {
          slot.synced = true;
          slot.synthNeedsClear = false;
        }
        if (delayMs > 0) await sleep(delayMs);
      }

      if (midiApi.afterGroupStore) {
        await midiApi.afterGroupStore(ctx);
      }
      if (sameRange) {
        storeMod.saveWorkingBank(state.workingBank);
        renderBankSidebar();
      }
      logMidi('tx', `Stored ${sent} slot(s) of ${rangeInfo.label} to ${meta.synthName}`);
      const note = meta.groupStoreSuccessNote || '';
      setActionStatus(
        state.bankTransferCancel
          ? `Store canceled after ${sent} patches`
          : `Stored ${sent} patch${sent === 1 ? '' : 'es'} to ${meta.synthName} ${rangeInfo.label}${note}`,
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

  function waitForGroupSlotReply(addr, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        state.bankFetchResolver = null;
        resolve(null);
      }, timeoutMs);

      state.bankFetchResolver = (decoded) => {
        if (settled) return;
        if (midiApi.matchGroupFetchReply && !midiApi.matchGroupFetchReply(decoded, addr)) return;
        settled = true;
        clearTimeout(timer);
        state.bankFetchResolver = null;
        resolve(decoded);
      };
    });
  }

  async function fetchWholeGroupFromHardware({ skipGuard = false } = {}) {
    if (state.bankTransferActive) {
      state.bankTransferCancel = true;
      return;
    }
    if (!ensureMidiOut()) return;
    if (!state.midiIn) {
      setActionStatus(`Select a From Synth port (${meta.synthName} MIDI OUT) to Fetch Group`, 'error');
      return;
    }

    const rangeInfo = addressing.getRangeInfo(state.workingBank);
    if (!skipGuard) {
      if (!(await guardUnsavedChanges(`fetch ${rangeInfo.label} from ${meta.synthName}`))) return;
      if (!(await guardUnsavedGroup(`fetch ${rangeInfo.label} from ${meta.synthName}`))) return;
      groupFileIO.unlink(false);
    }

    state.bankTransferCancel = false;
    setBankProgress(true, 0, `Fetching ${rangeInfo.label}…`, 'fetch');

    let fetched = 0;
    let emptyCount = 0;
    const keys = bankStore.getSlotKeys(state.workingBank);
    const timeoutMs = midiApi.groupFetchTimeoutMs ?? 1500;
    const delayMs = midiApi.groupFetchDelayMs ?? 30;
    const maxAttempts = midiApi.groupFetchRetries ?? 1;
    const retryDelayMs = midiApi.groupFetchRetryDelayMs ?? 250;
    const now = new Date().toISOString();

    try {
      if (midiApi.prepareGroupFetch) {
        await midiApi.prepareGroupFetch(ctx, rangeInfo);
      }

      for (let idx = 0; idx < keys.length; idx++) {
        if (state.bankTransferCancel) break;
        const key = keys[idx];
        const sm = addressing.getSlotMeta(state.workingBank, key);
        setBankProgress(
          true,
          Math.round(((idx + 1) / keys.length) * 100),
          `Fetching ${sm.code} (${idx + 1}/${keys.length})…`,
          'fetch'
        );

        let decoded = null;
        for (let attempt = 0; attempt < maxAttempts && !decoded && !state.bankTransferCancel; attempt++) {
          if (attempt > 0) await sleep(retryDelayMs);
          const waitPromise = waitForGroupSlotReply(sm.addr, timeoutMs);
          blinkMidiLed('out');
          await midiApi.requestGroupSlot(ctx, sm.addr);
          decoded = await waitPromise;
        }

        if (decoded) {
          const prevSlot = bankStore.getSlot(state.workingBank, key);
          const extracted = midiApi.extractFetchedSlot(decoded, sm.addr, prevSlot);
          if (extracted.empty) {
            const blank = bankStore.makeBlankSlot(key);
            blank.synced = true;
            blank.diskSynced = false;
            bankStore.setSlot(state.workingBank, key, blank);
            emptyCount++;
          } else {
            const slot = bankStore.getSlot(state.workingBank, key);
            const nextPatch = patchApi.clone(extracted.patch);
            if (!patchApi.separateName) {
              patchApi.setName(nextPatch, extracted.name);
            }
            bankStore.setSlotPatch(slot, nextPatch);
            slot.name = extracted.name;
            if (!slot.created || slot.empty) slot.created = now;
            slot.updated = now;
            slot.empty = false;
            slot.synced = true;
            slot.diskSynced = false;
            slot.synthNeedsClear = false;
            fetched++;
          }
        }
        if (delayMs > 0) await sleep(delayMs);
      }

      if (fetched > 0 || emptyCount > 0) {
        storeMod.saveWorkingBank(state.workingBank);
        groupFileIO.markClean();
        const activeKey = addressing.isWritableOrigin(state.origin)
          ? addressing.originToGroupSlotKey(state.workingBank, state.origin)
          : null;
        const firstPopulatedKey =
          keys.find((k) => !bankStore.getSlot(state.workingBank, k)?.empty) ?? null;
        const reloadKey =
          activeKey !== null && !bankStore.getSlot(state.workingBank, activeKey)?.empty
            ? activeKey
            : firstPopulatedKey !== null
              ? firstPopulatedKey
              : keys[0];

        if (reloadKey !== undefined) {
          await selectGroupSlot(reloadKey, { skipConfirm: true, sendToSynth: true });
        } else {
          renderBankSidebar();
        }

        if (state.bankTransferCancel) {
          setActionStatus(`Fetch canceled (${fetched}/${keys.length} slots loaded)`, 'ok');
        } else if (fetched === 0 && emptyCount > 0) {
          setActionStatus(`All ${emptyCount} slots in ${rangeInfo.label} are empty on ${meta.synthName}`, 'ok');
        } else if (emptyCount > 0) {
          setActionStatus(
            `Fetched ${fetched} patches (${emptyCount} empty) from ${meta.synthName} ${rangeInfo.label}`,
            'ok'
          );
        } else {
          setActionStatus(
            `Fetched ${fetched}/${keys.length} slots from ${meta.synthName} ${rangeInfo.label}`,
            'ok'
          );
        }
      } else {
        setActionStatus(
          `No SysEx responses received — check ${meta.synthName} MIDI OUT → From Synth`,
          'error'
        );
      }
    } finally {
      state.bankFetchResolver = null;
      state.bankTransferCancel = false;
      setBankProgress(false, 0, '', 'fetch');
    }
  }

  // ==================== STORE TO… MODAL ====================
  function openStoreToDialogAsync() {
    return new Promise((resolve) => {
      state.pendingStoreResolve = resolve;
      el.storeNameInput.value = currentPatchName() || '';
      dialogsApi.prepareStoreDialog(ctx, el);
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
    if (r) r(Boolean(stored));
  }

  // ==================== DISK FILE I/O & ARCHIVE BROWSER ====================
  function loadBankIntoWorkspace(bank, fileHandle = null, fileName = '') {
    state.workingBank = bank;
    state.activeFileHandle = fileHandle;
    state.activeFileName = fileName;
    state.fileDirty = false;
    storeMod.saveWorkingBank(bank);
    storeMod.saveRememberedFileHandle(fileHandle);

    const keys = bankStore.getSlotKeys(bank);
    const firstPopulated = keys.find((k) => !bankStore.getSlot(bank, k)?.empty);
    selectGroupSlot(firstPopulated !== undefined ? firstPopulated : keys[0], {
      skipConfirm: true,
      sendToSynth: false,
    });
  }

  const groupFileIO = createGroupFileIO({
    elements: { ...el, docDot: el.bankDocDot, docNameInput: el.bankNameInput },
    state,
    fileSuffix: '.json',
    getSuggestedFilename: (bank) =>
      suggestGroupFilename(
        meta.filePrefix,
        bank,
        addressing.getRangeInfo(bank),
        storeMod.sanitizeFilename
      ),
    syxInvalidMessage: meta.syxInvalidMessage,
    getWorkingBank: () => state.workingBank,
    serializeBankJson: storeMod.serializeBankJson,
    parseBankJson: storeMod.parseBankJson,
    decodeMultiSysEx: storeMod.decodeMultiSysEx,
    bankFromSysExPatches: (patches, name) =>
      supportsRanges
        ? storeMod.bankFromSysExPatches(patches, name, state.workingBank.groupId)
        : storeMod.bankFromSysExPatches(patches, name),
    encodeBankSysEx: storeMod.encodeBankSysEx,
    getSyxExportInfo: (bank, bytes) => bankStore.getSyxExportInfo(bank, bytes),
    saveRememberedFileHandle: storeMod.saveRememberedFileHandle,
    loadRememberedFileHandle: storeMod.loadRememberedFileHandle,
    guardUnsavedChanges,
    guardUnsavedGroup,
    beforeSave,
    onAfterSave: ({ fileName }) => {
      if (fileName) state.workingBank.name = fileName;
      for (const key of bankStore.getSlotKeys(state.workingBank)) {
        const slot = bankStore.getSlot(state.workingBank, key);
        if (slot && !slot.empty) slot.diskSynced = true;
      }
      storeMod.saveWorkingBank(state.workingBank);
      renderBankSidebar();
    },
    onBankLoaded: (bank, { isSyx, fileName, handle }) => {
      if (!isSyx && fileName) bank.name = fileName;
      if (handle) state.lastDirHandle = handle;
      for (const key of bankStore.getSlotKeys(bank)) {
        const slot = bankStore.getSlot(bank, key);
        if (slot) slot.diskSynced = !isSyx && Boolean(handle);
      }
      loadBankIntoWorkspace(bank, handle, handle ? fileName : '');
      setActionStatus(
        isSyx
          ? `Loaded ${storeMod.countPopulatedSlots(bank)} patches from ${fileName} (synth unchanged)`
          : `Opened group "${bank.name}" from ${fileName} (synth unchanged)`,
        'ok'
      );
    },
    isActive,
    setActionStatus,
  });

  const archiveBrowser = createArchiveBrowser({
    elements: el,
    syxInvalidMessage: meta.syxInvalidMessage,
    auditionTooltip: meta.auditionTooltip,
    getWorkingBank: () => state.workingBank,
    countPopulatedSlots: storeMod.countPopulatedSlots,
    getSlotCount: (bank) => bankStore.getSlotKeys(bank).length,
    getSlotEntries: (bank) =>
      bankStore.getSlotKeys(bank).map((key, idx) => {
        const slot = bankStore.getSlot(bank, key);
        const sm = addressing.getSlotMeta(bank, key);
        const fallbackName = !patchApi.separateName ? bankStore.getSlotPatch(slot)?.name || '' : '';
        return {
          key,
          numText: sm.archiveNumText ?? sm.numText ?? String(idx + 1).padStart(2, '0'),
          nameText: slot.empty ? '— empty —' : slot.name || fallbackName || `Slot ${sm.code}`,
          empty: Boolean(slot.empty),
          slot,
        };
      }),
    getDefaultDestValue: () => {
      const activeKey = addressing.isWritableOrigin(state.origin)
        ? addressing.originToGroupSlotKey(state.workingBank, state.origin)
        : null;
      const keys = bankStore.getSlotKeys(state.workingBank);
      return activeKey !== null ? activeKey : keys[0];
    },
    getDestLabel: (val) => {
      const key = Number(val);
      const sm = addressing.getSlotMeta(state.workingBank, key);
      return sm.code;
    },
    supportsFileSystemAccess: storeMod.supportsFileSystemAccess,
    pickOpenBankFile: storeMod.pickOpenBankFile,
    serializeBankJson: storeMod.serializeBankJson,
    parseBankJson: storeMod.parseBankJson,
    decodeMultiSysEx: storeMod.decodeMultiSysEx,
    bankFromSysExPatches: (patches, name) =>
      supportsRanges
        ? storeMod.bankFromSysExPatches(patches, name, state.workingBank.groupId)
        : storeMod.bankFromSysExPatches(patches, name),
    guardUnsavedScratch: guardUnsavedChanges,
    confirmReplaceGroup: (name) => guardUnsavedGroup(`load "${name}"`),
    onLoadWholeGroup: (cloned, name) => {
      loadBankIntoWorkspace(cloned, null, '');
      setActionStatus(`Loaded group "${name}" into workspace`, 'ok');
    },
    onAuditionSlot: ({ numText, slot }) => {
      if (!ensureMidiOut()) return;
      const p = bankStore.getSlotPatch(slot);
      const label = `${slot.name || (!patchApi.separateName ? p.name : '') || numText} (Audition)`;
      sendScratchLive(p, { label, quiet: false, isAudition: true });
      setActionStatus(`Auditioning "${slot.name || numText}" on ${meta.synthName}`, 'ok');
    },
    onPullSlot: ({ key: srcKey, numText, slot }, destVal) => {
      const keys = bankStore.getSlotKeys(state.workingBank);
      const destKey = keys.includes(Number(destVal)) ? Number(destVal) : keys[0];
      const target = bankStore.getSlot(state.workingBank, destKey);
      const sm = addressing.getSlotMeta(state.workingBank, destKey);
      const pulled = patchApi.clone(bankStore.getSlotPatch(slot));
      const now = new Date().toISOString();
      const label =
        slot.name || (!patchApi.separateName ? pulled.name : '') || `Pulled ${numText || srcKey}`;
      if (!patchApi.separateName) patchApi.setName(pulled, label);
      bankStore.setSlotPatch(target, pulled);
      target.name = label;
      target.notes = slot.notes || '';
      target.created = slot.created || now;
      target.updated = now;
      target.empty = false;
      target.synced = false;
      target.diskSynced = false;
      target.synthNeedsClear = false;
      markBankModified(true);
      renderBankSidebar();
      setActionStatus(`Pulled "${label}" into Group slot ${sm.code}`, 'ok');

      const curPos = keys.indexOf(destKey);
      for (let i = curPos + 1; i < keys.length; i++) {
        if (bankStore.getSlot(state.workingBank, keys[i])?.empty) return String(keys[i]);
      }
      return curPos + 1 < keys.length ? String(keys[curPos + 1]) : null;
    },
    setActionStatus,
  });

  // ==================== SINGLE SYX IMPORT / EXPORT ====================
  function exportSingleSyx() {
    const { bytes, filename, statusMsg } = patchApi.encodeSingleSyx(
      state.patch,
      state.origin,
      currentPatchName()
    );
    storeMod.triggerDownload(filename, bytes, 'application/octet-stream');
    setActionStatus(statusMsg || `Exported ${filename} (${bytes.length} bytes)`, 'ok');
  }

  async function importSingleOrBankSyx(file) {
    if (!file) return;
    if (!(await guardUnsavedChanges(`import ${file.name}`))) return;
    const patches = storeMod.decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
    if (patches.length === 0) {
      setActionStatus(meta.syxInvalidMessage, 'error');
      return;
    }
    if (patches.length > 1) {
      const baseName = file.name.replace(/\.(syx|bin)$/i, '');
      const imported = supportsRanges
        ? storeMod.bankFromSysExPatches(patches, baseName, state.workingBank.groupId)
        : storeMod.bankFromSysExPatches(patches, baseName);
      loadBankIntoWorkspace(imported, null, '');
      setActionStatus(
        `Imported ${storeMod.countPopulatedSlots(imported)} patches from ${file.name} into group`,
        'ok'
      );
      return;
    }
    const res = patchApi.onSingleSyxImported(patches[0], file.name);
    loadIntoScratch(res.patch, res.origin, {
      sendToSynth: true,
      patchName: res.patchName !== undefined ? res.patchName : null,
      statusMsg: res.statusMsg || `Imported "${file.name}" into Scratch`,
    });
  }

  // ==================== ENGINE CONTEXT ====================
  const ctx = {
    state,
    el,
    paramControls,
    kbdController,
    midiHost,
    idPrefix,
    byId,
    isActive,
    switchMode: (modeId, payload) => hostCtx?.switchMode?.(modeId, payload),
    getModeEngine: (modeId) => hostCtx?.getModeEngine?.(modeId),

    displayedPatch,
    markScratchChanged,
    syncDirtyAndPersist,
    loadIntoScratch,
    selectGroupSlot,
    storeScratchToAddress,
    guardUnsavedChanges,
    guardUnsavedGroup,
    refreshAllControls,
    refreshEnvelopes: updateAllEnvelopePreviews,
    refreshSysExPreview,
    refreshOriginDisplay,
    renderBankSidebar,
    openDeepDiveTab,
    flashFollowKnobsLed,
    onParamEdit: (id, rawVal, opts = {}) =>
      onUserParamChange(id, rawVal, opts.isFinal ?? true, {
        keepStash: Boolean(opts.keepStash),
        fromBadge: Boolean(opts.fromBadge),
      }),

    ensureMidiOut,
    sendRawMidi,
    syncHeldMidiLeds,
    scheduleLiveEdit,
    clearEditThrottle,
    sendScratchLive,
    logMidi,
    setActionStatus,

    hasActiveGroupFetch: () => Boolean(state.bankFetchResolver),
    resolveGroupFetch: (decoded) => {
      if (state.bankFetchResolver) {
        state.bankFetchResolver(decoded);
        return true;
      }
      return false;
    },
    clearPendingFetchTimer: () => {
      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }
    },
    startPendingFetchTimer: (label, timeoutMs = 2500) => {
      if (state.pendingFetchTimer) clearTimeout(state.pendingFetchTimer);
      state.pendingFetchTimer = setTimeout(() => {
        state.pendingFetchTimer = null;
        setActionStatus(
          `No SysEx reply for ${label} — check ${meta.synthName} MIDI OUT → From Synth`,
          'error'
        );
        logMidi('err', `Timed out waiting for ${label}`);
      }, timeoutMs);
    },
    handleFetchedPatch: ({
      patch: fetchedPatch,
      origin,
      patchName = null,
      isLiveSlot = false,
      checksumOk = true,
      statusMsg = '',
    }) => {
      if (state.pendingFetchTimer) {
        clearTimeout(state.pendingFetchTimer);
        state.pendingFetchTimer = null;
      }
      loadIntoScratch(fetchedPatch, origin, {
        sendToSynth: !isLiveSlot,
        patchName,
      });
      setActionStatus(
        statusMsg || `Fetched ${origin.label} into Scratch`,
        checksumOk ? 'ok' : 'error'
      );
    },
  };

  // ==================== STATIC SELECTS & EVENT WIRING ====================
  function populateStaticSelects() {
    if (!isSharedHost) {
      for (let ch = 1; ch <= 16; ch++) {
        const opt = document.createElement('option');
        opt.value = String(ch);
        opt.textContent = ch === defaultChannel ? `${ch} (def)` : String(ch);
        el.midiChannel.appendChild(opt);
      }
    }

    if (supportsRanges && addressing.ranges) {
      for (const g of addressing.ranges) {
        if (el.ramGroupSelect) {
          const opt = document.createElement('option');
          opt.value = String(g.id);
          opt.textContent = g.label;
          el.ramGroupSelect.appendChild(opt);
        }
        if (el.storeGroupRangeSelect) {
          const opt2 = document.createElement('option');
          opt2.value = String(g.id);
          opt2.textContent = g.label;
          el.storeGroupRangeSelect.appendChild(opt2);
        }
      }
    }

    dialogsApi.populateStaticSelects?.(ctx, el);
  }

  function bindEvents() {
    if (!isSharedHost) {
      midiHost.bind();
    }
    kbdController.bind();

    if (!isSharedHost) {
      window.addEventListener('focus', () => {
        windowFocused = true;
      });
      window.addEventListener('blur', () => {
        windowFocused = false;
        releaseKbdNotes(false);
      });
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          windowFocused = false;
          releaseKbdNotes(false);
        } else if (typeof document.hasFocus !== 'function' || document.hasFocus()) {
          windowFocused = true;
        }
      });

      el.midiChannel.addEventListener('change', () => {
        kbdController.releaseAll(false);
        releaseKbdNotes(false);
        state.channel = Number(el.midiChannel.value) || defaultChannel;
        el.midiChannel.blur();
        savePrefs();
        setActionStatus(`MIDI Channel set to ${state.channel}`);
      });
    }

    if (supportsFollowKnobs && el.chkFollowKnobs) {
      el.chkFollowKnobs.addEventListener('change', () => {
        state.followKnobs = el.chkFollowKnobs.checked;
        savePrefs();
        setActionStatus(
          state.followKnobs
            ? meta.followKnobsOnMsg || `Follow Knobs ON`
            : meta.followKnobsOffMsg || 'Follow Knobs OFF'
        );
      });
    }

    el.btnToggleSidebar.addEventListener('click', () => {
      state.sidebarOpen = !state.sidebarOpen;
      el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
      el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));
      savePrefs();
    });

    el.patchNameInput.addEventListener('input', () => {
      const val = el.patchNameInput.value.slice(0, 40);
      if (patchApi.separateName) {
        if (state.patchName !== val) {
          state.patchName = val;
          markScratchChanged();
        }
      } else if (patchApi.getName(state.patch, '') !== val) {
        patchApi.setName(state.patch, val);
        markScratchChanged();
      }
    });

    el.btnResend.addEventListener('click', () => {
      if (!ensureMidiOut()) return;
      if (sendScratchLive(state.patch, { label: `Resend ${state.origin.label}`, quiet: false })) {
        setActionStatus(`Resent "${state.origin.label}" to ${meta.synthName}`, 'ok');
      }
    });

    el.btnStoreOrigin.addEventListener('click', () => {
      if (!addressing.isWritableOrigin(state.origin)) return;
      storeScratchToAddress(addressing.originToAddress(state.origin), currentPatchName(), {
        writeToSynth: true,
      });
    });

    el.btnStoreTo.addEventListener('click', () => openStoreToDialogAsync());

    el.storeForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const { addr } = dialogsApi.readStoreDialogTarget(ctx, el);
      const name = el.storeNameInput.value;
      const writeToSynth = el.storeAlsoSynth ? el.storeAlsoSynth.checked : true;
      state.alsoStoreToSynth = writeToSynth;
      savePrefs();
      const ok = await storeScratchToAddress(addr, name, { writeToSynth });
      finishStoreDialog(ok);
    });
    el.storeAlsoSynth?.addEventListener('change', () => {
      if (el.btnStoreSubmit) {
        el.btnStoreSubmit.textContent = el.storeAlsoSynth.checked ? 'Store Patch' : 'Save in Group';
      }
    });
    el.btnStoreCancel.addEventListener('click', () => finishStoreDialog(false));
    el.storeDialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      finishStoreDialog(false);
    });

    // Fetch From… dialog
    el.btnFetchFrom.addEventListener('click', () => {
      dialogsApi.prepareFetchDialog(ctx, el);
      el.fetchDialog.showModal();
    });
    el.btnFetchClose.addEventListener('click', () => el.fetchDialog.close());
    el.btnFetchSelectOnly.addEventListener('click', async () => {
      if (!ensureMidiOut()) return;
      const target = dialogsApi.readFetchDialogTarget(ctx, el);
      await midiApi.selectOnSynth(ctx, target);
    });
    if (el.btnFetchEditBuf && midiApi.requestEditBufferFetch) {
      el.btnFetchEditBuf.addEventListener('click', async () => {
        el.fetchDialog.close();
        if (!(await guardUnsavedChanges('fetch Edit Buffer'))) return;
        midiApi.requestEditBufferFetch(ctx);
      });
    }
    el.btnFetchConfirm.addEventListener('click', async () => {
      const target = dialogsApi.readFetchDialogTarget(ctx, el);
      el.fetchDialog.close();
      if (!(await guardUnsavedChanges(`fetch ${target.label || 'preset'}`))) return;
      await midiApi.requestSingleFetch(ctx, target);
    });

    dialogsApi.bindDialogEvents?.(ctx, el);

    if (!isSharedHost) {
      if (el.btnOpenSetupGuide && el.setupGuideDialog) {
        el.btnOpenSetupGuide.addEventListener('click', () => openSetupGuide());
      }
      if (el.btnSetupClose && el.setupGuideDialog) {
        el.btnSetupClose.addEventListener('click', () => closeSetupGuide());
      }
      if (el.setupGuideDialog) {
        el.setupGuideDialog.addEventListener('cancel', (e) => {
          e.preventDefault();
          closeSetupGuide();
        });
      }
    }

    // Compare & Revert
    el.btnCompareScratch.addEventListener('click', toggleCompareOriginal);

    el.btnRevertScratch.addEventListener('click', () => {
      if (!state.scratchDirty) return;
      const wasComparing = state.comparingOriginal;
      loadIntoScratch(state.cleanPatch, state.origin, {
        sendToSynth: !wasComparing,
        patchName: patchApi.separateName ? state.cleanPatchName : null,
      });
      setActionStatus(`Reverted Scratch to ${state.origin.label}`, 'ok');
    });

    // Optional 1-Osc Mode shortcut
    if (oneOscMode) {
      const btn = document.getElementById(oneOscMode.buttonId);
      btn?.addEventListener('click', () => {
        if (state.comparingOriginal) return;
        oneOscMode.apply(ctx);
      });
    }

    // Deep Dive Tabs & height reservation (prevent vertical lurch on collapse)
    (paneRoot.querySelectorAll ? paneRoot : document).querySelectorAll('.deep-tab').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => openDeepDiveTab(tabBtn.dataset.tab, { scroll: false }));
    });
    if (el.deepDrawer) {
      let reservedDeepHeight = 0;
      const deepContent = el.deepDrawer.querySelector?.('.deep-content');
      const deepSummary = el.deepDrawer.querySelector?.('summary');

      // Reserve height synchronously BEFORE <details> removes [open], so the
      // browser never clamps window.scrollY before the async 'toggle' event fires.
      deepSummary?.addEventListener('click', () => {
        if (!document.body?.style) return;
        if (el.deepDrawer.open) {
          const h = deepContent?.offsetHeight || 0;
          if (h > reservedDeepHeight) reservedDeepHeight = h;
          if (reservedDeepHeight > 0) {
            document.body.style.paddingBottom = `${reservedDeepHeight}px`;
          }
        }
      });

      el.deepDrawer.addEventListener('toggle', () => {
        if (!document.body?.style) return;
        if (el.deepDrawer.open) {
          document.body.style.paddingBottom = '';
          const h = deepContent?.offsetHeight || 0;
          if (h > reservedDeepHeight) reservedDeepHeight = h;
        } else if (reservedDeepHeight > 0) {
          document.body.style.paddingBottom = `${reservedDeepHeight}px`;
        }
      });
    }

    // Init templates
    for (const tmpl of initTemplates) {
      const btn = document.getElementById(tmpl.buttonId);
      btn?.addEventListener('click', async () => {
        if (!(await guardUnsavedChanges(`load ${tmpl.label}`))) return;
        const p = tmpl.create();
        loadIntoScratch(p, addressing.makeNonRamOrigin('init', tmpl.label), {
          sendToSynth: true,
          patchName: patchApi.separateName ? (tmpl.patchName ?? tmpl.label) : null,
          statusMsg: tmpl.statusMsg || `Loaded ${tmpl.label} into Scratch`,
        });
      });
    }

    // Randomize
    if (randomize) {
      el.btnRandomize.addEventListener('click', async () => {
        if (!(await guardUnsavedChanges('load a random patch'))) return;
        const res = randomize(ctx);
        loadIntoScratch(res.patch, addressing.makeNonRamOrigin('random', res.originLabel), {
          sendToSynth: true,
          patchName: patchApi.separateName ? (res.patchName ?? res.originLabel) : null,
          statusMsg: res.statusMsg || `Generated random patch`,
        });
      });
    }

    // Single .syx Import/Export
    el.btnExportSyx.addEventListener('click', exportSingleSyx);
    el.btnImportSyx.addEventListener('click', () => el.fileImportSyx.click());
    el.fileImportSyx.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) importSingleOrBankSyx(f);
    });

    // Sidebar controls
    groupSidebar.bind();

    if (supportsRanges && el.ramGroupSelect) {
      el.ramGroupSelect.addEventListener('change', async () => {
        const prevId = state.workingBank.groupId;
        const nextGroup = addressing.getRangeInfo({ groupId: Number(el.ramGroupSelect.value) });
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

        const fresh = storeMod.createEmptyBank('', nextGroup.id);
        for (const key of bankStore.getSlotKeys(fresh)) {
          bankStore.setSlot(fresh, key, bankStore.makeBlankSlot(key));
        }
        state.workingBank = fresh;
        storeMod.saveWorkingBank(state.workingBank);
        groupFileIO.unlink(false);
        renderBankSidebar();

        if (state.midiIn && state.midiOut) {
          await fetchWholeGroupFromHardware({ skipGuard: true });
        } else {
          setActionStatus(`Switched to ${nextGroup.label} (connect From & To Synth to fetch)`);
        }
      });
    }

    el.btnSendBank.addEventListener('click', (e) => {
      if (supportsStoreToRange && e.altKey && !state.bankTransferActive && el.storeGroupDialog) {
        el.storeGroupRangeSelect.value = String(state.workingBank.groupId);
        el.storeGroupDialog.showModal();
        el.storeGroupRangeSelect.focus();
        return;
      }
      storeWholeGroupToHardware();
    });
    el.btnFetchBank.addEventListener('click', () => fetchWholeGroupFromHardware());

    if (supportsStoreToRange && el.storeGroupDialog) {
      el.btnStoreGroupCancel.addEventListener('click', () => el.storeGroupDialog.close());
      el.storeGroupForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const targetGroup = addressing.getRangeInfo({
          groupId: Number(el.storeGroupRangeSelect.value),
        });
        el.storeGroupDialog.close();
        state.workingBank.groupId = targetGroup.id;
        storeMod.saveWorkingBank(state.workingBank);
        renderBankSidebar();
        storeWholeGroupToHardware(targetGroup.id);
      });
    }

    el.btnBankNew?.addEventListener('click', async () => {
      if (!(await guardUnsavedChanges('start a new patch group'))) return;
      if (!(await guardUnsavedGroup('start a new patch group'))) return;
      const fresh = supportsRanges
        ? storeMod.createEmptyBank('', state.workingBank.groupId)
        : storeMod.createEmptyBank('');
      for (const key of bankStore.getSlotKeys(fresh)) {
        bankStore.setSlot(fresh, key, bankStore.makeBlankSlot(key));
      }
      loadBankIntoWorkspace(fresh, null, '');
      setActionStatus('Started fresh empty patch group', 'ok');
    });

    groupFileIO.bind();
    archiveBrowser.bind();

    el.btnCopySysex.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(el.sysexHexPreview.textContent);
        setActionStatus(`Copied ${meta.sysexCopyLabel || 'SysEx hex'} to clipboard`, 'ok');
      } catch {
        setActionStatus('Clipboard copy unavailable', 'error');
      }
    });
    el.btnClearLog.addEventListener('click', () => {
      el.midiLog.innerHTML = '';
    });

    uiApi.bindCustomEvents?.(ctx);
  }

  // ==================== BOOTSTRAP ====================
  async function boot() {
    if (!window.name) window.name = meta.windowName;
    populateStaticSelects();
    paramControls.build();
    uiApi.buildCustomControls?.(ctx);

    state.workingBank = storeMod.loadWorkingBank();

    const prefs = loadPrefs();
    if (prefs.channel >= 1 && prefs.channel <= 16) state.channel = prefs.channel;
    if (typeof prefs.kbdPlay === 'boolean') state.kbdPlay = prefs.kbdPlay;
    if (typeof prefs.kbdBaseNote === 'number' && prefs.kbdBaseNote >= 24 && prefs.kbdBaseNote <= 72) {
      state.kbdBaseNote = prefs.kbdBaseNote;
    }
    if (supportsFollowKnobs && typeof prefs.followKnobs === 'boolean') {
      state.followKnobs = prefs.followKnobs;
    }
    if (typeof prefs.sidebarOpen === 'boolean') state.sidebarOpen = prefs.sidebarOpen;
    if (typeof prefs.alsoStoreToSynth === 'boolean') state.alsoStoreToSynth = prefs.alsoStoreToSynth;
    if (typeof prefs.setupGuideDismissed === 'boolean') state.setupGuideDismissed = prefs.setupGuideDismissed;

    if (!isSharedHost) {
      el.midiChannel.value = String(state.channel);
    }
    el.chkKbdPlay.checked = state.kbdPlay;
    if (supportsFollowKnobs && el.chkFollowKnobs) {
      el.chkFollowKnobs.checked = state.followKnobs;
    }
    el.workspaceLayout.classList.toggle('sidebar-collapsed', !state.sidebarOpen);
    el.btnToggleSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));

    const savedScratch = storeMod.loadScratchState();
    if (savedScratch) {
      state.patch = savedScratch.patch;
      state.cleanPatch = savedScratch.cleanPatch;
      state.origin = savedScratch.origin;
      if (patchApi.separateName) {
        const activeKey = addressing.isWritableOrigin(savedScratch.origin)
          ? addressing.originToGroupSlotKey(state.workingBank, savedScratch.origin)
          : null;
        const fallbackName =
          activeKey !== null ? bankStore.getSlot(state.workingBank, activeKey)?.name || '' : '';
        state.patchName = savedScratch.patchName || fallbackName;
        state.cleanPatchName = savedScratch.cleanPatchName || state.patchName;
      }
      state.scratchDirty = savedScratch.dirty;
    } else {
      const seed = addressing.getDefaultInitialOrigin(state.workingBank);
      state.patch = patchApi.clone(seed.patch);
      state.cleanPatch = patchApi.clone(seed.patch);
      if (patchApi.separateName) {
        state.patchName = seed.patchName || '';
        state.cleanPatchName = seed.patchName || '';
      }
      state.origin = seed.origin;
      state.scratchDirty = false;
    }

    midiApi.onPatchLoadedIntoScratch?.(ctx, state.patch);
    refreshAllControls();
    renderBankSidebar();
    bindEvents();
    kbdController.updateDisplay();
    if (!isSharedHost) {
      midiHost.init();
    }
    await groupFileIO.restoreHandle();
    renderBankSidebar();
  }

  return {
    boot,
    ctx,
    state,
    driver,
    onSharedConnectionChange: (info) => {
      state.midiAccess = info.midiAccess;
      state.kbdIn = info.kbdIn;
      state.midiIn = info.midiIn;
      state.midiOut = info.midiOut;
      if (info.outChanged) {
        clearEditThrottle();
      }
      midiApi.onConnectionChange?.(ctx, info);
    },
    onSharedChannelChange: (ch) => {
      kbdController.releaseAll(false);
      state.channel = ch;
    },
    onSharedMidiMessage: (event) => midiApi.onMidiMessage(ctx, event),
    onExternalNotePlayed: (note, vel) => uiApi.onNotePlayed?.(ctx, note, vel),
    syncKbdPrefs: ({ kbdPlay, kbdBaseNote }) => {
      if (typeof kbdPlay === 'boolean') {
        state.kbdPlay = kbdPlay;
        if (el.chkKbdPlay) el.chkKbdPlay.checked = kbdPlay;
      }
      if (typeof kbdBaseNote === 'number') {
        state.kbdBaseNote = kbdBaseNote;
      }
      kbdController.updateDisplay();
    },
    releaseActiveNotes: () => kbdController.releaseAll(false),
    hasActiveKbdNotes: () =>
      Boolean(kbdController.hasActiveNotes?.()) || Boolean(uiApi.hasActiveNotes?.()),
  };
}

/**
 * Multi-Mode Rack Editor Shell (N >= 2 sibling megadivs under one shared Top Bar & MIDI Host).
 * Single-mode synths use createEditorEngine(driver) directly (the N = 1 case).
 */
export function createMultiModeEditor({ shared, modes, initialModeId = null }) {
  const initialIndex = Math.max(
    0,
    initialModeId ? modes.findIndex((m) => m.id === initialModeId) : 0
  );
  const normalizedModes = modes.map((m, i) => ({
    ...m,
    idPrefix: m.idPrefix !== undefined ? m.idPrefix : i === 0 ? '' : m.id,
  }));

  mountMultiModeChrome({ shared, modes: normalizedModes, activeModeIndex: initialIndex });

  const GLOBAL_KBD_PORT_STORAGE_KEY = 'webmidi-editors-kbd-in-v1';
  const KBD_PERF_CCS = new Set([1, 2, 4, 7, 10, 11, 64, 66, 67, 120, 121, 123]);
  const sharedMeta = shared.meta;
  const defaultChannel = sharedMeta.defaultChannel ?? 1;

  const topEl = {
    midiKbdIn: document.getElementById('midi-kbd-in'),
    midiIn: document.getElementById('midi-in'),
    midiOut: document.getElementById('midi-out'),
    ledMidiKbd: optById('led-midi-kbd'),
    ledMidiIn: optById('led-midi-in'),
    ledMidiOut: optById('led-midi-out'),
    midiChannel: document.getElementById('midi-channel'),
    btnRefreshMidi: document.getElementById('btn-refresh-midi'),
    midiStatus: document.getElementById('midi-status'),
    midiBanner: document.getElementById('midi-banner'),
    modeSwitch: optById('mode-switch'),
    modeStage: optById('mode-stage'),
    modeFlipper: optById('mode-flipper'),
    setupGuideDialog: optById('setup-guide-dialog'),
    chkSetupDontShow: optById('chk-setup-dont-show'),
    btnSetupClose: optById('btn-setup-close'),
    btnOpenSetupGuide: optById('btn-open-setup-guide'),
  };

  let activeModeId = normalizedModes[initialIndex].id;
  let flipTimer = null;
  let flipping = false;
  let channel = defaultChannel;
  let midiIn = null;
  let midiOut = null;
  let setupGuideDismissed = false;
  const kbdHeldNotes = new Map();
  let kbdSustainChannel = null;
  let windowFocused =
    !document.hidden && (typeof document.hasFocus === 'function' ? document.hasFocus() : true);
  const midiLedTimers = { kbd: null, in: null, out: null };
  const enginesById = new Map();
  const faceById = new Map();

  function getActiveEngine() {
    return enginesById.get(activeModeId);
  }

  function loadSharedPrefs() {
    try {
      return JSON.parse(localStorage.getItem(sharedMeta.prefsStorageKey) || '{}') || {};
    } catch {
      return {};
    }
  }

  function saveSharedPrefs(patch = {}) {
    try {
      const prev = loadSharedPrefs();
      const next = {
        ...prev,
        midiInName: midiIn?.name ?? prev.midiInName ?? '',
        midiOutName: midiOut?.name ?? prev.midiOutName ?? '',
        channel,
        setupGuideDismissed,
        ...patch,
      };
      localStorage.setItem(sharedMeta.prefsStorageKey, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }

  function loadGlobalKbdPortName() {
    try {
      return localStorage.getItem(GLOBAL_KBD_PORT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function saveGlobalKbdPortName(name) {
    try {
      localStorage.setItem(GLOBAL_KBD_PORT_STORAGE_KEY, name || '');
    } catch {
      // Ignore
    }
  }

  function syncHeldMidiLeds() {
    const extHeld = kbdHeldNotes.size > 0 || kbdSustainChannel !== null;
    let qwertyHeld = false;
    for (const eng of enginesById.values()) {
      if (eng.hasActiveKbdNotes()) {
        qwertyHeld = true;
        break;
      }
    }
    topEl.ledMidiKbd?.classList.toggle('held', extHeld);
    topEl.ledMidiOut?.classList.toggle('held', extHeld || qwertyHeld);
  }

  function blinkMidiLed(which, style = 'active') {
    const led =
      which === 'kbd' ? topEl.ledMidiKbd :
      which === 'in' ? topEl.ledMidiIn :
      which === 'out' ? topEl.ledMidiOut : null;
    if (!led) return;
    if (style === 'ignored') {
      if (!led.classList.contains('active')) led.classList.add('ignored');
    } else {
      led.classList.remove('ignored');
      led.classList.add('active');
    }
    if (midiLedTimers[which]) clearTimeout(midiLedTimers[which]);
    midiLedTimers[which] = setTimeout(() => {
      midiLedTimers[which] = null;
      led.classList.remove('active', 'ignored');
    }, 110);
  }

  function isWindowFocused() {
    if (!windowFocused || document.hidden) return false;
    if (typeof document.hasFocus === 'function') return document.hasFocus();
    return true;
  }

  function anyTransferActive() {
    for (const eng of enginesById.values()) {
      if (eng.state.bankTransferActive) return true;
    }
    return false;
  }

  function releaseKbdNotes(sendPanicCC = false) {
    let sentAny = false;
    if (midiOut && kbdHeldNotes.size > 0) {
      for (const [note, ch] of kbdHeldNotes) {
        try {
          midiOut.send([0x80 | ((ch - 1) & 0x0F), note & 0x7F, 0]);
          getActiveEngine()?.onExternalNotePlayed(note, 0);
          sentAny = true;
        } catch {
          // Ignore
        }
      }
    }
    kbdHeldNotes.clear();
    if (midiOut && kbdSustainChannel !== null) {
      try {
        midiOut.send([0xB0 | ((kbdSustainChannel - 1) & 0x0F), 64, 0]);
        sentAny = true;
      } catch {
        // Ignore
      }
    }
    kbdSustainChannel = null;
    syncHeldMidiLeds();
    if (sendPanicCC && midiOut) {
      try {
        midiOut.send([0xB0 | ((channel - 1) & 0x0F), 123, 0]);
        sentAny = true;
      } catch {
        // Ignore
      }
    }
    if (sentAny) blinkMidiLed('out');
  }

  function handleKbdMidiMessage(event) {
    const data = event?.data;
    if (!data || data.length === 0) return;
    const status = data[0];
    if (status >= 0xF0) return;
    if (!isWindowFocused()) return;

    blinkMidiLed('kbd');
    const busy = anyTransferActive();
    const type = status & 0xF0;
    const outStatus = type | ((channel - 1) & 0x0F);
    let outBytes = null;
    let noteEvent = null;

    if (type === 0x80 && data.length >= 3) {
      const note = data[1] & 0x7F;
      const ch = kbdHeldNotes.get(note) ?? channel;
      kbdHeldNotes.delete(note);
      outBytes = [0x80 | ((ch - 1) & 0x0F), note, data[2] & 0x7F];
      noteEvent = [note, 0];
    } else if (type === 0x90 && data.length >= 3) {
      const note = data[1] & 0x7F;
      const vel = data[2] & 0x7F;
      if (vel === 0) {
        const ch = kbdHeldNotes.get(note) ?? channel;
        kbdHeldNotes.delete(note);
        outBytes = [0x90 | ((ch - 1) & 0x0F), note, 0];
        noteEvent = [note, 0];
      } else if (!busy) {
        kbdHeldNotes.set(note, channel);
        outBytes = [outStatus, note, vel];
        noteEvent = [note, vel];
      }
    } else if (type === 0xA0 && data.length >= 3) {
      if (!busy) outBytes = [outStatus, data[1] & 0x7F, data[2] & 0x7F];
    } else if (type === 0xB0 && data.length >= 3) {
      const cc = data[1] & 0x7F;
      const val = data[2] & 0x7F;
      if (KBD_PERF_CCS.has(cc)) {
        if (cc === 120 || cc === 123) {
          kbdHeldNotes.clear();
          kbdSustainChannel = null;
          outBytes = [outStatus, cc, val];
        } else if (!busy) {
          if (cc === 64) kbdSustainChannel = val >= 64 ? channel : null;
          else if (cc === 121) kbdSustainChannel = null;
          outBytes = [outStatus, cc, val];
        }
      }
    } else if (type === 0xD0 && data.length >= 2) {
      if (!busy) outBytes = [outStatus, data[1] & 0x7F];
    } else if (type === 0xE0 && data.length >= 3) {
      if (!busy) outBytes = [outStatus, data[1] & 0x7F, data[2] & 0x7F];
    }

    syncHeldMidiLeds();
    if (noteEvent) {
      getActiveEngine()?.onExternalNotePlayed(noteEvent[0], noteEvent[1]);
    }
    if (!outBytes || !midiOut) return;
    try {
      midiOut.send(outBytes);
      blinkMidiLed('out');
    } catch {
      // Ignore
    }
  }

  function openSetupGuide() {
    if (!topEl.setupGuideDialog || topEl.setupGuideDialog.open) return;
    if (topEl.chkSetupDontShow) topEl.chkSetupDontShow.checked = Boolean(setupGuideDismissed);
    topEl.setupGuideDialog.showModal();
  }

  function closeSetupGuide() {
    if (!topEl.setupGuideDialog) return;
    if (topEl.chkSetupDontShow) {
      const next = Boolean(topEl.chkSetupDontShow.checked);
      if (next !== setupGuideDismissed) {
        setupGuideDismissed = next;
        saveSharedPrefs({ setupGuideDismissed });
      }
    }
    if (topEl.setupGuideDialog.open) topEl.setupGuideDialog.close();
  }

  const sharedMidiHost = createWebMidiHost({
    synthName: sharedMeta.hostSynthName || sharedMeta.synthName,
    readyLogMessage: sharedMeta.readyLogMessage || undefined,
    portNameMatch: sharedMeta.portNameMatch || undefined,
    elements: {
      midiKbdIn: topEl.midiKbdIn,
      midiIn: topEl.midiIn,
      midiOut: topEl.midiOut,
      btnRefreshMidi: topEl.btnRefreshMidi,
      midiStatus: topEl.midiStatus,
      midiBanner: topEl.midiBanner,
    },
    getSavedPortNames: () => {
      const p = loadSharedPrefs();
      return {
        kbdInName: loadGlobalKbdPortName(),
        inName: p.midiInName,
        outName: p.midiOutName,
      };
    },
    onMidiMessage: (event) => {
      const data = event?.data;
      const handled = getActiveEngine()?.onSharedMidiMessage(event);
      if (data?.length && data[0] < 0xF8) {
        blinkMidiLed('in', handled === false ? 'ignored' : 'active');
      }
    },
    onKbdMessage: handleKbdMidiMessage,
    onConnectionChange: (info) => {
      if (info.kbdChanged) releaseKbdNotes(false);
      midiIn = info.midiIn;
      midiOut = info.midiOut;
      if (info.outChanged) {
        kbdHeldNotes.clear();
        kbdSustainChannel = null;
        syncHeldMidiLeds();
      }
      if (info.userInitiated) {
        if (info.kbdChanged) saveGlobalKbdPortName(info.kbdIn?.name ?? '');
        if (info.inChanged || info.outChanged) saveSharedPrefs();
        if (info.kbdIn && info.midiIn && info.kbdIn.id === info.midiIn.id) {
          getActiveEngine()?.ctx.setActionStatus(
            `Keyboard matches From Synth — disable Local Control on ${sharedMeta.synthName} to avoid double notes`
          );
        }
      }
      for (const eng of enginesById.values()) {
        eng.onSharedConnectionChange(info);
      }
      if (info.outChanged && info.midiOut) {
        if (shared.chrome?.setupGuide?.logHint) {
          getActiveEngine()?.ctx.logMidi('info', shared.chrome.setupGuide.logHint);
        }
        if (topEl.setupGuideDialog && !setupGuideDismissed && !topEl.setupGuideDialog.open) {
          openSetupGuide();
        }
      }
    },
    logMidi: (type, msg, bytes) => getActiveEngine()?.ctx.logMidi(type, msg, bytes),
    setActionStatus: (text, tone) => getActiveEngine()?.ctx.setActionStatus(text, tone),
  });

  function updateModeButtons() {
    topEl.modeSwitch?.querySelectorAll?.('.mode-switch-btn').forEach((btn) => {
      const on = btn.dataset?.modeId === activeModeId;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function finishFlip(prevId, nextId) {
    if (flipTimer) {
      clearTimeout(flipTimer);
      flipTimer = null;
    }
    flipping = false;
    topEl.modeStage?.classList.remove('is-flipping');
    topEl.modeFlipper?.classList.remove('flip-forward', 'flip-reverse', 'flip-animating');
    for (const [id, face] of faceById) {
      face.classList.remove('flip-front', 'flip-back');
      face.classList.toggle('active', id === nextId);
      face.classList.toggle('inactive', id !== nextId);
    }
    if (prevId && prevId !== nextId) {
      if (document.body?.style) document.body.style.paddingBottom = '';
    }
  }

  function switchMode(targetId, payload = null) {
    if (!enginesById.has(targetId) || targetId === activeModeId) {
      if (payload && enginesById.has(targetId)) {
        const eng = enginesById.get(targetId);
        eng.driver.ui?.onModeEnter?.(eng.ctx, payload);
      }
      return false;
    }
    if (anyTransferActive()) {
      getActiveEngine()?.ctx.setActionStatus('Wait for active transfer to finish before switching mode', 'error');
      return false;
    }

    const prevId = activeModeId;
    const prevIdx = normalizedModes.findIndex((m) => m.id === prevId);
    const nextIdx = normalizedModes.findIndex((m) => m.id === targetId);
    const prevEng = enginesById.get(prevId);
    const nextEng = enginesById.get(targetId);

    prevEng?.releaseActiveNotes();
    releaseKbdNotes(false);

    if (flipping) finishFlip(prevId, activeModeId);

    activeModeId = targetId;
    updateModeButtons();

    prevEng?.driver.ui?.onModeLeave?.(prevEng.ctx);
    nextEng?.driver.ui?.onModeEnter?.(nextEng.ctx, payload);

    const prevFace = faceById.get(prevId);
    const nextFace = faceById.get(targetId);
    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate =
      !prefersReduced &&
      Boolean(topEl.modeStage && topEl.modeFlipper && prevFace && nextFace) &&
      typeof window.requestAnimationFrame === 'function' &&
      typeof getComputedStyle === 'function';

    if (!canAnimate) {
      finishFlip(prevId, targetId);
      return true;
    }

    flipping = true;
    const forward = nextIdx > prevIdx;
    topEl.modeStage.classList.add('is-flipping');
    prevFace.classList.remove('active', 'inactive');
    nextFace.classList.remove('active', 'inactive');
    prevFace.classList.add('flip-front');
    nextFace.classList.add('flip-back');
    topEl.modeFlipper.classList.remove('flip-forward', 'flip-reverse', 'flip-animating');
    void topEl.modeFlipper.offsetWidth;

    const onEnd = (e) => {
      if (e && e.target !== topEl.modeFlipper) return;
      topEl.modeFlipper.removeEventListener('transitionend', onEnd);
      finishFlip(prevId, targetId);
    };
    topEl.modeFlipper.addEventListener('transitionend', onEnd);
    topEl.modeFlipper.classList.add('flip-animating', forward ? 'flip-forward' : 'flip-reverse');
    flipTimer = setTimeout(() => {
      topEl.modeFlipper.removeEventListener('transitionend', onEnd);
      finishFlip(prevId, targetId);
    }, 620);

    return true;
  }

  for (const m of normalizedModes) {
    const faceEl = document.getElementById(`mode-face-${m.id}`);
    if (faceEl) faceById.set(m.id, faceEl);
    const eng = createEditorEngine(m.driver, {
      idPrefix: m.idPrefix,
      skipChromeMount: true,
      sharedMidiHost,
      isActive: () => activeModeId === m.id,
      syncHeldMidiLeds,
      blinkMidiLed,
      switchMode,
      getModeEngine: (id) => enginesById.get(id) || null,
      onKbdPrefChange: (prefs) => {
        for (const [id, other] of enginesById) {
          if (id !== m.id) other.syncKbdPrefs(prefs);
        }
      },
    });
    enginesById.set(m.id, eng);
  }

  async function boot() {
    if (!window.name && sharedMeta.windowName) window.name = sharedMeta.windowName;

    for (let ch = 1; ch <= 16; ch++) {
      const opt = document.createElement('option');
      opt.value = String(ch);
      opt.textContent = ch === defaultChannel ? `${ch} (def)` : String(ch);
      topEl.midiChannel.appendChild(opt);
    }

    const prefs = loadSharedPrefs();
    if (prefs.channel >= 1 && prefs.channel <= 16) channel = prefs.channel;
    if (typeof prefs.setupGuideDismissed === 'boolean') {
      setupGuideDismissed = prefs.setupGuideDismissed;
    }
    topEl.midiChannel.value = String(channel);

    sharedMidiHost.bind();
    window.addEventListener('focus', () => {
      windowFocused = true;
    });
    window.addEventListener('blur', () => {
      windowFocused = false;
      releaseKbdNotes(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        windowFocused = false;
        releaseKbdNotes(false);
      } else if (typeof document.hasFocus !== 'function' || document.hasFocus()) {
        windowFocused = true;
      }
    });

    topEl.midiChannel.addEventListener('change', () => {
      releaseKbdNotes(false);
      channel = Number(topEl.midiChannel.value) || defaultChannel;
      topEl.midiChannel.blur();
      saveSharedPrefs({ channel });
      for (const eng of enginesById.values()) {
        eng.onSharedChannelChange(channel);
      }
      getActiveEngine()?.ctx.setActionStatus(`MIDI Channel set to ${channel}`);
    });

    if (topEl.btnOpenSetupGuide && topEl.setupGuideDialog) {
      topEl.btnOpenSetupGuide.addEventListener('click', () => openSetupGuide());
    }
    if (topEl.btnSetupClose && topEl.setupGuideDialog) {
      topEl.btnSetupClose.addEventListener('click', () => closeSetupGuide());
    }
    if (topEl.setupGuideDialog) {
      topEl.setupGuideDialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        closeSetupGuide();
      });
    }

    topEl.modeSwitch?.querySelectorAll?.('.mode-switch-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.blur?.();
        switchMode(btn.dataset.modeId);
      });
    });

    for (const eng of enginesById.values()) {
      await eng.boot();
      eng.onSharedChannelChange(channel);
    }

    sharedMidiHost.init();
  }

  return {
    boot,
    switchMode,
    getActiveModeId: () => activeModeId,
    getModeEngine: (id) => enginesById.get(id) || null,
  };
}
