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

export const RAM_SLOT_MIN = 80;
export const RAM_SLOT_MAX = 98;       // 19 user RAM slots (80–98)
export const RAM_SLOT_COUNT = 19;
export const SCRATCH_RAM_SLOT = 99;   // Reserved MAX RAM slot for live Scratchpad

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

const store = createBankStore({
  synthId: 'sci-max',
  defaultExportName: 'MAX Bank',
  archiveIdPrefix: 'arch',
  stampArchivedAt: true,
  workingBankKey: 'sci-max-working-bank-v1',
  archiveBanksKey: 'sci-max-bank-archive-v1',
  scratchStateKey: 'sci-max-scratch-v1',
  handleDbName: 'sci-max-fs-handles-v1',
  filenameFallback: 'max-bank',
  openPickerDesc: 'MAX Bank (.json) or SysEx (.syx)',
  savePickerDesc: 'Sequential Circuits MAX Bank JSON (.json)',
  jsonSlotsError: 'Not a valid MAX bank JSON file (missing "slots" object)',
  createEmptyBank,
  normalizeBank,
  forEachSlot: (bank, fn) => {
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      fn(bank?.slots?.[s], s);
    }
  },
  serializeSlots: (bank) => {
    const out = {};
    for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
      const slot = bank.slots[s];
      out[s] = {
        name: slot.name || '',
        notes: slot.notes || '',
        empty: Boolean(slot.empty),
        params: cloneParams(slot.params),
      };
    }
    return out;
  },
  validateJsonSlots: (parsed) => Boolean(parsed.slots),
  normalizeScratch: (obj) => ({
    patch: cloneParams(obj.patch),
    cleanPatch: cloneParams(obj.cleanPatch || obj.patch),
    patchName: typeof obj.patchName === 'string' ? obj.patchName.slice(0, 40) : '',
    cleanPatchName: typeof obj.cleanPatchName === 'string' ? obj.cleanPatchName.slice(0, 40) : '',
    origin: obj.origin || { kind: 'init', label: 'Init Saw', slot: null },
    dirty: Boolean(obj.dirty),
  }),
  decodeSingleSysEx: decodeSoundDumpSysEx,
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
  loadArchiveBanks,
  saveArchiveBanks,
  addBankToArchive,
  deleteArchiveBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
} = store;

export function saveScratchState({ patch, cleanPatch, patchName = '', cleanPatchName = '', origin, dirty }) {
  store.saveScratchState({ patch, cleanPatch, patchName, cleanPatchName, origin, dirty });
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
