/**
 * Kawai K4 / K4r — 16-Slot Working Patch Group Store & File I/O
 *
 * Manages 16-slot patch groups mapped to the 4 Internal Single banks
 * (Bank A: A-1–A-16, Bank B: B-1–B-16, Bank C: C-1–C-16, Bank D: D-1–D-16).
 */

import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  SYSEX_LENGTH,
  formatSlotCode,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeBlockSinglesSysEx,
} from './k4r-midi.js';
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

export const GROUP_SIZE = PATCHES_PER_BANK; // 16

export const RAM_GROUPS = Array.from({ length: NUM_BANKS }, (_, bank) => {
  const startCode = formatSlotCode(bank, 0);
  const endCode = formatSlotCode(bank, GROUP_SIZE - 1);
  return {
    id: bank,
    bank,
    start: 0,
    label: `Bank ${BANK_LETTERS[bank]} (${startCode}–${endCode})`,
    shortLabel: `${startCode}-${endCode}`,
  };
});

export function getGroupInfo(groupId) {
  return RAM_GROUPS[Math.max(0, Math.min(RAM_GROUPS.length - 1, Number(groupId) || 0))];
}

export function slotToHardwareAddress(groupId, slotIdx) {
  const g = getGroupInfo(groupId);
  const patchNum = g.start + slotIdx;
  return {
    bank: g.bank,
    patchNum,
    code: formatSlotCode(g.bank, patchNum),
  };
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
    synth: 'kawai-k4r',
    id: `k4r-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `k4r-${g.shortLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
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
  synthId: 'kawai-k4r',
  defaultExportName: 'K4r Group',
  archiveIdPrefix: 'k4r-arch',
  workingBankKey: 'kawai-k4r-editor-working-bank-v1',
  archiveBanksKey: 'kawai-k4r-editor-archive-v1',
  scratchStateKey: 'kawai-k4r-editor-scratch-v1',
  handleDbName: 'kawai-k4r-editor-handles-v1',
  filenameFallback: 'k4r-group',
  openPickerDesc: 'K4r Patch Group (.json) or SysEx (.syx)',
  savePickerDesc: 'Kawai K4r Patch Group JSON (.json)',
  jsonSlotsError: 'Not a valid K4r patch group JSON file (missing "slots" array)',
  createEmptyBank,
  normalizeBank,
  forEachSlot: (bank, fn) => {
    for (let i = 0; i < GROUP_SIZE; i++) {
      fn(bank?.slots?.[i], i);
    }
  },
  getExportGroupId: (bank) => getGroupInfo(bank.groupId).id,
  serializeSlots: (bank) =>
    bank.slots.slice(0, GROUP_SIZE).map((s, i) => {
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
      const addr = slotToHardwareAddress(bank.groupId, i);
      const syx = encodePatchSysEx(s.patch, addr.bank, addr.patchNum, { channel: 1, toEditBuffer: false });
      return {
        name: s.name || s.patch?.name || '',
        notes: s.notes || '',
        created: s.created || '',
        updated: s.updated || '',
        empty: false,
        sysex: bytesToPackedHex(syx),
      };
    }),
  validateJsonSlots: (parsed) => Array.isArray(parsed.slots),
  normalizeScratch: (obj) => ({
    patch: clonePatch(obj.patch),
    cleanPatch: clonePatch(obj.cleanPatch || obj.patch),
    origin: obj.origin || { kind: 'init', bank: null, patchNum: null, label: 'Init Saw' },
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
} = store;

/**
 * Scan a .syx stream for 140-byte single dumps (20H / 23H) as well as
 * 64-patch Block Single dumps (21H) and All Patch dumps (22H).
 */
export function decodeMultiSysEx(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const patches = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] !== 0xf0) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < data.length && data[end] !== 0xf7) {
      end++;
    }
    if (end < data.length && data[end] === 0xf7) {
      const slice = data.subarray(i, end + 1);
      const single = decodePatchSysEx(slice);
      if (single) {
        patches.push(single);
      } else {
        const block = decodeBlockSinglesSysEx(slice);
        if (block) patches.push(...block);
      }
      i = end + 1;
    } else {
      break;
    }
  }
  return patches;
}

export function encodeBankSysEx(bank, channel = 1) {
  const g = getGroupInfo(bank.groupId);
  const activeIndices = [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    if (!bank.slots[i]?.empty) activeIndices.push(i);
  }
  const indices = activeIndices.length > 0 ? activeIndices : Array.from({ length: GROUP_SIZE }, (_, i) => i);

  const out = new Uint8Array(indices.length * SYSEX_LENGTH);
  indices.forEach((slotIdx, outIdx) => {
    const slot = bank.slots[slotIdx];
    const patch = slot?.patch || createInitPatch('saw');
    const msg = encodePatchSysEx(patch, g.bank, g.start + slotIdx, { channel, toEditBuffer: false });
    out.set(msg, outIdx * SYSEX_LENGTH);
  });
  return out;
}

export function bankFromSysExPatches(patches, bankName = 'Imported K4r SysEx', groupId = 0) {
  const bank = createEmptyBank(bankName, groupId);
  for (let i = 0; i < GROUP_SIZE; i++) {
    bank.slots[i] = createEmptySlot(i, null);
  }
  const subset = patches.slice(0, GROUP_SIZE);
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    const code = formatSlotCode(item.bank, item.patchNum);
    bank.slots[idx] = {
      name: p.name || `Patch ${code}`,
      notes: '',
      created: new Date().toISOString(),
      updated: new Date().toISOString(),
      patch: p,
      empty: false,
      synced: false,
      diskSynced: false,
      synthNeedsClear: false,
    };
  });
  return bank;
}
