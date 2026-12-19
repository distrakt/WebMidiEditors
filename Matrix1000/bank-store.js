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
  createBankStore,
  todayDateString,
  supportsFileSystemAccess,
  writeTextToHandle,
  triggerDownload,
} from '../common/bank-store-factory.js';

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

const store = createBankStore({
  synthId: 'oberheim-matrix-1000',
  defaultExportName: 'Matrix Bank',
  archiveIdPrefix: 'm1k-arch',
  workingBankKey: 'oberheim-m1000-working-bank-v1',
  archiveBanksKey: 'oberheim-m1000-bank-archive-v1',
  scratchStateKey: 'oberheim-m1000-scratch-v1',
  handleDbName: 'oberheim-m1000-fs-handles-v1',
  filenameFallback: 'matrix1000-bank',
  openPickerDesc: 'Matrix-1000 Bank (.json) or SysEx (.syx)',
  savePickerDesc: 'Oberheim Matrix-1000 Bank JSON (.json)',
  jsonSlotsError: 'Not a valid Matrix-1000 bank JSON file (missing "slots" array)',
  createEmptyBank,
  normalizeBank,
  forEachSlot: (bank, fn) => {
    for (let i = 0; i < GROUP_SIZE; i++) {
      fn(bank?.slots?.[i], i);
    }
  },
  getExportGroupId: (bank) => getGroupInfo(bank.groupId).id,
  serializeSlots: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((s) => ({
      name: s.name || '',
      notes: s.notes || '',
      empty: Boolean(s.empty),
      patch: clonePatch(s.patch),
    })),
  validateJsonSlots: (parsed) => Array.isArray(parsed.slots),
  normalizeScratch: (obj) => ({
    patch: clonePatch(obj.patch),
    cleanPatch: clonePatch(obj.cleanPatch || obj.patch),
    origin: obj.origin || { kind: 'init', bank: null, patchNum: null, label: 'Init 1-Osc Saw' },
    dirty: Boolean(obj.dirty),
  }),
  decodeSingleSysEx: decodePatchSysEx,
});

export const {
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
} = store;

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
