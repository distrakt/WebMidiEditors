import {
  DEFAULT_DEVICE_ID,
  PATCH_DATA_LEN,
  PACKET1_SYSEX_LEN,
  PACKET2_SYSEX_LEN,
  PATCH_SYSEX_TOTAL_LEN,
  CHORUS_TYPES,
  DELAY_TYPES,
  MOD_ASSIGN_TARGETS,
  PARAMETERS,
  PARAM_BY_KEY,
  formatSlotCode,
  userPatchIndexToAddress,
  addressToUserPatchIndex,
  computeRolandChecksum,
  createInitPatch,
  getParamValue,
  setParamValue,
  getRibbonTargetByteIndex,
  getVelocityTargetByteIndex,
  getModAssignDepth,
  setModAssignDepth,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeParamDt1,
  encodePatchSysExPackets,
  encodePatchSysEx,
  decodePatchSysExStream,
  encodeBankAndProgramChange,
} from '../JP8000/jp8000-midi.js';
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
} from '../JP8000/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Check module syntax of JP8000 app.js
const appSrc = read(`${root}/JP8000/app.js`);
checkModuleSyntax(appSrc);

// 2. Check parameter definitions & 100% coverage of all 239 bytes (0..238)
assert(PARAMETERS.length === 60, `Expected 60 direct parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate parameter key');
const bytesSeen = new Set(PARAMETERS.map((p) => p.byte));
assert(bytesSeen.size === PARAMETERS.length, 'Duplicate parameter byte index');
for (let i = 0; i < 16; i++) bytesSeen.add(i); // Patch Name
for (let i = 0; i < MOD_ASSIGN_TARGETS.length; i++) {
  const rb = getRibbonTargetByteIndex(i);
  bytesSeen.add(rb);
  bytesSeen.add(rb + 1);
  const vb = getVelocityTargetByteIndex(i);
  bytesSeen.add(vb);
  bytesSeen.add(vb + 1);
}
bytesSeen.add(236); bytesSeen.add(237); bytesSeen.add(238); // Active indicators
assert(bytesSeen.size === PATCH_DATA_LEN, `Expected 100% coverage of ${PATCH_DATA_LEN} bytes, got ${bytesSeen.size}`);
assert(CHORUS_TYPES.length === 12, 'Expected 12 Chorus types');
assert(DELAY_TYPES.length === 5, 'Expected 5 Delay types');
assert(MOD_ASSIGN_TARGETS.length === 40, 'Expected 40 Velocity/Ribbon targets');

// 3. Verify Roland checksum math against JP-8000 Manual p. 127 Example 1 & Example 2
assert(computeRolandChecksum([0x01, 0x00, 0x10, 0x03, 0x1d]) === 0x4f, 'Manual p. 127 Ex 1 checksum failed');
assert(computeRolandChecksum([0x03, 0x02, 0x42, 0x00, 0x00, 0x00, 0x01, 0x6f]) === 0x49, 'Manual p. 127 Ex 2 checksum failed');
assert(computeRolandChecksum([0x00, 0x00, 0x00, 0x00]) === 0x00, 'Checksum wrap 128 -> 0 failed');

// 4. Verify User Patch addressing (U:A11..U:B88 -> 02 00 00 00 .. 02 01 7E 00)
assert(formatSlotCode(0) === 'A11' && formatSlotCode(63) === 'A88', 'Bank A slot codes failed');
assert(formatSlotCode(64) === 'B11' && formatSlotCode(127) === 'B88', 'Bank B slot codes failed');
const a0 = userPatchIndexToAddress(0);
const a63 = userPatchIndexToAddress(63);
const a64 = userPatchIndexToAddress(64);
const a127 = userPatchIndexToAddress(127);
assert(a0[0] === 2 && a0[1] === 0 && a0[2] === 0 && a0[3] === 0, 'A11 addr invalid');
assert(a63[0] === 2 && a63[1] === 0 && a63[2] === 0x7e && a63[3] === 0, 'A88 addr invalid');
assert(a64[0] === 2 && a64[1] === 1 && a64[2] === 0 && a64[3] === 0, 'B11 addr invalid');
assert(a127[0] === 2 && a127[1] === 1 && a127[2] === 0x7e && a127[3] === 0, 'B88 addr invalid');
assert(addressToUserPatchIndex(a127) === 127 && addressToUserPatchIndex(a64) === 64, 'Reverse user addr failed');

// 5. Verify 2-byte Velocity & Ribbon Assign encoding (MSB 00..01, LSB 00..7F, center 00 7F)
const testP = createInitPatch('saw');
setModAssignDepth(testP, 'velocity', 16, 127); // Cutoff +127 -> 0xFE = [0x01, 0x7E]
const vcOff = getVelocityTargetByteIndex(16);
assert(testP.bytes[vcOff] === 0x01 && testP.bytes[vcOff + 1] === 0x7e, 'Vel +127 byte encoding failed');
assert(getModAssignDepth(testP, 'velocity', 16) === 127, 'Vel +127 decode failed');

setModAssignDepth(testP, 'ribbon', 12, -50); // OSC2 Range -50 -> 0x4D = [0x00, 0x4D]
const rrOff = getRibbonTargetByteIndex(12);
assert(testP.bytes[rrOff] === 0x00 && testP.bytes[rrOff + 1] === 0x4d, 'Rib OSC2 Range -50 encoding failed');
assert(getModAssignDepth(testP, 'ribbon', 12) === -50, 'Rib OSC2 Range -50 decode failed');

setModAssignDepth(testP, 'ribbon', 13, 100); // OSC2 Fine +100 -> 0xE3 = [0x01, 0x63]
const rfOff = getRibbonTargetByteIndex(13);
assert(testP.bytes[rfOff] === 0x01 && testP.bytes[rfOff + 1] === 0x63, 'Rib OSC2 Fine +100 encoding failed');
assert(getModAssignDepth(testP, 'ribbon', 13) === 100, 'Rib OSC2 Fine +100 decode failed');

// 6. Verify 2-packet DT1 SysEx round-trip (140B + 123B = 263B) for User & Temp Upper/Lower
for (const tpl of ['saw', 'supersaw', 'pad']) {
  const p = createInitPatch(tpl);
  setModAssignDepth(p, 'velocity', 26, 64); // Amp Level +64
  setModAssignDepth(p, 'ribbon', 39, -32);  // Portamento Time -32

  const [pkt1, pkt2] = encodePatchSysExPackets(p, 73, { deviceId: 0x12, toEditBuffer: false });
  assert(pkt1.length === PACKET1_SYSEX_LEN && pkt2.length === PACKET2_SYSEX_LEN, 'Packet lengths invalid');
  assert(pkt1[2] === 0x12 && pkt1[3] === 0x00 && pkt1[4] === 0x06 && pkt1[5] === 0x12, 'DT1 header invalid');
  for (const pkt of [pkt1, pkt2]) {
    for (let i = 1; i < pkt.length - 1; i++) {
      assert(pkt[i] <= 0x7f, `Byte > 0x7F at ${i}`);
    }
  }

  const combined = encodePatchSysEx(p, 73, { deviceId: 0x12, toEditBuffer: false });
  assert(combined.length === PATCH_SYSEX_TOTAL_LEN, `Expected ${PATCH_SYSEX_TOTAL_LEN}B total, got ${combined.length}`);
  const dec = decodePatchSysExStream(combined);
  assert(dec.length === 1 && dec[0].checksumOk && !dec[0].isEditBuffer && dec[0].patchIdx === 73, 'User 2-pkt decode failed');
  assert(dec[0].deviceId === 0x12 && dec[0].patch.name === p.name, 'Decoded deviceId/name mismatch');
  assert(getModAssignDepth(dec[0].patch, 'velocity', 26) === 64, 'Velocity assign lost across 2-packet boundary');
  assert(getModAssignDepth(dec[0].patch, 'ribbon', 39) === -32, 'Ribbon assign lost in packet 2');

  const eb = encodePatchSysEx(p, 0, { deviceId: DEFAULT_DEVICE_ID, toEditBuffer: true, part: 'lower' });
  const decEb = decodePatchSysExStream(eb);
  assert(decEb.length === 1 && decEb[0].isEditBuffer && decEb[0].part === 'lower' && decEb[0].checksumOk, 'Temp Lower decode failed');
}

// 7. Verify RQ1, live 12B/13B DT1, and Bank Select / PC
const rq = encodeRequestPatch(0);
assert(rq.length === 16 && rq[5] === 0x11 && rq[6] === 0x02 && rq[12] === 0x01 && rq[13] === 0x6f, 'RQ1 User Patch invalid');
const rqEb = encodeRequestEditBuffer('upper');
assert(rqEb.length === 16 && rqEb[6] === 0x01 && rqEb[8] === 0x40, 'RQ1 Temp Upper invalid');
const dt1Single = encodeParamDt1(41, 96, { part: 'upper' }); // Cutoff (0x29) = 96 -> 13B
assert(dt1Single.length === 13 && dt1Single[8] === 0x40 && dt1Single[9] === 0x29 && dt1Single[10] === 96, '13B live DT1 invalid');
const dt1Pair = encodeParamDt1(156, [0x01, 0x20], { part: 'lower' }); // Vel LFO1 (0x01 1C) on Lower (0x42 + 1 = 0x43) -> 14B
assert(dt1Pair.length === 14 && dt1Pair[8] === 0x43 && dt1Pair[9] === 0x1c && dt1Pair[10] === 1 && dt1Pair[11] === 0x20, '14B live DT1 Lower invalid');
const [cc0, cc32, pc] = encodeBankAndProgramChange(1, 65, { preset: true });
assert(cc0[1] === 0 && cc0[2] === 81 && cc32[1] === 32 && cc32[2] === 0 && pc[1] === 65, 'Bank/PC Preset invalid');

// 8. Verify 8 groups x 16 slots (A11..B88), JSON round-trip, cross-synth guard & Multi-SysEx
assert(GROUP_SIZE === 16 && RAM_GROUPS.length === 8, 'Expected 8 groups of 16');
assert(slotToHardwareAddress(0, 0).code === 'A11' && slotToHardwareAddress(7, 15).code === 'B88', 'Group slot bounds mismatch');

const grp = createEmptyBank('JP8K Test Group', 4); // Bank B B11-B28
const groupSyx = encodeBankSysEx(grp);
assert(groupSyx.length === 3 * PATCH_SYSEX_TOTAL_LEN, `Expected 3 populated patches = ${3 * PATCH_SYSEX_TOTAL_LEN}B, got ${groupSyx.length}`);
const decGroup = decodeMultiSysEx(groupSyx);
assert(decGroup.length === 3 && decGroup[0].patchIdx === 64, 'Multi-SysEx 2-packet decode failed');

const imported = bankFromSysExPatches(decGroup, 'Imported JP8K', 4);
assert(imported.slots[0].name === 'Init Saw' && imported.slots[1].name === 'Init SuperSaw' && imported.slots[2].name === 'Init JP Pad', 'Imported names mismatch');

const jsonStr = serializeBankJson(grp);
const parsed = JSON.parse(jsonStr);
assert(parsed.synth === 'roland-jp8000', 'JSON synth id mismatch');
assert(parsed.slots[0].sysex.length === PATCH_SYSEX_TOTAL_LEN * 2, 'Packed hex length mismatch');
assert(parsed.slots[3].empty === true && parsed.slots[3].sysex === '', 'Empty slot serialization failed');
const rtBank = parseBankJson(jsonStr);
assert(rtBank.name === 'JP8K Test Group' && rtBank.groupId === 4 && rtBank.slots[1].name === 'Init SuperSaw', 'JSON round-trip failed');

let wrongSynthRejected = false;
try {
  parseBankJson(JSON.stringify({ ...parsed, synth: 'behringer-deepmind12' }));
} catch (err) {
  wrongSynthRejected = /behringer-deepmind12/i.test(String(err));
}
assert(wrongSynthRejected, 'Cross-synth JSON guard failed');

print('ALL JP-8000 CODEC & BANK TESTS PASSED (60 direct params + 80x2B Vel/Rib + 16B Name + 3 Ind = 239B, 2-pkt DT1 140B+123B, RQ1, 8x16 groups)');
