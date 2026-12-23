/**
 * Kawai XD-5 — Working Single Patch Group Store & File I/O
 *
 * Manages 4 hardware Single banks (A-1..D-15 = 63 writable slots).
 * Slot D-16 (index 63) is reserved as the live Scratch slot because the XD-5
 * has no dedicated Edit Buffer SysEx dump (23H).
 *   - Bank A: A-1–A-16 (16 slots)
 *   - Bank B: B-1–B-16 (16 slots)
 *   - Bank C: C-1–C-16 (16 slots)
 *   - Bank D: D-1–D-15 (15 slots; D-16 reserved as Scratch)
 */

import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  SCRATCH_SLOT,
  SYSEX_LENGTH,
  formatSlotCode,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeBlockSinglesSysEx,
} from './xd5-midi.js';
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

export const MAX_GROUP_SIZE = PATCHES_PER_BANK; // 16

export const RAM_GROUPS = Array.from({ length: NUM_BANKS }, (_, bank) => {
  const isLast = bank === NUM_BANKS - 1;
  const count = isLast ? PATCHES_PER_BANK - 1 : PATCHES_PER_BANK;
  const startCode = formatSlotCode(bank, 0);
  const endCode = formatSlotCode(bank, count - 1);
  const rangeLabel = `${startCode}–${endCode}`;
  const shortLabel = `${BANK_LETTERS[bank]}1-${count}`;
  return {
    id: bank,
    bank,
    start: 0,
    count,
    baseSlot: bank * PATCHES_PER_BANK,
    shortLabel,
    label: isLast
      ? `Bank ${BANK_LETTERS[bank]} (${rangeLabel} · D-16 Scratch)`
      : `Bank ${BANK_LETTERS[bank]} (${rangeLabel})`,
  };
});

export function getGroupInfo(groupId) {
  return RAM_GROUPS[Math.max(0, Math.min(RAM_GROUPS.length - 1, Number(groupId) || 0))];
}

export function getGroupSlotCount(groupId) {
  return getGroupInfo(groupId).count;
}

export function slotToHardwareAddress(groupId, slotIdx) {
  const g = getGroupInfo(groupId);
  const patchNum = g.start + slotIdx;
  const slotIndex = g.bank * PATCHES_PER_BANK + patchNum;
  return {
    bank: g.bank,
    patchNum,
    slotIndex,
    code: formatSlotCode(g.bank, patchNum),
  };
}

export function createEmptySlot(seedTemplate = null) {
  const patch = createInitPatch(seedTemplate || 'kick');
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
    const seed = i === 0 ? 'kick' : i === 1 ? 'snare' : i === 2 ? 'perc' : null;
    slots.push(createEmptySlot(seed));
  }
  return {
    version: 1,
    synth: 'kawai-xd5',
    id: `xd5-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `xd5-${g.shortLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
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
      }
      if (!cloned && src.patch) {
        cloned = clonePatch(src.patch);
      }
      if (cloned) {
        const isEmpty = Boolean(src.empty);
        const name = isEmpty
          ? ''
          : typeof src.name === 'string' && src.name.trim()
            ? src.name.trim().slice(0, 40)
            : cloned.name || '';
        base.slots[i] = {
          name,
          notes: typeof src.notes === 'string' ? src.notes : '',
          created: typeof src.created === 'string' ? src.created : '',
          updated: typeof src.updated === 'string' ? src.updated : '',
          patch: cloned,
          empty: isEmpty,
          synced: Boolean(src.synced),
          diskSynced: Boolean(src.diskSynced),
          synthNeedsClear: Boolean(src.synthNeedsClear),
        };
      } else {
        base.slots[i] = createEmptySlot();
      }
    } else {
      base.slots[i] = createEmptySlot();
    }
  }
  return base;
}

export function countPopulatedSlots(bank) {
  const count = getGroupSlotCount(bank?.groupId ?? 0);
  let n = 0;
  for (let i = 0; i < count; i++) {
    if (bank?.slots?.[i] && !bank.slots[i].empty) n++;
  }
  return n;
}

export function serializeBankJson(bank) {
  const g = getGroupInfo(bank.groupId);
  const out = {
    version: 1,
    synth: 'kawai-xd5',
    id: bank.id,
    name: bank.name,
    groupId: g.id,
    range: g.shortLabel,
    created: bank.created,
    updated: bank.updated,
    slots: bank.slots.slice(0, g.count).map((s, idx) => {
      const addr = slotToHardwareAddress(g.id, idx);
      const isEmpty = Boolean(s.empty);
      const sysex = isEmpty ? '' : bytesToPackedHex(encodePatchSysEx(s.patch, addr.slotIndex, { channel: 1 }));
      return {
        slot: addr.code,
        name: isEmpty ? '' : s.name || s.patch?.name || '',
        notes: s.notes || '',
        created: s.created || '',
        updated: s.updated || '',
        empty: isEmpty,
        sysex,
      };
    }),
  };
  return JSON.stringify(out, null, 2);
}

