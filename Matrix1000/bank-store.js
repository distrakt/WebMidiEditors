/**
 * Oberheim Matrix-1000 — 20-Slot Working Bank Store, Archive & File I/O
 *
 * Manages groups of 20 patches mapped to any of the 10 writable RAM ranges
 * in Matrix-1000 Banks 0–1 (000–019 through 180–199).
 */

import {
  OPCODE_SINGLE_PATCH,
  PATCH_SYSEX_LENGTH,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  encodePatchSysEx,
  decodePatchSysEx,
} from './matrix1000-midi.js';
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

export const GROUP_SIZE = 20;
export const RAM_GROUPS = [
  { id: 0, bank: 0, start: 0,  label: '000–019 (Bank 0)' },
  { id: 1, bank: 0, start: 20, label: '020–039 (Bank 0)' },
  { id: 2, bank: 0, start: 40, label: '040–059 (Bank 0)' },
  { id: 3, bank: 0, start: 60, label: '060–079 (Bank 0)' },
  { id: 4, bank: 0, start: 80, label: '080–099 (Bank 0)' },
  { id: 5, bank: 1, start: 0,  label: '100–119 (Bank 1)' },
  { id: 6, bank: 1, start: 20, label: '120–139 (Bank 1)' },
  { id: 7, bank: 1, start: 40, label: '140–159 (Bank 1)' },
  { id: 8, bank: 1, start: 60, label: '160–179 (Bank 1)' },
  { id: 9, bank: 1, start: 80, label: '180–199 (Bank 1)' },
];

const WORKING_BANK_KEY = 'oberheim-m1000-working-bank-v1';
const ARCHIVE_BANKS_KEY = 'oberheim-m1000-bank-archive-v1';
const SCRATCH_STATE_KEY = 'oberheim-m1000-scratch-v1';
const handleStore = createHandleStore('oberheim-m1000-fs-handles-v1');

export function sanitizeFilename(name) {
  return sharedSanitizeFilename(name, 'matrix1000-bank');
}

export const saveRememberedFileHandle = (h) => handleStore.save(h);
export const loadRememberedFileHandle = () => handleStore.load();
export const pickOpenBankFile = () => sharedPickOpen('Matrix-1000 Bank (.json) or SysEx (.syx)');
export const pickSaveBankFile = (name) => sharedPickSave(name, 'Oberheim Matrix-1000 Bank JSON (.json)');

export function getGroupInfo(groupId) {
  return RAM_GROUPS[Math.max(0, Math.min(RAM_GROUPS.length - 1, Number(groupId) || 0))];
}

export function slotToHardwareAddress(groupId, slotIdx) {
  const g = getGroupInfo(groupId);
  const patchNum = g.start + slotIdx;
  const fullNum = g.bank * 100 + patchNum;
  return { bank: g.bank, patchNum, fullNum };
}

export function createEmptySlot(index = 0, seedTemplate = null) {
  const patch = createInitPatch(seedTemplate || 'saw');
  if (!seedTemplate) patch.name = '';
  return {
    name: seedTemplate ? patch.name : '',
    notes: '',
    patch,
    empty: !seedTemplate,
    synced: false,
  };
}

