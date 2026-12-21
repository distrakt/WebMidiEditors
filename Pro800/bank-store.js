/**
 * Behringer PRO-800 — 20-Slot Working RAM Group Store, Archive & File I/O
 *
 * Manages working groups across all 399 writable Pro-800 user RAM slots
 * (A00–D98). Slot D99 (399) is reserved as the live Scratchpad so full-patch
 * auditioning never overwrites a user slot.
 */

import {
  BANK_LETTERS,
  PATCH_SYSEX_LENGTH,
  SCRATCH_SLOT,
  MAX_USER_SLOT,
  EMPTY_SENTINEL_NAME,
  isEmptySentinelName,
  formatSlotCode,
  createInitPatch,
  clonePatch,
  encodePatchSysEx,
  decodePatchSysEx,
} from './pro800-midi.js';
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

export const MAX_GROUP_SIZE = 20;

// 20 groups spanning A00–D98 (group 19 has 19 slots: D80–D98; D99 = Scratch)
export const RAM_GROUPS = (() => {
  const groups = [];
  let id = 0;
  for (let b = 0; b < 4; b++) {
    const letter = BANK_LETTERS[b];
    for (let start = 0; start < 100; start += 20) {
      const isLast = b === 3 && start === 80;
      const count = isLast ? 19 : 20;
      const end = start + count - 1;
      const startStr = `${letter}${String(start).padStart(2, '0')}`;
      const endStr = `${letter}${String(end).padStart(2, '0')}`;
      const shortLabel = `${startStr}–${endStr}`;
      groups.push({
        id,
        bank: b,
        start,
        count,
        baseSlot: b * 100 + start,
        shortLabel,
        label: isLast
          ? `${shortLabel} (19 · D99 Scratch)`
          : `${shortLabel} (Bank ${letter})`,
      });
      id++;
    }
  }
  return groups;
})();

export function getGroupInfo(groupId) {
  return RAM_GROUPS[Math.max(0, Math.min(RAM_GROUPS.length - 1, Number(groupId) || 0))];
}

export function getGroupSlotCount(groupId) {
  return getGroupInfo(groupId).count;
}

export function slotToHardwareAddress(groupId, slotIdx) {
  const g = getGroupInfo(groupId);
  const patchNum = g.start + slotIdx;
  const fullSlot = g.bank * 100 + patchNum;
  return {
    bank: g.bank,
    patchNum,
    fullSlot,
    code: formatSlotCode(fullSlot),
  };
}

export function createEmptySlot(seedTemplate = null) {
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
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
    const seed = i === 0 ? 'saw' : i === 1 ? 'brass' : i === 2 ? 'pad' : null;
    slots.push(createEmptySlot(seed));
  }
  return {
    version: 1,
    synth: 'behringer-pro-800',
    id: `p800-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `pro800-${g.shortLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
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
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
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

      if (cloned) {
        const label = typeof src.name === 'string' ? src.name.slice(0, 40) : cloned.name;
        const isEmpty = Boolean(src.empty) || isEmptySentinelName(label) || isEmptySentinelName(cloned.name);
        if (isEmpty) {
          cloned.name = '';
          base.slots[i] = {
            name: '',
            notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
            created: '',
            updated: '',
            patch: cloned,
            empty: true,
            synced: Boolean(src.synced),
            diskSynced: Boolean(src.diskSynced),
            synthNeedsClear: Boolean(src.synthNeedsClear),
          };
        } else {
          if (!cloned.name && label) cloned.name = label;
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
        }
      } else {
        const blank = createEmptySlot(null);
        blank.synthNeedsClear = Boolean(src.synthNeedsClear);
        base.slots[i] = blank;
      }
    } else if (rawSlots.length > 0) {
      base.slots[i] = createEmptySlot(null);
    }
  }
  return base;
}

const store = createBankStore({
  synthId: 'behringer-pro-800',
  defaultExportName: 'Pro-800 Group',
  archiveIdPrefix: 'p800-arch',
  workingBankKey: 'behringer-pro800-working-bank-v1',
  archiveBanksKey: 'behringer-pro800-bank-archive-v1',
  scratchStateKey: 'behringer-pro800-scratch-v1',
  handleDbName: 'behringer-pro800-fs-handles-v1',
  filenameFallback: 'pro800-group',
  openPickerDesc: 'Pro-800 Patch Group (.json) or SysEx (.syx)',
  savePickerDesc: 'Behringer Pro-800 Patch Group JSON (.json)',
  jsonSlotsError: 'Not a valid Pro-800 patch group JSON file (missing "slots" array)',
  createEmptyBank,
  normalizeBank,
  forEachSlot: (bank, fn) => {
    const count = getGroupSlotCount(bank?.groupId ?? 0);
    for (let i = 0; i < count; i++) {
      fn(bank?.slots?.[i], i);
    }
  },
  forEachAllSlots: (bank, fn) => {
    for (let i = 0; i < MAX_GROUP_SIZE; i++) {
      fn(bank?.slots?.[i], i);
    }
  },
  getExportGroupId: (bank) => getGroupInfo(bank.groupId).id,
  serializeSlots: (bank) => {
    const g = getGroupInfo(bank.groupId);
    return bank.slots.slice(0, g.count).map((s, i) => {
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
      const patchCopy = clonePatch(s.patch);
      if (s.name && !patchCopy.name) patchCopy.name = s.name;
      const hwSlot = Math.min(MAX_USER_SLOT, g.baseSlot + i);
      const syx = encodePatchSysEx(patchCopy, hwSlot);
      return {
        name: s.name || patchCopy.name || '',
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
    origin: obj.origin || { kind: 'init', slot: null, label: 'Init 1-Osc Saw' },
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
  const out = new Uint8Array(g.count * PATCH_SYSEX_LENGTH);
  for (let i = 0; i < g.count; i++) {
    const slot = bank.slots[i];
    const patch = slot?.patch ? clonePatch(slot.patch) : createInitPatch('saw');
    if (slot?.empty) {
      patch.name = EMPTY_SENTINEL_NAME;
    } else if (slot?.name && !patch.name) {
      patch.name = slot.name;
    }
    const hwSlot = Math.min(MAX_USER_SLOT, g.baseSlot + i);
    const msg = encodePatchSysEx(patch, hwSlot);
    out.set(msg, i * PATCH_SYSEX_LENGTH);
  }
  return out;
}

export function bankFromSysExPatches(patches, bankName = 'Imported Pro-800 SysEx', groupId = 0) {
  const bank = createEmptyBank(bankName, groupId);
  const count = getGroupSlotCount(groupId);
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
    bank.slots[i] = createEmptySlot(null);
  }
  const filtered = patches.filter((item) => item.slot !== SCRATCH_SLOT);
  const subset = (filtered.length > 0 ? filtered : patches).slice(0, count);
  const now = new Date().toISOString();
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    if (isEmptySentinelName(p.name)) {
      bank.slots[idx] = createEmptySlot(null);
      return;
    }
    bank.slots[idx] = {
      name: p.name || `Patch ${formatSlotCode(item.slot)}`,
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
