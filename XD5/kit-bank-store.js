/**
 * Kawai XD-5 — Working Drum Kit Group Store & File I/O
 *
 * Manages the 15 writable Internal Drum Kits (K01–K15) as a single Patch Group.
 * Kit 16 (K16, sub2=79, PC 79) is reserved as the live Kit Scratch slot because
 * the XD-5 has no dedicated Edit Buffer SysEx dump (23H).
 */

import {
  KIT_SCRATCH_SLOT,
  KIT_SYSEX_LENGTH,
  formatKitCode,
  createInitKit,
  cloneKit,
  normalizeHardwareName,
  encodeKitSysEx,
  decodeKitSysEx,
  decodeBlockKitsSysEx,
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

export const KIT_GROUP_SIZE = 15; // K01..K15 (K16 reserved as live Scratch)

export function createEmptyKitSlot(seedTemplate = null) {
  const patch = createInitKit(seedTemplate || 'blank');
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

export function createEmptyBank(name = '') {
  const today = todayDateString();
  const slots = [];
  for (let i = 0; i < KIT_GROUP_SIZE; i++) {
    const seed = i === 0 ? 'std' : null;
    slots.push(createEmptyKitSlot(seed));
  }
  return {
    version: 1,
    synth: 'kawai-xd5-kit',
    id: `xd5-kit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || 'xd5-kits-1-15.json',
    created: today,
    updated: new Date().toISOString(),
    slots,
  };
}

export function normalizeBank(raw) {
  const base = createEmptyBank(
    typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : undefined
  );
  if (typeof raw?.id === 'string' && raw.id) base.id = raw.id;
  if (typeof raw?.created === 'string' && raw.created) base.created = raw.created;
  if (typeof raw?.updated === 'string' && raw.updated) base.updated = raw.updated;

  const rawSlots = Array.isArray(raw?.slots) ? raw.slots : [];
  for (let i = 0; i < KIT_GROUP_SIZE; i++) {
    const src = rawSlots[i];
    if (src && typeof src === 'object') {
      let cloned = null;
      if (typeof src.sysex === 'string' && src.sysex.trim()) {
        const syxBytes = packedHexToBytes(src.sysex);
        const decoded = syxBytes ? decodeKitSysEx(syxBytes) : null;
        if (decoded) cloned = decoded.kit;
      }
      if (!cloned && src.patch) {
        cloned = cloneKit(src.patch);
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
        base.slots[i] = createEmptyKitSlot();
      }
    } else {
      base.slots[i] = createEmptyKitSlot();
    }
  }
  return base;
}

export function countPopulatedSlots(bank) {
  let n = 0;
  for (let i = 0; i < KIT_GROUP_SIZE; i++) {
    if (bank?.slots?.[i] && !bank.slots[i].empty) n++;
  }
  return n;
}

export function serializeBankJson(bank) {
  const out = {
    version: 1,
    synth: 'kawai-xd5-kit',
    id: bank.id,
    name: bank.name,
    range: 'K01-K15',
    created: bank.created,
    updated: bank.updated,
    slots: bank.slots.slice(0, KIT_GROUP_SIZE).map((s, idx) => {
      const isEmpty = Boolean(s.empty);
      const sysex = isEmpty ? '' : bytesToPackedHex(encodeKitSysEx(s.patch, idx, { channel: 1 }));
      return {
        slot: formatKitCode(idx),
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
    throw new Error('Not a valid Kawai XD-5 Kit group JSON file');
  }
  if (parsed.synth && parsed.synth !== 'kawai-xd5-kit') {
    throw new Error(`This file is for "${parsed.synth}", not Kawai XD-5 Kits`);
  }
  return normalizeBank(parsed);
}

export function encodeBankSysEx(bank) {
  const frames = [];
  for (let i = 0; i < KIT_GROUP_SIZE; i++) {
    const s = bank.slots[i];
    if (!s || s.empty) continue;
    frames.push(encodeKitSysEx(s.patch, i, { channel: 1 }));
  }
  const total = new Uint8Array(frames.length * KIT_SYSEX_LENGTH);
  frames.forEach((f, idx) => total.set(f, idx * KIT_SYSEX_LENGTH));
  return total;
}

export function decodeMultiSysEx(bytes) {
  const kits = [];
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
    const singleKit = decodeKitSysEx(frame);
    if (singleKit) {
      kits.push(singleKit);
    } else {
      const block = decodeBlockKitsSysEx(frame);
      if (block) {
        for (const entry of block) {
          kits.push({
            kitIndex: entry.kitIndex,
            checksumOk: true,
            kit: { name: entry.name, bytes: entry.bytes },
          });
        }
      }
    }
    i = end + 1;
  }
  return kits;
}

export function bankFromSysExPatches(decodedList, bankName = 'Imported XD-5 Kits') {
  const bank = createEmptyBank(bankName);
  for (let i = 0; i < KIT_GROUP_SIZE; i++) bank.slots[i] = createEmptyKitSlot();
  const now = new Date().toISOString();

  for (let i = 0; i < Math.min(KIT_GROUP_SIZE, decodedList.length); i++) {
    const d = decodedList[i];
    const cloned = cloneKit(d.kit || d.patch);
    const nm = normalizeHardwareName(cloned.name || `Kit ${i + 1}`).trim();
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
  workingKey: 'kawai-xd5-kit-working-group-v1',
  archiveKey: 'kawai-xd5-kit-archive-v1',
  scratchKey: 'kawai-xd5-kit-scratch-v1',
  idbName: 'kawai-xd5-kit-editor-fs-v1',
  filePrefix: 'xd5-kits',
  fileExt: '.json',
  fileDescription: 'Kawai XD-5 Kit Group (.json)',
  createEmptyBank,
  normalizeBank,
  clonePatch: cloneKit,
  normalizeScratchOrigin: (origin) => {
    if (!origin || typeof origin !== 'object') return { kind: 'init', slotIndex: null, label: 'Init Kit' };
    if (origin.kind === 'ram' && typeof origin.slotIndex === 'number' && origin.slotIndex >= 0 && origin.slotIndex < KIT_SCRATCH_SLOT) {
      return {
        kind: 'ram',
        slotIndex: origin.slotIndex,
        label: origin.label || formatKitCode(origin.slotIndex),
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