export function createEmptyBank(name = '', groupId = 0) {
  const today = todayDateString();
  const slots = [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    const seed = i === 0 ? 'saw' : i === 1 ? 'brass' : i === 2 ? 'pad' : null;
    slots.push(createEmptySlot(i, seed));
  }
  return {
    version: 1,
    synth: 'oberheim-matrix-1000',
    id: `m1k-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `${today} Matrix Bank`,
    groupId: getGroupInfo(groupId).id,
    created: today,
    updated: new Date().toISOString(),
    slots,
  };
}

export function normalizeBank(raw) {
  const gId = getGroupInfo(raw?.groupId ?? 0).id;
  const base = createEmptyBank(
    typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined,
    gId
  );
  if (typeof raw?.id === 'string' && raw.id) base.id = raw.id;
  if (typeof raw?.created === 'string' && raw.created) base.created = raw.created;
  if (typeof raw?.updated === 'string' && raw.updated) base.updated = raw.updated;

  const rawSlots = Array.isArray(raw?.slots) ? raw.slots : [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    const src = rawSlots[i];
    if (src && typeof src === 'object' && src.patch) {
      const cloned = clonePatch(src.patch);
      const label = typeof src.name === 'string' ? src.name.slice(0, 40) : cloned.name;
      if (!cloned.name && label) cloned.name = normalizeHardwareName(label).trim();
      base.slots[i] = {
        name: label || '',
        notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
        patch: cloned,
        empty: Boolean(src.empty),
        synced: Boolean(src.synced),
      };
    } else if (rawSlots.length > 0) {
      base.slots[i] = createEmptySlot(i, null);
    }
  }
  return base;
}

export function countPopulatedSlots(bank) {
  let count = 0;
  for (let i = 0; i < GROUP_SIZE; i++) {
    if (bank?.slots?.[i] && !bank.slots[i].empty) count++;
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
      patch: clonePatch(obj.patch),
      cleanPatch: clonePatch(obj.cleanPatch || obj.patch),
      origin: obj.origin || { kind: 'init', bank: null, patchNum: null, label: 'Init 1-Osc Saw' },
      dirty: Boolean(obj.dirty),
    };
  } catch {
    return null;
  }
}

export function saveScratchState({ patch, cleanPatch, origin, dirty }) {
  try {
    localStorage.setItem(
      SCRATCH_STATE_KEY,
      JSON.stringify({ patch, cleanPatch, origin, dirty })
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
  snapshot.id = `m1k-arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  snapshot.name = (archiveName || bank.name || `${todayDateString()} Matrix Bank`).trim();
  for (let i = 0; i < GROUP_SIZE; i++) {
    snapshot.slots[i].synced = false;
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
    synth: 'oberheim-matrix-1000',
    name: bank.name || `${todayDateString()} Matrix Bank`,
    groupId: getGroupInfo(bank.groupId).id,
    created: bank.created || todayDateString(),
    updated: new Date().toISOString(),
    slots: bank.slots.slice(0, GROUP_SIZE).map((s) => ({
      name: s.name || '',
      notes: s.notes || '',
      empty: Boolean(s.empty),
      patch: clonePatch(s.patch),
    })),
  };
  return JSON.stringify(clean, null, 2) + '\n';
}

export function parseBankJson(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slots)) {
    throw new Error('Not a valid Matrix-1000 bank JSON file (missing "slots" array)');
  }
  return normalizeBank(parsed);
}

export function encodeBankSysEx(bank) {
  const g = getGroupInfo(bank.groupId);
  const out = new Uint8Array(GROUP_SIZE * PATCH_SYSEX_LENGTH);
  for (let i = 0; i < GROUP_SIZE; i++) {
    const patch = bank.slots[i]?.patch || createInitPatch('saw');
    const msg = encodePatchSysEx(patch, {
      opcode: OPCODE_SINGLE_PATCH,
      patchNum: g.start + i,
    });
    out.set(msg, i * PATCH_SYSEX_LENGTH);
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
      const decoded = decodePatchSysEx(slice);
      if (decoded) patches.push(decoded);
      i = end + 1;
    } else {
      break;
    }
  }
  return patches;
}

export function bankFromSysExPatches(patches, bankName = 'Imported Matrix SysEx', groupId = 0) {
  const bank = createEmptyBank(bankName, groupId);
  for (let i = 0; i < GROUP_SIZE; i++) {
    bank.slots[i] = createEmptySlot(i, null);
  }
  const subset = patches.slice(0, GROUP_SIZE);
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    bank.slots[idx] = {
      name: p.name || `Patch ${String(item.patchNum).padStart(2, '0')}`,
      notes: '',
      patch: p,
      empty: false,
      synced: false,
    };
  });
  return bank;
}
