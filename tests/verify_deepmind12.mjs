import {
  RAW_PROGRAM_BYTES,
  RAW_STORED_BYTES,
  PACKED_PAYLOAD_LEN,
  PROG_SYSEX_LENGTH,
  EDIT_SYSEX_LENGTH,
  FX_ALGORITHMS,
  FX_UI_ORDER,
  MOD_SOURCES,
  MOD_DESTINATIONS,
  PARAMETERS,
  PARAM_BY_KEY,
  formatSlotCode,
  formatLfoRate,
  formatSeqStep,
  createInitPatch,
  getParamValue,
  setParamValue,
  getModSlot,
  setModSlotField,
  getSeqStep,
  setSeqStep,
  getFxParamValue,
  setFxParamValue,
  pack7Bit,
  unpack7Bit,
  encodeAppNotify,
  decodeAppNotifyResponse,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeNrpnMessages,
  encodeBankAndProgramChange,
} from '../DeepMind12/deepmind12-midi.js';
import {
  GROUP_SIZE,
  RAM_GROUPS,
  slotToHardwareAddress,
  createEmptyBank,
  encodeBankSysEx,
  decodeMultiSysEx,
  bankFromSysExPatches,
  serializeBankJson,
  parseBankJson,
} from '../DeepMind12/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Check module syntax of DeepMind12 app.js
const appSrc = read(`${root}/DeepMind12/app.js`);
checkModuleSyntax(appSrc);