export function parseBankJson(text) {
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.slots)) {
    throw new Error('Not a valid Kawai XD-5 patch group JSON file');
  }
  if (parsed.synth && parsed.synth !== 'kawai-xd5') {
    throw new Error(`This file is for "${parsed.synth}", not Kawai XD-5`);
  }
  return normalizeBank(parsed);
}

export function encodeBankSysEx(bank) {
  const g = getGroupInfo(bank.groupId);
  const frames = [];
  for (let i = 0; i < g.count; i++) {
    const s = bank.slots[i];
    if (!s || s.empty) continue;
    const addr = slotToHardwareAddress(g.id, i);
    frames.push(encodePatchSysEx(s.patch, addr.slotIndex, { channel: 1 }));
  }
  const total = new Uint8Array(frames.length * SYSEX_LENGTH);
  frames.forEach((f, idx) => total.set(f, idx * SYSEX_LENGTH));
  return total;
}

export function decodeMultiSysEx(bytes) {
  const patches = [];
  let i = 0;
  while (i < bytes.length) {
    if (bytes[i] !== 0xf0) {
      i++;
      continue;
    }
    let end = i + 1;
    while (end < bytes.length && bytes[end] !== 0xf7) end++;
    if (end >= bytes.length) break;
    const frame = bytes.subarray(i, end + 1);
    const single = decodePatchSysEx(frame);
    if (single) {
      patches.push(single);
    } else {
      const block = decodeBlockSinglesSysEx(frame);
      if (block) {
        for (const entry of block) {
          patches.push({
            slotIndex: entry.slotIndex,
            bank: entry.bank,
            patchNum: entry.patchNum,
            checksumOk: true,
            patch: { name: entry.name, bytes: entry.bytes },
          });
        }
      }
    }
    i = end + 1;
  }
  return patches;
}

export function bankFromSysExPatches(decodedList, bankName = 'Imported XD-5 Group', groupId = 0) {
  const g = getGroupInfo(groupId);
  const bank = createEmptyBank(bankName, g.id);
  for (let i = 0; i < MAX_GROUP_SIZE; i++) bank.slots[i] = createEmptySlot();
  const now = new Date().toISOString();

  // If importing a 64-patch block dump, slice the selected bank's slots (A..D)
  const slice =
    decodedList.length >= 64
      ? decodedList.slice(g.baseSlot, g.baseSlot + g.count)
      : decodedList.slice(0, g.count);

  for (let i = 0; i < Math.min(g.count, slice.length); i++) {
    const d = slice[i];
    const cloned = clonePatch(d.patch);
    const nm = normalizeHardwareName(cloned.name || `Single ${i + 1}`).trim();
    bank.slots[i] = {
      name: nm,
      notes: '',
      created: now,
      updated: now,
      patch: cloned,
      empty: false,
      synced: false,
      diskSynced: false,
      synthNeedsClear: false,
    };
  }
  return bank;
}

const store = createBankStore({
  workingKey: 'kawai-xd5-working-group-v1',
  archiveKey: 'kawai-xd5-archive-v1',
  scratchKey: 'kawai-xd5-scratch-v1',
  idbName: 'kawai-xd5-editor-fs-v1',
  filePrefix: 'xd5',
  fileExt: '.json',
  fileDescription: 'Kawai XD-5 Patch Group (.json)',
  createEmptyBank,
  normalizeBank,
  clonePatch,
  normalizeScratchOrigin: (origin) => {
    if (!origin || typeof origin !== 'object') return { kind: 'init', slotIndex: null, label: 'Init Kick' };
    if (origin.kind === 'ram' && typeof origin.slotIndex === 'number' && origin.slotIndex >= 0 && origin.slotIndex < SCRATCH_SLOT) {
      return {
        kind: 'ram',
        slotIndex: origin.slotIndex,
        bank: Math.floor(origin.slotIndex / PATCHES_PER_BANK),
        patchNum: origin.slotIndex % PATCHES_PER_BANK,
        label: origin.label || formatSlotCode(Math.floor(origin.slotIndex / PATCHES_PER_BANK), origin.slotIndex % PATCHES_PER_BANK),
      };
    }
    return origin;
  },
});

export const {
  loadWorkingBank,
  saveWorkingBank,
  loadScratchState,
  saveScratchState,
  loadArchive,
  saveArchive,
  upsertArchiveEntry,
  deleteArchiveEntry,
  saveRememberedFileHandle,
  loadRememberedFileHandle,
  pickOpenBankFile,
  pickSaveBankFile,
  sanitizeFilename,
} = store;
