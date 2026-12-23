/**
 * Oberheim Matrix-1000 — 20-Slot Working Bank Store, Archive & File I/O
 *
 * Manages groups of 20 patches mapped to any of the 10 user-writable ranges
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
  bytesToPackedHex,
  packedHexToBytes,
} from '../common/bank-store-factory.js';

export {
  todayDateString,
  supportsFileSystemAccess,
  writeTextToHandle,
  triggerDownload,
  bytesToPackedHex,
  packedHexToBytes,
};

export const GROUP_SIZE = 20;
export const RAM_GROUPS = [
  { id: 0, bank: 0, start: 0,  label: '000–019 (Bank 0)', shortLabel: '000–019' },
  { id: 1, bank: 0, start: 20, label: '020–039 (Bank 0)', shortLabel: '020–039' },
  { id: 2, bank: 0, start: 40, label: '040–059 (Bank 0)', shortLabel: '040–059' },
  { id: 3, bank: 0, start: 60, label: '060–079 (Bank 0)', shortLabel: '060–079' },
  { id: 4, bank: 0, start: 80, label: '080–099 (Bank 0)', shortLabel: '080–099' },
  { id: 5, bank: 1, start: 0,  label: '100–119 (Bank 1)', shortLabel: '100–119' },
  { id: 6, bank: 1, start: 20, label: '120–139 (Bank 1)', shortLabel: '120–139' },
  { id: 7, bank: 1, start: 40, label: '140–159 (Bank 1)', shortLabel: '140–159' },
  { id: 8, bank: 1, start: 60, label: '160–179 (Bank 1)', shortLabel: '160–179' },
  { id: 9, bank: 1, start: 80, label: '180–199 (Bank 1)', shortLabel: '180–199' },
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
  const now = seedTemplate ? new Date().toISOString() : '';
  return {
    name: seedTemplate ? patch.name : '',
    notes: '',
    created: now,
    updated: now,
    patch,
    empty: !seedTemplate,
    synced: false,
    diskSynced: false,
    synthNeedsClear: false,
  };
}

export function createEmptyBank(name = '', groupId = 0) {
  const today = todayDateString();
  const g = getGroupInfo(groupId);
  const slots = [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    const seed = i === 0 ? 'saw' : i === 1 ? 'brass' : i === 2 ? 'pad' : null;
    slots.push(createEmptySlot(i, seed));
  }
  return {
    version: 1,
    synth: 'oberheim-matrix-1000',
    id: `m1k-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `matrix1000-${g.shortLabel.replace(/[^0-9]+/g, '-')}.json`,
    groupId: g.id,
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
    if (src && typeof src === 'object') {
      let cloned = null;
      if (typeof src.sysex === 'string' && src.sysex.trim()) {
        const syxBytes = packedHexToBytes(src.sysex);
        const decoded = syxBytes ? decodePatchSysEx(syxBytes) : null;
        if (decoded) cloned = decoded.patch;
      } else if (src.patch) {
        cloned = clonePatch(src.patch);
      }

      if (cloned && !src.empty) {
        const label = typeof src.name === 'string' ? src.name.slice(0, 40) : cloned.name;
        if (!cloned.name && label) cloned.name = normalizeHardwareName(label).trim();
        base.slots[i] = {
          name: label || '',
          notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
          created: typeof src.created === 'string' ? src.created : '',
          updated: typeof src.updated === 'string' ? src.updated : '',
          patch: cloned,
          empty: false,
          synced: Boolean(src.synced),
          diskSynced: Boolean(src.diskSynced),
          synthNeedsClear: false,
        };
      } else {
        const blank = createEmptySlot(i, null);
        blank.synthNeedsClear = Boolean(src.synthNeedsClear);
        base.slots[i] = blank;
      }
    } else if (rawSlots.length > 0) {
      base.slots[i] = createEmptySlot(i, null);
    }
  }
  return base;
}

const store = createBankStore({
  synthId: 'oberheim-matrix-1000',
  defaultExportName: 'Matrix-1000 Group',
  archiveIdPrefix: 'm1k-arch',
  workingBankKey: 'oberheim-m1000-working-bank-v1',
  archiveBanksKey: 'oberheim-m1000-bank-archive-v1',
  scratchStateKey: 'oberheim-m1000-scratch-v1',
  handleDbName: 'oberheim-m1000-fs-handles-v1',
  filenameFallback: 'matrix1000-group',
  openPickerDesc: 'Matrix-1000 Patch Group (.json) or SysEx (.syx)',
  savePickerDesc: 'Oberheim Matrix-1000 Patch Group JSON (.json)',
  jsonSlotsError: 'Not a valid Matrix-1000 patch group JSON file (missing "slots" array)',
  createEmptyBank,
  normalizeBank,
  forEachSlot: (bank, fn) => {
    for (let i = 0; i < GROUP_SIZE; i++) {
      fn(bank?.slots?.[i], i);
    }
  },
  getExportGroupId: (bank) => getGroupInfo(bank.groupId).id,
  serializeSlots: (bank) => {
    const g = getGroupInfo(bank.groupId);
    return bank.slots.slice(0, GROUP_SIZE).map((s, i) => {
      if (!s || s.empty) {
        return {
          name: '',
          notes: '',
          created: '',
          updated: '',
          empty: true,
          sysex: '',
        };
      }
      const syx = encodePatchSysEx(s.patch, {
        opcode: OPCODE_SINGLE_PATCH,
        patchNum: g.start + i,
      });
      return {
        name: s.name || s.patch?.name || '',
        notes: s.notes || '',
        created: s.created || '',
        updated: s.updated || '',
        empty: false,
        sysex: bytesToPackedHex(syx),
      };
    });
  },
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
  const now = new Date().toISOString();
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    bank.slots[idx] = {
      name: p.name || `Patch ${String(item.patchNum).padStart(2, '0')}`,
      notes: '',
      created: now,
      updated: now,
      patch: p,
      empty: false,
      synced: false,
      diskSynced: false,
    };
  });
  return bank;
}
