import {
  SYSEX_LENGTH,
  RAW_SINGLE_BYTES,
  SCRATCH_SLOT,
  WAVE_NAMES,
  PARAMETERS,
  PARAM_BY_KEY,
  formatSlotCode,
  formatFixedKey,
  formatWave,
  computeChecksum,
  createInitPatch,
  getParamValue,
  setParamValue,
  encodeParamSysEx,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeBlockSinglesSysEx,
  decodeWriteStatusSysEx,
  encodeRequestPatch,
  encodeProgramChange,
  KIT_SYSEX_LENGTH,
  RAW_KIT_BYTES,
  KIT_SCRATCH_SLOT,
  KIT_KEYS,
  KIT_PARAM_SINGLE,
  KIT_PARAM_LEVEL,
  OUTPUT_SYSEX_LENGTH,
  OUTPUT_PARAM_ROUTING,
  formatKitCode,
  formatKitKeyNote,
  formatOutputRouting,
  computeKitChecksum,
  computeOutputChecksum,
  createInitKit,
  getKitKey,
  setKitKeyField,
  encodeKitParamSysEx,
  encodeKitSysEx,
  decodeKitSysEx,
  decodeBlockKitsSysEx,
  encodeRequestKit,
  encodeKitProgramChange,
  createInitOutputPatch,
  encodeOutputParamSysEx,
  encodeOutputPatchSysEx,
  decodeOutputPatchSysEx,
  encodeRequestOutputPatch,
} from '../XD5/xd5-midi.js';
import {
  RAM_GROUPS,
  getGroupSlotCount,
  slotToHardwareAddress,
  createEmptyBank,
  encodeBankSysEx,
  decodeMultiSysEx,
  bankFromSysExPatches,
  serializeBankJson,
  parseBankJson,
} from '../XD5/bank-store.js';
import * as kitStore from '../XD5/kit-bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Syntax check XD5 modules
checkModuleSyntax(read(`${root}/XD5/app.js`));
checkModuleSyntax(read(`${root}/XD5/kit-driver.js`));
checkModuleSyntax(read(`${root}/XD5/kit-bank-store.js`));

// 2. Parameter count, unique keys, and 256-wave table
assert(WAVE_NAMES.length === 256, `Expected 256 XD-5 waves, got ${WAVE_NAMES.length}`);
assert(WAVE_NAMES[0] === 'SINE' && WAVE_NAMES[42] === 'DRY KICK' && WAVE_NAMES[255] === 'SP4 HH GROUP', 'Wave table endpoints mismatch');
assert(formatWave(42) === '043 DRY KICK' && formatWave(255) === '256 SP4 HH GROUP', 'formatWave mismatch');
assert(formatFixedKey(0) === 'C-2' && formatFixedKey(60) === 'C3' && formatFixedKey(115) === 'G7', 'formatFixedKey mismatch');

