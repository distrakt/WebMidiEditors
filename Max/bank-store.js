/**
 * Sequential Circuits MAX — 19-Slot User RAM Bank (80–98) Store, Archive & File I/O
 * Slot #99 is reserved as the live Scratchpad slot for instant atomic SysEx auditioning.
 */

import {
  PARAMETERS,
  clampParam,
  createBasicSound,
  encodeSoundDumpSysEx,
  decodeSoundDumpSysEx,
  MAX_SYSEX_LENGTH,
} from './max-midi.js';
import {
  todayDateString,
  sanitizeFilename as sharedSanitizeFilename,
  supportsFileSystemAccess,
  createHandleStore,
  writeTextToHandle,
  pickOpenBankFile as sharedPickOpen,
  pickSaveBankFile as sharedPickSave,
  triggerDownload,
} from '../common/file-io.js';

export {
  todayDateString,
  supportsFileSystemAccess,
  writeTextToHandle,
  triggerDownload,
};

export const RAM_SLOT_MIN = 80;
export const RAM_SLOT_MAX = 98;       // 19 user RAM slots (80–98)
export const RAM_SLOT_COUNT = 19;
export const SCRATCH_RAM_SLOT = 99;   // Reserved MAX RAM slot for live Scratchpad

const WORKING_BANK_KEY = 'sci-max-working-bank-v1';
const ARCHIVE_BANKS_KEY = 'sci-max-bank-archive-v1';
const SCRATCH_STATE_KEY = 'sci-max-scratch-v1';
const handleStore = createHandleStore('sci-max-fs-handles-v1');

export function sanitizeFilename(name) {
  return sharedSanitizeFilename(name, 'max-bank');
}

export const saveRememberedFileHandle = (h) => handleStore.save(h);
export const loadRememberedFileHandle = () => handleStore.load();
export const pickOpenBankFile = () => sharedPickOpen('MAX Bank (.json) or SysEx (.syx)');
export const pickSaveBankFile = (name) => sharedPickSave(name, 'Sequential Circuits MAX Bank JSON (.json)');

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

export function loadScratchState() {
  try {
    const raw = localStorage.getItem(SCRATCH_STATE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || !obj.patch) return null;
    return {
      patch: cloneParams(obj.patch),
      cleanPatch: cloneParams(obj.cleanPatch || obj.patch),
      patchName: typeof obj.patchName === 'string' ? obj.patchName.slice(0, 40) : '',
      cleanPatchName: typeof obj.cleanPatchName === 'string' ? obj.cleanPatchName.slice(0, 40) : '',
      origin: obj.origin || { kind: 'init', label: 'Init Saw', slot: null },
      dirty: Boolean(obj.dirty),
    };
  } catch {
    return null;
  }
}

export function saveScratchState({ patch, cleanPatch, patchName = '', cleanPatchName = '', origin, dirty }) {
  try {
    localStorage.setItem(
      SCRATCH_STATE_KEY,
      JSON.stringify({ patch, cleanPatch, patchName, cleanPatchName, origin, dirty })
    );
  } catch {
    // Ignore storage errors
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
 * Encode user RAM slots 80..98 into a concatenated 703-byte .syx bank (19 x 37 bytes).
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

export function bankFromSysExPatches(patches, bankName = 'Imported SysEx Bank') {
  const bank = createEmptyBank(bankName);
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
