/**
 * Roland JP-8000 — 16-Slot Working Patch Group Store & File I/O
 *
 * Manages 16-slot patch groups mapped cleanly across the JP-8000's 128 User Patches
 * (8 groups of 16: A11–A28, A31–A48, A51–A68, A71–A88, B11–B28, B31–B48, B51–B68, B71–B88).
 */

import {
  NUM_USER_PATCHES,
  PATCH_SYSEX_TOTAL_LEN,
  formatSlotCode,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  encodePatchSysEx,
  decodePatchSysExStream,
} from './jp8000-midi.js';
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

export const GROUP_SIZE = 16;
const NUM_GROUPS = NUM_USER_PATCHES / GROUP_SIZE; // 8

export const RAM_GROUPS = [];
for (let g = 0; g < NUM_GROUPS; g++) {
  const start = g * GROUP_SIZE;
  const startCode = formatSlotCode(start);
  const endCode = formatSlotCode(start + GROUP_SIZE - 1);
  const bankLabel = start < 64 ? 'User Bank A' : 'User Bank B';
  RAM_GROUPS.push({
    id: g,
    start,
    label: `${bankLabel} (${startCode}–${endCode})`,
    shortLabel: `${startCode}-${endCode}`,
  });
}

export function getGroupInfo(groupId) {
  return RAM_GROUPS[Math.max(0, Math.min(RAM_GROUPS.length - 1, Number(groupId) || 0))];
}

export function slotToHardwareAddress(groupId, slotIdx) {
  const g = getGroupInfo(groupId);
  const patchIdx = g.start + slotIdx;
  return {
    patchIdx,
    code: formatSlotCode(patchIdx),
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
    const seed = i === 0 ? 'saw' : i === 1 ? 'supersaw' : i === 2 ? 'pad' : null;
    slots.push(createEmptySlot(i, seed));
  }
  return {
    version: 1,
    synth: 'roland-jp8000',
    id: `jp8k-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `jp8000-${g.shortLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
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
        const decoded = syxBytes ? decodePatchSysExStream(syxBytes)[0] : null;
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
  synthId: 'roland-jp8000',
  defaultExportName: 'JP-8000 Group',
  archiveIdPrefix: 'jp8k-arch',
  workingBankKey: 'roland-jp8000-editor-working-bank-v1',
  archiveBanksKey: 'roland-jp8000-editor-archive-v1',
  scratchStateKey: 'roland-jp8000-editor-scratch-v1',
  handleDbName: 'roland-jp8000-editor-handles-v1',
  filenameFallback: 'jp8000-group',
  openPickerDesc: 'JP-8000 Patch Group (.json) or SysEx (.syx)',
  savePickerDesc: 'Roland JP-8000 Patch Group JSON (.json)',
  jsonSlotsError: 'Not a valid JP-8000 patch group JSON file (missing "slots" array)',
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
      const syx = encodePatchSysEx(s.patch, addr.patchIdx, { toEditBuffer: false });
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
    origin: obj.origin || { kind: 'init', patchIdx: null, label: 'Init Saw' },
    dirty: Boolean(obj.dirty),
  }),
  decodeSingleSysEx: (frame) => decodePatchSysExStream(frame)[0] || null,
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
 * Custom stream decoder supporting Roland JP-8000's 2-packet DT1 pairs (128B + 111B)
 * as well as monolithic 239B DT1 frames.
 */
export function decodeMultiSysEx(bytes) {
  return decodePatchSysExStream(bytes);
}

export function encodeBankSysEx(bank, deviceId) {
  const g = getGroupInfo(bank.groupId);
  const activeIndices = [];
  for (let i = 0; i < GROUP_SIZE; i++) {
    if (!bank.slots[i]?.empty) activeIndices.push(i);
  }
  const indices = activeIndices.length > 0 ? activeIndices : Array.from({ length: GROUP_SIZE }, (_, i) => i);

  const out = new Uint8Array(indices.length * PATCH_SYSEX_TOTAL_LEN);
  indices.forEach((slotIdx, outIdx) => {
    const slot = bank.slots[slotIdx];
    const patch = slot?.patch || createInitPatch('saw');
    const msg = encodePatchSysEx(patch, g.start + slotIdx, { deviceId, toEditBuffer: false });
    out.set(msg, outIdx * PATCH_SYSEX_TOTAL_LEN);
  });
  return out;
}

export function bankFromSysExPatches(patches, bankName = 'Imported JP-8000 SysEx', groupId = 0) {
  const bank = createEmptyBank(bankName, groupId);
  for (let i = 0; i < GROUP_SIZE; i++) {
    bank.slots[i] = createEmptySlot(i, null);
  }
  const subset = patches.slice(0, GROUP_SIZE);
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    const code = formatSlotCode(item.patchIdx ?? idx);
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
