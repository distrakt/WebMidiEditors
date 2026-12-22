/**
 * Shared Bank Store Factory & Multi-SysEx Stream Framer
 *
 * Centralizes working-group / scratchpad / archive localStorage persistence,
 * File System Access API + IndexedDB handle wrappers, JSON serialization/parsing,
 * and 0xF0..0xF7 multi-patch SysEx stream framing across all synth editors.
 */

import {
  todayDateString,
  sanitizeFilename as sharedSanitizeFilename,
  supportsFileSystemAccess,
  createHandleStore,
  writeTextToHandle,
  pickOpenBankFile as sharedPickOpen,
  pickSaveBankFile as sharedPickSave,
  triggerDownload,
} from './file-io.js';

export {
  todayDateString,
  supportsFileSystemAccess,
  writeTextToHandle,
  triggerDownload,
};

/**
 * Pack raw MIDI/SysEx bytes into a compact single-line lowercase hex string.
 */
export function bytesToPackedHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Decode a packed hex string (ignoring whitespace) back into a Uint8Array.
 */
export function packedHexToBytes(hex) {
  const clean = String(hex ?? '').replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const byte = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) return null;
    out[i] = byte;
  }
  return out;
}

/**
 * Scan a byte buffer for concatenated 0xF0..0xF7 SysEx frames and decode each.
 */
export function decodeMultiSysExStream(bytes, decodeSingle) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const patches = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] !== 0xF0) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < data.length && data[end] !== 0xF7) {
      end++;
    }
    if (end < data.length && data[end] === 0xF7) {
      const slice = data.subarray(i, end + 1);
      const decoded = decodeSingle(slice);
      if (decoded) patches.push(decoded);
      i = end + 1;
    } else {
      break;
    }
  }
  return patches;
}

/**
 * Build the shared persistence, archive, file-picker, and JSON/SysEx store API
 * for a specific synthesizer editor while preserving its schema and storage keys.
 */
export function createBankStore({
  synthId,
  defaultExportName,
  archiveIdPrefix,
  stampArchivedAt = false,
  workingBankKey,
  archiveBanksKey,
  scratchStateKey,
  handleDbName,
  filenameFallback,
  openPickerDesc,
  savePickerDesc,
  jsonSlotsError,
  createEmptyBank,
  normalizeBank,
  forEachSlot,
  forEachAllSlots = null,
  serializeSlots,
  validateJsonSlots,
  getExportGroupId = null,
  normalizeScratch,
  decodeSingleSysEx,
}) {
  const handleStore = createHandleStore(handleDbName);

  function sanitizeFilename(name) {
    return sharedSanitizeFilename(name, filenameFallback);
  }

  const saveRememberedFileHandle = (h) => handleStore.save(h);
  const loadRememberedFileHandle = () => handleStore.load();
  const pickOpenBankFile = () => sharedPickOpen(openPickerDesc);
  const pickSaveBankFile = (name) => sharedPickSave(name, savePickerDesc);

  function countPopulatedSlots(bank) {
    let count = 0;
    forEachSlot(bank, (slot) => {
      if (slot && !slot.empty) count++;
    });
    return count;
  }

  function loadWorkingBank() {
    try {
      const raw = localStorage.getItem(workingBankKey);
      if (!raw) return createEmptyBank();
      return normalizeBank(JSON.parse(raw));
    } catch {
      return createEmptyBank();
    }
  }

  function saveWorkingBank(bank) {
    bank.updated = new Date().toISOString();
    try {
      localStorage.setItem(workingBankKey, JSON.stringify(bank));
      return true;
    } catch {
      return false;
    }
  }

  function loadScratchState() {
    try {
      const raw = localStorage.getItem(scratchStateKey);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || !obj.patch) return null;
      return normalizeScratch(obj);
    } catch {
      return null;
    }
  }

  function saveScratchState(payload) {
    try {
      localStorage.setItem(scratchStateKey, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }

  function loadArchiveBanks() {
    try {
      const raw = localStorage.getItem(archiveBanksKey);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr.map((b) => normalizeBank(b));
    } catch {
      return [];
    }
  }

  function saveArchiveBanks(banks) {
    try {
      localStorage.setItem(archiveBanksKey, JSON.stringify(banks));
      return true;
    } catch {
      return false;
    }
  }

  function addBankToArchive(bank, archiveName) {
    const archives = loadArchiveBanks();
    const snapshot = normalizeBank(JSON.parse(JSON.stringify(bank)));
    snapshot.id = `${archiveIdPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    snapshot.name = (archiveName || bank.name || `${todayDateString()} ${defaultExportName}`).trim();
    if (stampArchivedAt) {
      snapshot.archivedAt = new Date().toISOString();
    }
    (forEachAllSlots || forEachSlot)(snapshot, (slot) => {
      if (slot) slot.synced = false;
    });
    archives.unshift(snapshot);
    saveArchiveBanks(archives);
    return { snapshot, archives };
  }

  function deleteArchiveBank(bankId) {
    const archives = loadArchiveBanks().filter((b) => b.id !== bankId);
    saveArchiveBanks(archives);
    return archives;
  }

  function serializeBankJson(bank) {
    const clean = {
      version: 1,
      synth: synthId,
      name: bank.name || `${todayDateString()} ${defaultExportName}`,
    };
    if (getExportGroupId) {
      clean.groupId = getExportGroupId(bank);
    }
    clean.created = bank.created || todayDateString();
    clean.updated = new Date().toISOString();
    clean.slots = serializeSlots(bank);
    return JSON.stringify(clean, null, 2) + '\n';
  }

  function parseBankJson(text) {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error(jsonSlotsError);
    }
    if (typeof parsed.synth === 'string' && parsed.synth && parsed.synth !== synthId) {
      throw new Error(`This file is for "${parsed.synth}", not "${synthId}"`);
    }
    if (!validateJsonSlots(parsed)) {
      throw new Error(jsonSlotsError);
    }
    return normalizeBank(parsed);
  }

  function decodeMultiSysEx(bytes) {
    return decodeMultiSysExStream(bytes, decodeSingleSysEx);
  }

  return {
    sanitizeFilename,
    saveRememberedFileHandle,
    loadRememberedFileHandle,
    pickOpenBankFile,
    pickSaveBankFile,
    countPopulatedSlots,
    loadWorkingBank,
    saveWorkingBank,
    loadScratchState,
    saveScratchState,
    loadArchiveBanks,
    saveArchiveBanks,
    addBankToArchive,
    deleteArchiveBank,
    serializeBankJson,
    parseBankJson,
    decodeMultiSysEx,
  };
}
