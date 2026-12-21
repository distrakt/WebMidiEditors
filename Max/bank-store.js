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
  const now = isInitialSeed ? new Date().toISOString() : '';
  return {
    name: isInitialSeed ? 'Init Saw' : '',
    notes: '',
    created: now,
    updated: now,
    params: createBasicSound('saw'),
    empty: !isInitialSeed,
    synced: false,
    diskSynced: false,
    synthNeedsClear: false,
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
    name: name || 'max-80-98.json',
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
  const hasAnyRaw = Object.keys(rawSlots).length > 0;
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    const src = rawSlots[s] ?? rawSlots[String(s)];
    if (src && typeof src === 'object') {
      let cloned = null;
      if (typeof src.sysex === 'string' && src.sysex.trim()) {
        const syxBytes = packedHexToBytes(src.sysex);
        const decoded = syxBytes ? decodeSoundDumpSysEx(syxBytes) : null;
        if (decoded) cloned = cloneParams(decoded.patch);
      } else if (src.params) {
        cloned = cloneParams(src.params);
      }

      if (cloned && !src.empty) {
        base.slots[s] = {
          name: typeof src.name === 'string' ? src.name.slice(0, 40) : '',
          notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
          created: typeof src.created === 'string' ? src.created : '',
          updated: typeof src.updated === 'string' ? src.updated : '',
          params: cloned,
          empty: false,
          synced: Boolean(src.synced),
          diskSynced: Boolean(src.diskSynced),
          synthNeedsClear: false,
        };
      } else {
        const blank = createEmptySlot(s, false);
        blank.synthNeedsClear = Boolean(src.synthNeedsClear);
        base.slots[s] = blank;
      }
    } else if (hasAnyRaw || s !== RAM_SLOT_MIN) {
      base.slots[s] = createEmptySlot(s, false);
    }
  }
  return base;
}

const store = createBankStore({
  synthId: 'sci-max',
  defaultExportName: 'MAX Group',
  archiveIdPrefix: 'arch',
  stampArchivedAt: true,
  workingBankKey: 'sci-max-working-bank-v1',
  archiveBanksKey: 'sci-max-bank-archive-v1',
  scratchStateKey: 'sci-max-scratch-v1',
  handleDbName: 'sci-max-fs-handles-v1',
  filenameFallback: 'max-80-98',
  openPickerDesc: 'MAX Patch Group (.json) or SysEx (.syx)',
  savePickerDesc: 'Sequential Circuits MAX Patch Group JSON (.json)',
  jsonSlotsError: 'Not a valid MAX patch group JSON file (missing "slots" object)',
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
      if (!slot || slot.empty) {
        out[s] = {
          name: '',
          notes: '',
          created: '',
          updated: '',
          empty: true,
          sysex: '',
        };
      } else {
        const syx = encodeSoundDumpSysEx(s, slot.params);
        out[s] = {
          name: slot.name || '',
          notes: slot.notes || '',
          created: slot.created || '',
          updated: slot.updated || '',
          empty: false,
          sysex: bytesToPackedHex(syx),
        };
      }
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

export function bankFromSysExPatches(patches, bankName = 'Imported MAX SysEx') {
  const bank = createEmptyBank(bankName);
  for (let s = RAM_SLOT_MIN; s <= RAM_SLOT_MAX; s++) {
    bank.slots[s] = createEmptySlot(s, false);
  }

  const now = new Date().toISOString();
  const ramPatches = patches.filter((p) => p.preset >= RAM_SLOT_MIN && p.preset <= RAM_SLOT_MAX);
  if (ramPatches.length > 0) {
    for (const p of ramPatches) {
      bank.slots[p.preset] = {
        name: `SysEx #${p.preset}`,
        notes: '',
        created: now,
        updated: now,
        params: cloneParams(p.patch),
        empty: false,
        synced: false,
        diskSynced: false,
      };
    }
  } else {
    const subset = patches.slice(0, RAM_SLOT_COUNT);
    subset.forEach((p, idx) => {
      const slotNum = RAM_SLOT_MIN + idx;
      bank.slots[slotNum] = {
        name: `Patch #${String(p.preset).padStart(2, '0')}`,
        notes: '',
        created: now,
        updated: now,
        params: cloneParams(p.patch),
        empty: false,
        synced: false,
        diskSynced: false,
      };
    });
  }
  return bank;
}
