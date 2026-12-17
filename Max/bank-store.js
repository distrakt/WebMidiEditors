/**
 * Sequential Circuits MAX — 20-Slot RAM Bank (80–99) Store, Archive & File I/O
 *
 * Handles:
 *  - Persistent working bank & dated bank archives in localStorage
 *  - .maxbank.json serialization/parsing (preserving patch names & notes)
 *  - Multi-message .syx bank encoding (20 x 37 = 740 bytes) & decoding (single, 20-slot, or 100-slot)
 *  - Chrome/Edge File System Access API with IndexedDB file handle persistence
 */

import {
  PARAMETERS,
  clampParam,
  createBasicSound,
  encodeSoundDumpSysEx,
  decodeSoundDumpSysEx,
  MAX_SYSEX_LENGTH,
} from './max-midi.js';

export const RAM_SLOT_MIN = 80;
export const RAM_SLOT_MAX = 99;
export const RAM_SLOT_COUNT = 20;

const WORKING_BANK_KEY = 'sci-max-working-bank-v1';
const ARCHIVE_BANKS_KEY = 'sci-max-bank-archive-v1';
const FS_DB_NAME = 'sci-max-fs-handles-v1';
const FS_STORE_NAME = 'handles';
const FS_ACTIVE_KEY = 'active-bank-file';

export function todayDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function cloneParams(params) {
  const out = {};
  for (const p of PARAMETERS) {
    out[p.id] = clampParam(p.id, params?.[p.id] ?? 0);
  }
  return out;
}

export function createEmptySlot(index = 80, isInitialSeed = false) {
  return {
    name: isInitialSeed ? 'Init Saw' : '',
    notes: '',
    params: createBasicSound('saw'),
    empty: !isInitialSeed,
    synced: false,
  };
}

export function createEmptyBank(name = '') {
  const today = todayDateString();
  const slots = {};
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    slots[s] = createEmptySlot(s, s === RAM_SLOT_MIN);
  }
  return {
    version: 1,
    synth: 'sci-max',
    id: `bank-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `${today} Working Bank`,
    created: today,
    updated: new Date().toISOString(),
    slots,
  };
}

/**
 * Normalize/validate a raw bank object (from localStorage or JSON file)
 * so every slot 80..99 exists with clamped parameter values.
 */
export function normalizeBank(raw) {
  const base = createEmptyBank(typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined);
  if (typeof raw?.id === 'string' && raw.id) base.id = raw.id;
  if (typeof raw?.created === 'string' && raw.created) base.created = raw.created;
  if (typeof raw?.updated === 'string' && raw.updated) base.updated = raw.updated;

  const rawSlots = raw?.slots && typeof raw.slots === 'object' ? raw.slots : {};
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const src = rawSlots[s] ?? rawSlots[String(s)];
    if (src && typeof src === 'object' && src.params) {
      base.slots[s] = {
        name: typeof src.name === 'string' ? src.name.slice(0, 40) : '',
        notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
        params: cloneParams(src.params),
        empty: Boolean(src.empty),
        synced: Boolean(src.synced),
      };
    } else if (s !== RAM_SLOT_MIN) {
      base.slots[s] = createEmptySlot(s, false);
    }
  }
  return base;
}

export function countPopulatedSlots(bank) {
  let count = 0;
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    if (bank?.slots?.[s] && !bank.slots[s].empty) count++;
  }
  return count;
}

// ==================== LOCALSTORAGE PERSISTENCE ====================
export function loadWorkingBank() {
  try {
    const raw = localStorage.getItem(WORKING_BANK_KEY);
    if (!raw) return createEmptyBank();
    return normalizeBank(JSON.parse(raw));
  } catch {
    return createEmptyBank();
  }
}

export function saveWorkingBank(bank) {
  bank.updated = new Date().toISOString();
  try {
    localStorage.setItem(WORKING_BANK_KEY, JSON.stringify(bank));
    return true;
  } catch {
    return false;
  }
}

export function loadArchiveBanks() {
  try {
    const raw = localStorage.getItem(ARCHIVE_BANKS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map((b) => normalizeBank(b));
  } catch {
    return [];
  }
}

export function saveArchiveBanks(banks) {
  try {
    localStorage.setItem(ARCHIVE_BANKS_KEY, JSON.stringify(banks));
    return true;
  } catch {
    return false;
  }
}

export function addBankToArchive(bank, archiveName) {
  const archives = loadArchiveBanks();
  const snapshot = normalizeBank(JSON.parse(JSON.stringify(bank)));
  snapshot.id = `arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  snapshot.name = (archiveName || bank.name || `${todayDateString()} Bank`).trim();
  snapshot.archivedAt = new Date().toISOString();
  // Mark synced false in archive snapshots (clean metadata)
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    snapshot.slots[s].synced = false;
  }
  archives.unshift(snapshot);
  saveArchiveBanks(archives);
  return { snapshot, archives };
}

export function deleteArchiveBank(bankId) {
  const archives = loadArchiveBanks().filter((b) => b.id !== bankId);
  saveArchiveBanks(archives);
  return archives;
}