assert(PARAMETERS.length === 94, `Expected 94 XD-5 Single parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate XD-5 parameter key');

// 3. Verify bitfields: s13, s14, s22+s26 (9-bit wave), s30 (coarse+keytrack), s42 (a.bend bit 1 + vel curve bits 4..2)
const p = createInitPatch('kick');
assert(p.bytes.length === RAW_SINGLE_BYTES, `Expected 95B payload, got ${p.bytes.length}`);
assert(p.bytes[94] === computeChecksum(p.bytes), 'Init Kick checksum invalid');

// Init Kick has S1 & S2 active (raw 0), S3 & S4 muted (raw 1) -> s14 = 0x0C
assert(p.bytes[14] === 0x0c, `Expected Init Kick s14 = 0x0C, got 0x${p.bytes[14].toString(16)}`);
assert(getParamValue(p, PARAM_BY_KEY.get('s1mute')) === 1 && getParamValue(p, PARAM_BY_KEY.get('s3mute')) === 0, 's14 mute polarity mismatch');

setParamValue(p, PARAM_BY_KEY.get('sourcemode'), 2); // Double (b1..0 = 2)
setParamValue(p, PARAM_BY_KEY.get('polymode'), 2);   // Solo (b3..2 = 2 -> 0x08)
setParamValue(p, PARAM_BY_KEY.get('ams1s2'), 1);     // b4 = 0x10
setParamValue(p, PARAM_BY_KEY.get('ams3s4'), 1);     // b5 = 0x20
assert(p.bytes[13] === 0x3a, `Expected s13 = 0x3A, got 0x${p.bytes[13].toString(16)}`);

// 9-bit wave select (s22+n bit 0 + s26+n bits 6..0)
setParamValue(p, PARAM_BY_KEY.get('s2wave'), 199); // Wave #200 B CLANK SN -> MSB=1, LSB=71 (0x47)
assert(p.bytes[23] === 0x01 && p.bytes[27] === 0x47, `Wave 199 packing failed: s23=0x${p.bytes[23].toString(16)}, s27=0x${p.bytes[27].toString(16)}`);
assert(getParamValue(p, PARAM_BY_KEY.get('s2wave')) === 199, 'Wave 199 decode failed');

// s30..s33 bit 6 Key Track (invBool: UI Fixed Key ON = 1 -> raw bit 6 = 0)
setParamValue(p, PARAM_BY_KEY.get('s1keytrack'), 1);
setParamValue(p, PARAM_BY_KEY.get('s1coarse'), 36);
assert(p.bytes[30] === 36, `Expected s30 = 36 (Fixed Key ON), got ${p.bytes[30]}`);
setParamValue(p, PARAM_BY_KEY.get('s1keytrack'), 0);
assert(p.bytes[30] === (0x40 | 36), `Expected s30 = 0x64 (Fixed Key OFF), got 0x${p.bytes[30].toString(16)}`);

// s42..s45: A.Bend Sw is bit 1 (0x02), Vel Curve is bits 4..2 (0x1C)
setParamValue(p, PARAM_BY_KEY.get('s3abendsw'), 1);  // bit 1 = 0x02
setParamValue(p, PARAM_BY_KEY.get('s3velcurve'), 5); // bits 4..2 = 0x14
assert(p.bytes[44] === 0x16, `Expected s44 = 0x16, got 0x${p.bytes[44].toString(16)}`);

// 4. Verify 10-byte 10H Parameter Send
const wMsg = encodeParamSysEx(4, PARAM_BY_KEY.get('s2wave'), 199);
assert(
  wMsg.length === 10 &&
    wMsg[1] === 0x40 &&
    wMsg[2] === 0x03 && // Ch 4
    wMsg[3] === 0x10 &&
    wMsg[5] === 0x06 && // XD-5 Machine ID
    wMsg[6] === 21 &&
    wMsg[7] === 0x03 && // S2 (1<<1) | MSB 1
    wMsg[8] === 0x47 &&
    wMsg[9] === 0xf7,
  `10H Wave MSB encoding mismatch: ${JSON.stringify(Array.from(wMsg))}`
);

const fixOnMsg = encodeParamSysEx(1, PARAM_BY_KEY.get('s1keytrack'), 1);
assert(fixOnMsg[6] === 23 && fixOnMsg[7] === 0x00 && fixOnMsg[8] === 0, '10H Fixed Key ON must send raw 0');
const fixOffMsg = encodeParamSysEx(1, PARAM_BY_KEY.get('s1keytrack'), 0);
assert(fixOffMsg[6] === 23 && fixOffMsg[7] === 0x00 && fixOffMsg[8] === 1, '10H Fixed Key OFF must send raw 1');

// 5. Verify 104B 20H SysEx round-trip, 9B 00H request, PC, and 40H..43H ACK
for (const tpl of ['kick', 'snare', 'perc']) {
  const tp = createInitPatch(tpl);
  const syx = encodePatchSysEx(tp, SCRATCH_SLOT, { channel: 3 });
  assert(syx.length === SYSEX_LENGTH, `Expected 104B 20H, got ${syx.length}`);
  assert(syx[1] === 0x40 && syx[2] === 2 && syx[3] === 0x20 && syx[5] === 0x06 && syx[7] === 63, '20H header mismatch');
  for (let i = 1; i < syx.length - 1; i++) assert(syx[i] <= 0x7f, `Data byte > 0x7F at ${i}`);
  const dec = decodePatchSysEx(syx);
  assert(dec && dec.checksumOk && dec.channel === 3 && dec.slotIndex === 63, '20H decode failed');
  assert(formatSlotCode(dec.bank, dec.patchNum) === 'D-16', 'D-16 slot format mismatch');
  assert(dec.patch.name === tp.name, `Name mismatch: "${dec.patch.name}" vs "${tp.name}"`);
}

const req = encodeRequestPatch(62, { channel: 2 }); // D-15
assert(req.length === 9 && req[2] === 1 && req[3] === 0x00 && req[5] === 0x06 && req[7] === 62 && req[8] === 0xf7, '9B 00H request failed');
const pc = encodeProgramChange(5, SCRATCH_SLOT);
assert(pc.length === 2 && pc[0] === 0xc4 && pc[1] === 63, 'PC D-16 failed');
assert(decodeWriteStatusSysEx(new Uint8Array([0xf0, 0x40, 0x00, 0x40, 0x00, 0x06, 0xf7]))?.kind === 'ok', '40H ACK failed');
assert(decodeWriteStatusSysEx(new Uint8Array([0xf0, 0x40, 0x00, 0x42, 0x00, 0x06, 0xf7]))?.kind === 'protect', '42H Protect failed');

// 6. Verify 21H 64-Single Block Dump & 22H All Data Dump decoding
const blockBytes = new Uint8Array(9 + 64 * RAW_SINGLE_BYTES);
blockBytes.set([0xf0, 0x40, 0x00, 0x21, 0x00, 0x06, 0x00, 0x00], 0);
const tplSnare = createInitPatch('snare');
for (let i = 0; i < 64; i++) blockBytes.set(tplSnare.bytes, 8 + i * RAW_SINGLE_BYTES);
blockBytes[blockBytes.length - 1] = 0xf7;
const decBlock = decodeBlockSinglesSysEx(blockBytes);
assert(decBlock && decBlock.length === 64 && decBlock[0].name === 'Init Snare', '21H 64-Single decode failed');

const allBytes = new Uint8Array(9 + 64 * RAW_SINGLE_BYTES + 16 * 453 + 16 * 9);
allBytes.set([0xf0, 0x40, 0x00, 0x22, 0x00, 0x06, 0x00, 0x00], 0);
for (let i = 0; i < 64; i++) allBytes.set(tplSnare.bytes, 8 + i * RAW_SINGLE_BYTES);
allBytes[allBytes.length - 1] = 0xf7;
const decAll = decodeBlockSinglesSysEx(allBytes);
assert(decAll && decAll.length === 64 && decAll[63].name === 'Init Snare', '22H All Dump decode failed');

// 7. Verify Bank Store: 4 banks (A..C=16 slots, D=15 slots), JSON & .syx round-trip, cross-synth guard
assert(RAM_GROUPS.length === 4, 'Expected 4 XD-5 RAM banks');
assert(getGroupSlotCount(0) === 16 && getGroupSlotCount(2) === 16 && getGroupSlotCount(3) === 15, 'Bank slot counts mismatch (D should be 15)');
assert(slotToHardwareAddress(3, 14).code === 'D-15' && slotToHardwareAddress(3, 14).slotIndex === 62, 'D-15 address mismatch');

const bankA = createEmptyBank('Test XD-5 Bank', 0);
const jsonStr = serializeBankJson(bankA);
const parsed = parseBankJson(jsonStr);
assert(parsed.slots.filter((s) => !s.empty).length === 3, 'Expected 3 seeded Init slots after JSON round-trip');

const bankSyx = encodeBankSysEx(bankA);
assert(bankSyx.length === 3 * SYSEX_LENGTH, `Expected 312B bank syx, got ${bankSyx.length}`);
const multiDec = decodeMultiSysEx(bankSyx);
assert(multiDec.length === 3, 'decodeMultiSysEx count mismatch');
const importedD = bankFromSysExPatches(decodeMultiSysEx(blockBytes), 'Block Bank D', 3);
assert(importedD.slots.slice(0, 15).every((s) => !s.empty), 'Block import into Bank D (15 slots) failed');

let rejectedWrongSynth = false;
try {
  parseBankJson(JSON.stringify({ synth: 'kawai-k4r', slots: [] }));
} catch {
  rejectedWrongSynth = true;
}
assert(rejectedWrongSynth, 'Cross-synth JSON guard failed');

// 8. Verify Kit (462B 20H, 21H/22H, 10H P55..P61, K16 Scratch) & Output Patch (18B 20H, 10H P62)
const initKit = createInitKit('std');
assert(initKit.bytes.length === RAW_KIT_BYTES, `Expected 453B kit payload, got ${initKit.bytes.length}`);
assert(initKit.bytes[RAW_KIT_BYTES - 1] === computeKitChecksum(initKit.bytes), 'Init Kit checksum invalid');
assert(formatKitCode(0) === 'K01' && formatKitCode(15) === 'K16', 'formatKitCode mismatch');
assert(formatKitKeyNote(0) === 'A-1' && formatKitKeyNote(15) === 'C1' && formatKitKeyNote(87) === 'C7', 'formatKitKeyNote mismatch');

setKitKeyField(initKit, 15, 'single', 12);
setKitKeyField(initKit, 15, 'pitch', 64);
setKitKeyField(initKit, 15, 'tune', 55);
setKitKeyField(initKit, 15, 'level', 88);
setKitKeyField(initKit, 15, 'submix', 3);
const k15 = getKitKey(initKit, 15);
assert(k15.single === 12 && k15.pitch === 64 && k15.tune === 55 && k15.level === 88 && k15.submix === 3, 'Kit key round-trip mismatch');
// Verify actual XD-5 hardware 5-byte key wire order: [+0 Single, +1 Submix, +2 Level, +3 Pitch, +4 Tune]
const k15Off = 12 + 15 * 5;
assert(
  initKit.bytes[k15Off] === 12 &&
    initKit.bytes[k15Off + 1] === 3 &&
    initKit.bytes[k15Off + 2] === 88 &&
    initKit.bytes[k15Off + 3] === 64 &&
    initKit.bytes[k15Off + 4] === 55,
  'Kit 5-byte key wire order mismatch (expected [Single, Submix, Level, Pitch, Tune])'
);
// Verify real hardware UNIVERSKIT Key C2 (idx 27) sample record: 22 05 50 38 32 -> C-3, Sub F, Lvl 80, G#2 (56), Tune 0 (50)
const hwOff = 12 + 27 * 5;
initKit.bytes.set([0x22, 0x05, 0x50, 0x38, 0x32], hwOff);
const k27 = getKitKey(initKit, 27);
assert(k27.single === 34 && k27.submix === 5 && k27.level === 80 && k27.pitch === 56 && k27.tune === 50, 'UNIVERSKIT C2 decode mismatch');

const kitParamMsg = encodeKitParamSysEx(3, KIT_PARAM_LEVEL, 15, 88);
assert(kitParamMsg.length === 10 && kitParamMsg[2] === 2 && kitParamMsg[3] === 0x10 && kitParamMsg[6] === 60 && kitParamMsg[7] === 15 && kitParamMsg[8] === 88, 'Kit 10H param send mismatch');

const kitSyx = encodeKitSysEx(initKit, KIT_SCRATCH_SLOT, { channel: 2 });
assert(kitSyx.length === KIT_SYSEX_LENGTH && kitSyx[3] === 0x20 && kitSyx[7] === 79, 'Kit 462B 20H header mismatch');
const kitDec = decodeKitSysEx(kitSyx);
assert(kitDec && kitDec.checksumOk && kitDec.kitIndex === 15 && kitDec.channel === 2, 'Kit 20H decode failed');
assert(getKitKey(kitDec.kit, 15).single === 12 && getKitKey(kitDec.kit, 15).level === 88, 'Decoded Kit key mismatch');

const kitReq = encodeRequestKit(14, { channel: 1 });
assert(kitReq.length === 9 && kitReq[3] === 0x00 && kitReq[7] === 78, 'Kit 00H request failed');
const kitPc = encodeKitProgramChange(4, KIT_SCRATCH_SLOT);
assert(kitPc.length === 2 && kitPc[0] === 0xc3 && kitPc[1] === 79, 'Kit PC K16 failed');

// 21H Kit Block & 22H All Dump extraction
const kitBlock = new Uint8Array(9 + 16 * RAW_KIT_BYTES);
kitBlock.set([0xf0, 0x40, 0x00, 0x21, 0x00, 0x06, 0x00, 0x40], 0);
for (let i = 0; i < 16; i++) kitBlock.set(initKit.bytes, 8 + i * RAW_KIT_BYTES);
kitBlock[kitBlock.length - 1] = 0xf7;
const decKitBlock = decodeBlockKitsSysEx(kitBlock);
assert(decKitBlock && decKitBlock.length === 16 && decKitBlock[0].name === 'Init Kit', '21H 16-Kit decode failed');

for (let i = 0; i < 16; i++) allBytes.set(initKit.bytes, 8 + 64 * RAW_SINGLE_BYTES + i * RAW_KIT_BYTES);
const decKitAll = decodeBlockKitsSysEx(allBytes);
assert(decKitAll && decKitAll.length === 16 && decKitAll[15].name === 'Init Kit', '22H All-Dump Kit decode failed');

// Output Patch 18B 20H & 10H P62 (verified HW range: 0..14 = L7..Center..R7, 15..20 = Ind I1..I6)
const outPatch = createInitOutputPatch();
outPatch.bytes[0] = 0; // L7
outPatch.bytes[1] = 7; // Center
outPatch.bytes[2] = 14; // R7
outPatch.bytes[3] = 15; // Ind I1
outPatch.bytes[4] = 20; // Ind I6
outPatch.bytes[8] = computeOutputChecksum(outPatch.bytes);
assert(
  formatOutputRouting(0) === 'L7' &&
    formatOutputRouting(7) === 'Center' &&
    formatOutputRouting(14) === 'R7' &&
    formatOutputRouting(15) === 'Ind I1' &&
    formatOutputRouting(20) === 'Ind I6',
  'formatOutputRouting mismatch'
);
const outParam = encodeOutputParamSysEx(1, 3, 15);
assert(outParam.length === 10 && outParam[6] === OUTPUT_PARAM_ROUTING && outParam[7] === 6 && outParam[8] === 15, 'Output 10H P62 mismatch');
const outSyx = encodeOutputPatchSysEx(outPatch, 5, { channel: 2 });
assert(outSyx.length === OUTPUT_SYSEX_LENGTH && outSyx[6] === 0x01 && outSyx[7] === 5, 'Output 18B 20H header mismatch');
const outDec = decodeOutputPatchSysEx(outSyx);
assert(outDec && outDec.checksumOk && outDec.outIndex === 5 && outDec.outputPatch.bytes[3] === 15 && outDec.outputPatch.bytes[4] === 20, 'Output 20H decode failed');
const outReq = encodeRequestOutputPatch(5, { channel: 1 });
assert(outReq.length === 9 && outReq[6] === 0x01 && outReq[7] === 5, 'Output 00H request mismatch');

// Kit Bank Store (15 slots K01–K15, JSON/SysEx round-trip, cross-synth guard against kawai-xd5 Singles)
const kitBank = kitStore.createEmptyBank('Test Kits');
const kitJson = kitStore.serializeBankJson(kitBank);
const parsedKitBank = kitStore.parseBankJson(kitJson);
assert(parsedKitBank.slots.length === 15 && kitStore.countPopulatedSlots(parsedKitBank) === 1, 'Kit JSON round-trip mismatch');
const kitBankSyx = kitStore.encodeBankSysEx(kitBank);
assert(kitBankSyx.length === KIT_SYSEX_LENGTH, 'Kit bank syx length mismatch');
assert(kitStore.decodeMultiSysEx(kitBankSyx).length === 1, 'Kit decodeMultiSysEx mismatch');

let kitRejectedSingle = false;
try {
  kitStore.parseBankJson(jsonStr);
} catch {
  kitRejectedSingle = true;
}
assert(kitRejectedSingle, 'Kit bank store must reject Single JSON files');

print('ALL XD-5 CODEC & BANK TESTS PASSED (94 Single + 88-Key Kit 462B + Output 18B, 256 waves, 104B/462B/18B 20H, 10B 10H, 21H/22H, D-16 & K16 scratch)');
