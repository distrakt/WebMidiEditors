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
      groups.push({
        id,
        bank: b,
        start,
        count,
        baseSlot: b * 100 + start,
        label: isLast
          ? `${startStr}–${endStr} (19 · D99 Scratch)`
          : `${startStr}–${endStr} (Bank ${letter})`,
      });
      id++;
    }
  }
  return groups;
})();

const WORKING_BANK_KEY = 'behringer-pro800-working-bank-v1';
const ARCHIVE_BANKS_KEY = 'behringer-pro800-bank-archive-v1';
const SCRATCH_STATE_KEY = 'behringer-pro800-scratch-v1';
const handleStore = createHandleStore('behringer-pro800-fs-handles-v1');

export function sanitizeFilename(name) {
  return sharedSanitizeFilename(name, 'pro800-bank');
}

export const saveRememberedFileHandle = (h) => handleStore.save(h);
export const loadRememberedFileHandle = () => handleStore.load();
export const pickOpenBankFile = () => sharedPickOpen('Pro-800 Bank (.json) or SysEx (.syx)');
export const pickSaveBankFile = (name) => sharedPickSave(name, 'Behringer Pro-800 Bank JSON (.json)');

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
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
    const seed = i === 0 ? 'saw' : i === 1 ? 'brass' : i === 2 ? 'pad' : null;
    slots.push(createEmptySlot(seed));
  }
  return {
    version: 1,
    synth: 'behringer-pro-800',
    id: `p800-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name || `${today} Pro-800 Bank`,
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
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
    const src = rawSlots[i];
    if (src && typeof src === 'object' && src.patch) {
      const cloned = clonePatch(src.patch);
      const label = typeof src.name === 'string' ? src.name.slice(0, 40) : cloned.name;
      const isEmpty = Boolean(src.empty) || isEmptySentinelName(label) || isEmptySentinelName(cloned.name);
      if (isEmpty) {
        cloned.name = '';
        base.slots[i] = {
          name: '',
          notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
          patch: cloned,
          empty: true,
          synced: Boolean(src.synced),
        };
      } else {
        if (!cloned.name && label) cloned.name = label;
        base.slots[i] = {
          name: label || '',
          notes: typeof src.notes === 'string' ? src.notes.slice(0, 200) : '',
          patch: cloned,
          empty: false,
          synced: Boolean(src.synced),
        };
      }
    } else if (rawSlots.length > 0) {
      base.slots[i] = createEmptySlot(null);
    }
  }
  return base;
}

export function countPopulatedSlots(bank) {
  const count = getGroupSlotCount(bank?.groupId ?? 0);
  let populated = 0;
  for (let i = 0; i < count; i++) {
    if (bank?.slots?.[i] && !bank.slots[i].empty) populated++;
  }
  return populated;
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
      origin: obj.origin || { kind: 'init', slot: null, label: 'Init 1-Osc Saw' },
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
  snapshot.id = `p800-arch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  snapshot.name = (archiveName || bank.name || `${todayDateString()} Pro-800 Bank`).trim();
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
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
  const g = getGroupInfo(bank.groupId);
  const clean = {
    version: 1,
    synth: 'behringer-pro-800',
    name: bank.name || `${todayDateString()} Pro-800 Bank`,
    groupId: g.id,
    created: bank.created || todayDateString(),
    updated: new Date().toISOString(),
    slots: bank.slots.slice(0, g.count).map((s) => ({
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
    throw new Error('Not a valid Pro-800 bank JSON file (missing "slots" array)');
  }
  return normalizeBank(parsed);
}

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

export function bankFromSysExPatches(patches, bankName = 'Imported Pro-800 SysEx', groupId = 0) {
  const bank = createEmptyBank(bankName, groupId);
  const count = getGroupSlotCount(groupId);
  for (let i = 0; i < MAX_GROUP_SIZE; i++) {
    bank.slots[i] = createEmptySlot(null);
  }
  const filtered = patches.filter((item) => item.slot !== SCRATCH_SLOT);
  const subset = (filtered.length > 0 ? filtered : patches).slice(0, count);
  subset.forEach((item, idx) => {
    const p = clonePatch(item.patch);
    if (isEmptySentinelName(p.name)) {
      bank.slots[idx] = createEmptySlot(null);
      return;
    }
    bank.slots[idx] = {
      name: p.name || `Patch ${formatSlotCode(item.slot)}`,
      notes: '',
      patch: p,
      empty: false,
      synced: false,
    };
  });
  return bank;
}