// 2. Check parameter table, lookup tables & full 242-byte coverage
assert(PARAMETERS.length === 121, `Expected 121 direct parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate parameter key');
const bytesSeen = new Set(PARAMETERS.map((p) => p.byte));
assert(bytesSeen.size === PARAMETERS.length, 'Duplicate parameter byte index');
// Add Mod Matrix (93..116), Ctrl Seq (123..154), FX Params (4x12), and Name (223..239)
for (let i = 93; i <= 116; i++) bytesSeen.add(i);
for (let i = 123; i <= 154; i++) bytesSeen.add(i);
for (const base of [167, 180, 193, 206]) {
  for (let p = 0; p < 12; p++) bytesSeen.add(base + p);
}
for (let i = 223; i <= 239; i++) bytesSeen.add(i);
assert(bytesSeen.size === RAW_PROGRAM_BYTES, `Expected 100% coverage of ${RAW_PROGRAM_BYTES} bytes, got ${bytesSeen.size}`);

assert(FX_ALGORITHMS.length === 36, `Expected 36 FX entries (None + 35 FX), got ${FX_ALGORITHMS.length}`);
assert(FX_UI_ORDER.length === 36 && new Set(FX_UI_ORDER).size === 36, 'FX_UI_ORDER must be a 36-element bijection');
assert(FX_ALGORITHMS[1].name === 'HallRev' && FX_ALGORITHMS[26].name === 'ChamberRev' && FX_ALGORITHMS[17].name === 'Chorus-D', 'Hardware FX ID mapping mismatch');
assert(FX_ALGORITHMS[22].name === 'TC-DeepVRB' && FX_ALGORITHMS[34].name === 'DecimDelay' && FX_ALGORITHMS[35].name === 'VintgPitch', 'Hardware FX ID mapping mismatch (22/34/35)');
assert(MOD_SOURCES.length === 23, `Expected 23 Mod Sources (None + 22), got ${MOD_SOURCES.length}`);
assert(MOD_DESTINATIONS.length === 130, `Expected 130 Mod Destinations (None + 129), got ${MOD_DESTINATIONS.length}`);

// 3. Check 7-bit pack / unpack round-trip across full 0x00..0xFF byte range
const rawTest = new Uint8Array(RAW_STORED_BYTES);
for (let i = 0; i < RAW_STORED_BYTES; i++) rawTest[i] = (i * 37 + 129) & 0xff;
rawTest[0] = 0xff;
rawTest[7] = 0x80;
rawTest[RAW_STORED_BYTES - 1] = 0xfe;
const packed = pack7Bit(rawTest);
assert(packed.length === PACKED_PAYLOAD_LEN, `Expected ${PACKED_PAYLOAD_LEN} packed bytes, got ${packed.length}`);
for (let i = 0; i < packed.length; i++) {
  assert(packed[i] <= 0x7f, `Packed byte > 0x7F at ${i}`);
}
const unpacked = unpack7Bit(packed, RAW_STORED_BYTES);
assert(unpacked.length === RAW_STORED_BYTES, `Expected ${RAW_STORED_BYTES} unpacked bytes, got ${unpacked.length}`);
for (let i = 0; i < RAW_STORED_BYTES; i++) {
  assert(unpacked[i] === rawTest[i], `7-bit round-trip mismatch at byte ${i}: ${unpacked[i]} vs ${rawTest[i]}`);
}

// 4. Check Init templates, invBool (vcfenvpol), Mod Matrix, Ctrl Seq & FX params
const saw = createInitPatch('saw');
assert(saw.bytes[50] === 1, 'VCF env polarity raw byte must default 1 (Positive)');
assert(getParamValue(saw, PARAM_BY_KEY.get('vcfenvpol')) === 0, 'VCF env invert UI must default 0 (Off)');
setParamValue(saw, PARAM_BY_KEY.get('vcfenvpol'), 1);
assert(saw.bytes[50] === 0 && getParamValue(saw, PARAM_BY_KEY.get('vcfenvpol')) === 1, 'VCF env invert invBool failed');

setModSlotField(saw, 3, 'source', 6);       // LFO 1
setModSlotField(saw, 3, 'destination', 17); // VCF Freq
setModSlotField(saw, 3, 'depth', 200);
const ms3 = getModSlot(saw, 3);
assert(ms3.source === 6 && ms3.destination === 17 && ms3.depth === 200, 'Mod Matrix slot 3 round-trip failed');

setSeqStep(saw, 15, 0);
assert(getSeqStep(saw, 15) === 0 && formatSeqStep(0) === 'Skip', 'Seq step Skip failed');
setSeqStep(saw, 15, 255);
assert(getSeqStep(saw, 15) === 255 && formatSeqStep(255) === '+127', 'Seq step +127 failed');

setFxParamValue(saw, 2, 5, 211);
assert(getFxParamValue(saw, 2, 5) === 211, 'FX slot 3 param 6 round-trip failed');
const fx1Param = PARAM_BY_KEY.get('fx1type');
setParamValue(saw, fx1Param, 29); // UI 29 = Chorus-D -> hardware byte 17
assert(saw.bytes[166] === 17 && getParamValue(saw, fx1Param) === 29, `Expected Chorus-D hw byte 17 / UI 29, got byte=${saw.bytes[166]} ui=${getParamValue(saw, fx1Param)}`);
setParamValue(saw, fx1Param, 5); // UI 5 = HallRev -> hardware byte 1
assert(saw.bytes[166] === 1 && getParamValue(saw, fx1Param) === 5, `Expected HallRev hw byte 1 / UI 5, got byte=${saw.bytes[166]} ui=${getParamValue(saw, fx1Param)}`);
assert(formatLfoRate(128, 1).startsWith('SYNC '), `Expected SYNC readout, got ${formatLfoRate(128, 1)}`);

// 5. Verify 291B Program Dump (02H) & 289B Edit Buffer Dump (04H) round-trip across all templates
for (const tpl of ['saw', 'juno', 'pad']) {
  const p = createInitPatch(tpl);
  p.bytes[242] = 0xa5; // trailing stored byte preserved losslessly
  const syx = encodePatchSysEx(p, 5, 127, { deviceId: 3, toEditBuffer: false });
  assert(syx.length === PROG_SYSEX_LENGTH, `Expected ${PROG_SYSEX_LENGTH}B 02H, got ${syx.length}`);
  assert(
    syx[0] === 0xf0 && syx[1] === 0x00 && syx[2] === 0x20 && syx[3] === 0x32 && syx[4] === 0x20 &&
    syx[5] === 3 && syx[6] === 0x02 && syx[8] === 5 && syx[9] === 127 && syx[syx.length - 1] === 0xf7,
    '02H framing invalid'
  );
  for (let i = 1; i < syx.length - 1; i++) {
    assert(syx[i] <= 0x7f, `02H data byte > 0x7F at ${i}`);
  }
  const dec = decodePatchSysEx(syx);
  assert(dec && !dec.isEditBuffer && dec.deviceId === 3 && dec.bank === 5 && dec.patchNum === 127, '02H decode failed');
  assert(formatSlotCode(dec.bank, dec.patchNum) === 'F128', 'Expected F128');
  assert(dec.patch.name === p.name, `Name mismatch: "${dec.patch.name}" vs "${p.name}"`);
  assert(dec.patch.bytes[242] === 0xa5, 'Trailing raw byte 242 lost');

  const ebSyx = encodePatchSysEx(p, 0, 0, { deviceId: 3, toEditBuffer: true });
  assert(ebSyx.length === EDIT_SYSEX_LENGTH, `Expected ${EDIT_SYSEX_LENGTH}B 04H, got ${ebSyx.length}`);
  const decEb = decodePatchSysEx(ebSyx);
  assert(decEb && decEb.isEditBuffer && decEb.patch.name === p.name, '04H Edit Buffer decode failed');
}

// 6. Verify App Notify (00H / 10H), Requests (01H / 03H), 14-bit NRPN & Bank/PC
const notify = encodeAppNotify(2);
assert(notify.length === 9 && notify[5] === 2 && notify[6] === 0x00 && notify[8] === 0xf7, '00H App Notify invalid');
const resp = decodeAppNotifyResponse(new Uint8Array([0xf0, 0x00, 0x20, 0x32, 0x20, 4, 0x10, 1, 0, 1, 2, 15, 0xf7]));
assert(resp && resp.deviceId === 4 && resp.iface === 'USB' && resp.bank === 2 && resp.program === 15, '10H App Notify Response decode failed');

const reqPatch = encodeRequestPatch(7, 127, 1);
assert(reqPatch.length === 10 && reqPatch[6] === 0x01 && reqPatch[7] === 7 && reqPatch[8] === 127, '01H Request invalid');
const reqEb = encodeRequestEditBuffer(1);
assert(reqEb.length === 8 && reqEb[6] === 0x03 && reqEb[7] === 0xf7, '03H Request invalid');

const nrpn = encodeNrpnMessages(2, 166, 200); // Ch 2, FX1 Type (#166 = 1*128 + 38), val 200 (1*128 + 72)
assert(nrpn.length === 4, 'NRPN must emit 4 CC messages');
assert(nrpn[0][0] === 0xb1 && nrpn[0][1] === 99 && nrpn[0][2] === 1, 'NRPN MSB mismatch');
assert(nrpn[1][1] === 98 && nrpn[1][2] === 38, 'NRPN LSB mismatch');
assert(nrpn[2][1] === 6 && nrpn[2][2] === 1, 'Data Entry MSB mismatch');
assert(nrpn[3][1] === 38 && nrpn[3][2] === 72, 'Data Entry LSB mismatch');

const [cc0, cc32, pc] = encodeBankAndProgramChange(1, 6, 42);
assert(cc0[1] === 0 && cc0[2] === 0 && cc32[1] === 32 && cc32[2] === 6 && pc[0] === 0xc0 && pc[1] === 42, 'Bank/PC failed');

// 7. Verify 64 groups x 16 slots (A001..H128), JSON round-trip, cross-synth guard & Multi-SysEx
assert(GROUP_SIZE === 16, `Expected GROUP_SIZE 16, got ${GROUP_SIZE}`);
assert(RAM_GROUPS.length === 64, `Expected 64 RAM_GROUPS, got ${RAM_GROUPS.length}`);
assert(slotToHardwareAddress(0, 0).code === 'A001', 'First slot must be A001');
assert(slotToHardwareAddress(63, 15).code === 'H128', 'Last slot must be H128');

const grp = createEmptyBank('DeepMind Test Group', 8); // B001-B016
const groupSyx = encodeBankSysEx(grp);
assert(groupSyx.length === 3 * PROG_SYSEX_LENGTH, `Expected 3 populated slots = ${3 * PROG_SYSEX_LENGTH}B, got ${groupSyx.length}`);
const decGroup = decodeMultiSysEx(groupSyx);
assert(decGroup.length === 3 && decGroup[0].bank === 1 && decGroup[0].patchNum === 0, 'Multi-SysEx decode failed');

const imported = bankFromSysExPatches(decGroup, 'Imported DM12', 8);
assert(imported.slots[0].name === 'Init Saw' && imported.slots[1].name === 'Init Juno' && imported.slots[2].name === 'Init Pad', 'bankFromSysExPatches names mismatch');

const jsonStr = serializeBankJson(grp);
const rawParsed = JSON.parse(jsonStr);
assert(rawParsed.synth === 'behringer-deepmind12', 'JSON synth id mismatch');
assert(rawParsed.slots[0].sysex.length === PROG_SYSEX_LENGTH * 2, `Expected ${PROG_SYSEX_LENGTH * 2}-char packed hex, got ${rawParsed.slots[0].sysex.length}`);
assert(rawParsed.slots[0].sysex.startsWith('f000203220') && rawParsed.slots[0].sysex.endsWith('f7'), 'Packed hex framing invalid');
assert(rawParsed.slots[3].empty === true && rawParsed.slots[3].sysex === '', 'Empty slot must serialize empty');
const rtBank = parseBankJson(jsonStr);
assert(rtBank.name === 'DeepMind Test Group' && rtBank.groupId === 8 && rtBank.slots[1].name === 'Init Juno', 'JSON round-trip failed');

let wrongSynthRejected = false;
try {
  parseBankJson(JSON.stringify({ ...rawParsed, synth: 'waldorf-blofeld' }));
} catch (err) {
  wrongSynthRejected = /waldorf-blofeld/i.test(String(err));
}
assert(wrongSynthRejected, 'Cross-synth JSON guard failed');

print('ALL DEEPMIND 12 CODEC & BANK TESTS PASSED (121 params + 8 Mod + 32 Seq + 4x12 FX + 17B Name = 242B, 35 FX, 291B/289B 7-bit SysEx, 14-bit NRPN, 64x16 groups)');