// ==================== JSON & MULTI-SYSEX CODECS ====================
export function serializeBankJson(bank) {
  const clean = {
    version: 1,
    synth: 'sci-max',
    name: bank.name || `${todayDateString()} MAX Bank`,
    created: bank.created || todayDateString(),
    updated: new Date().toISOString(),
    slots: {},
  };
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const slot = bank.slots[s];
    clean.slots[s] = {
      name: slot.name || '',
      notes: slot.notes || '',
      empty: Boolean(slot.empty),
      params: cloneParams(slot.params),
    };
  }
  return JSON.stringify(clean, null, 2) + '\n';
}

export function parseBankJson(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !parsed.slots) {
    throw new Error('Not a valid MAX bank JSON file (missing "slots" object)');
  }
  return normalizeBank(parsed);
}

/**
 * Encode all 20 RAM slots (80..99) into a concatenated 740-byte .syx bank.
 */
export function encodeBankSysEx(bank) {
  const out = new Uint8Array(RAM_SLOT_COUNT * MAX_SYSEX_LENGTH);
  for (let i = 0; i < RAM_SLOT_COUNT; i++) {
    const slotNum = RAM_SLOT_MIN + i;
    const params = bank.slots[slotNum]?.params || createBasicSound('saw');
    const msg = encodeSoundDumpSysEx(slotNum, params);
    out.set(msg, i * MAX_SYSEX_LENGTH);
  }
  return out;
}

/**
 * Split and decode any .syx binary containing one or more F0..F7 messages.
 * Extracts all valid 37-byte MAX (0x08) or Six-Trak (0x05) sound dumps.
 */
export function decodeMultiSysEx(bytes) {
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
      const decoded = decodeSoundDumpSysEx(slice);
      if (decoded) patches.push(decoded);
      i = end + 1;
    } else {
      break;
    }
  }
  return patches;
}

/**
 * Build a normalized 20-slot bank object from a decoded array of SysEx patches.
 * - Prefers patches already numbered 80..99.
 * - If all patches are numbered 0..79 (e.g., an exported ROM subset), maps the first 20 sequentially into 80..99.
 */
export function bankFromSysExPatches(patches, bankName = 'Imported SysEx Bank') {
  const bank = createEmptyBank(bankName);
  // Start all 20 slots empty before filling
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    bank.slots[s] = createEmptySlot(s, false);
  }

  const ramPatches = patches.filter((p) => p.preset >= RAM_SLOT_MIN && p.preset <= RAM_SLOT_MAX);
  if (ramPatches.length > 0) {
    for (const p of ramPatches) {
      bank.slots[p.preset] = {
        name: `SysEx #${p.preset}`,
        notes: '',
        params: cloneParams(p.patch),
        empty: false,
        synced: false,
      };
    }
  } else {
    const subset = patches.slice(0, RAM_SLOT_COUNT);
    subset.forEach((p, idx) => {
      const slotNum = RAM_SLOT_MIN + idx;
      bank.slots[slotNum] = {
        name: `Patch #${String(p.preset).padStart(2, '0')}`,
        notes: '',
        params: cloneParams(p.patch),
        empty: false,
        synced: false,
      };
    });
  }
  return bank;
}

export function sanitizeFilename(name) {
  return (name || 'max-bank')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'max-bank';
}

// ==================== FILE SYSTEM ACCESS API & HANDLE CACHE ====================
export function supportsFileSystemAccess() {
  return typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function' && typeof window.showSaveFilePicker === 'function';
}

function openHandleDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(FS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FS_STORE_NAME)) {
        db.createObjectStore(FS_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRememberedFileHandle(handle) {
  try {
    const db = await openHandleDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(FS_STORE_NAME, 'readwrite');
      if (handle) {
        tx.objectStore(FS_STORE_NAME).put(handle, FS_ACTIVE_KEY);
      } else {
        tx.objectStore(FS_STORE_NAME).delete(FS_ACTIVE_KEY);
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal if IndexedDB unavailable
  }
}

export async function loadRememberedFileHandle() {
  try {
    const db = await openHandleDb();
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(FS_STORE_NAME, 'readonly');
      const req = tx.objectStore(FS_STORE_NAME).get(FS_ACTIVE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function writeTextToHandle(handle, text) {
  const perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') {
    const nextPerm = await handle.requestPermission({ mode: 'readwrite' });
    if (nextPerm !== 'granted') {
      throw new Error('Write permission denied for file');
    }
  }
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

export async function pickOpenBankFile() {
  const [handle] = await window.showOpenFilePicker({
    multiple: false,
    types: [
      {
        description: 'MAX Bank (.json) or SysEx (.syx)',
        accept: {
          'application/json': ['.json'],
          'application/octet-stream': ['.syx'],
        },
      },
    ],
  });
  const file = await handle.getFile();
  return { handle, file };
}

export async function pickSaveBankFile(suggestedName) {
  return window.showSaveFilePicker({
    suggestedName,
    types: [
      {
        description: 'Sequential Circuits MAX Bank JSON (.json)',
        accept: { 'application/json': ['.json'] },
      },
    ],
  });
}

export function triggerDownload(filename, data, mimeType = 'application/octet-stream') {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
