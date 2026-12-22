import {
  PARAMETERS,
  PATCH_SYSEX_LENGTH,
  RAW_PATCH_LENGTH,
  SCRATCH_SLOT,
  MAX_USER_SLOT,
  formatSlotCode,
  createInitPatch,
  encodePatchSysEx,
  decodePatchSysEx,
  decodeAckSysEx,
  decodeEmptySlotSysEx,
  encodeRequestPatch,
  encodeVersionRequest,
  decodeVersionResponse,
  encodeBankAndProgramChange,
  encodeContinuousCCPair,
  decodeContinuousCCMsb,
  applyContinuousCCLsb,
  encodeParamCCs,
  decodeSteppedCCValue,
  packBytesTo7Bit,
  unpack7BitToBytes,
} from '../Pro800/pro800-midi.js';
import {
  RAM_GROUPS,
  createEmptyBank,
  encodeBankSysEx,
  decodeMultiSysEx,
  bankFromSysExPatches,
  serializeBankJson,
  parseBankJson,
} from '../Pro800/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Check module syntax of app.js too
const appSrc = read(`${root}/Pro800/app.js`);
checkModuleSyntax(appSrc);

// 2. Check parameter counts & unique keys
assert(PARAMETERS.length === 64, `Expected 64 parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate parameter key!');

// 3. 7-bit packing round-trip across arbitrary bytes
const testBytes = new Uint8Array(RAW_PATCH_LENGTH);
for (let i = 0; i < testBytes.length; i++) testBytes[i] = (i * 37 + 13) & 0xFF;
const packed = packBytesTo7Bit(testBytes);
assert(packed.every((b) => b <= 0x7F), 'Packed bytes must all be <= 0x7F');
const unpacked = unpack7BitToBytes(packed);
assert(unpacked.length === testBytes.length, `Unpacked length mismatch: ${unpacked.length}`);
for (let i = 0; i < testBytes.length; i++) {
  assert(unpacked[i] === testBytes[i], `Byte mismatch at ${i}`);
}

// 4. Patch SysEx round-trip (all 3 templates + custom values + microtuning/chord preservation)
for (const tpl of ['saw', 'brass', 'pad']) {
  const p = createInitPatch(tpl);
  p.params.pbRange = 12;
  p.params.lfoDestFreq = 1;
  p.params.lfoDestFilter = 1;
  p.params.lfoDestPW = 1;
  p.params.lfoTarget = 2; // Osc B Only (0x10)
  p.params.arpMode = 4;
  p.extra.chord = [0, 4, 7, 11, 255, 255, 255, 255];
  p.extra.tuning[4] = 0xAE;
  const syx = encodePatchSysEx(p, SCRATCH_SLOT);
  assert(syx.length === PATCH_SYSEX_LENGTH, `Expected 210B SysEx, got ${syx.length}`);
  assert(syx[0] === 0xF0 && syx[syx.length - 1] === 0xF7, 'SysEx framing invalid');
  assert(syx[8] === 0x78 && syx[9] === 0x0F && syx[10] === 0x03, 'D99 address invalid');
  for (let i = 1; i < syx.length - 1; i++) {
    assert(syx[i] <= 0x7F, `Data byte > 0x7F at ${i}`);
  }
  const dec = decodePatchSysEx(syx);
  assert(dec && dec.slot === SCRATCH_SLOT && dec.bank === 3 && dec.patchNum === 99, 'Decoded slot mismatch');
  assert(dec.formatVersion === 0x6F, 'Expected 0x6F format');
  assert(dec.patch.name === p.name, `Name mismatch: "${dec.patch.name}" vs "${p.name}"`);
  assert(dec.patch.params.pbRange === 12, `pbRange mismatch: ${dec.patch.params.pbRange}`);
  assert(dec.patch.params.lfoDestFreq === 1 && dec.patch.params.lfoDestFilter === 1 && dec.patch.params.lfoDestPW === 1, 'LFO dest bits mismatch');
  assert(dec.patch.params.lfoTarget === 2, `LFO target mismatch: ${dec.patch.params.lfoTarget}`);
  assert(dec.patch.params.arpMode === 4, `arpMode mismatch: ${dec.patch.params.arpMode}`);
  assert(dec.patch.extra.chord[2] === 7 && dec.patch.extra.chord[4] === 255, 'Chord bytes lost');
  assert(dec.patch.extra.tuning[4] === 0xAE, 'Tuning bytes lost');
  for (const param of PARAMETERS) {
    assert(
      dec.patch.params[param.key] === p.params[param.key],
      `Param ${param.key} round-trip mismatch: ${dec.patch.params[param.key]} vs ${p.params[param.key]}`
    );
  }
}

// 5. Decode real FW 1.2/1.3 (0x6E) Meantone dump from Defros doc
const hex6E = 'F0 00 20 32 00 01 24 00 78 65 00 41 25 16 61 00 6E 00 00 3A 00 00 00 00 00 02 00 1C 00 00 00 00 00 00 5B 4C 00 12 3B 23 00 58 7F 21 7F 00 00 00 00 00 52 03 7F 7F 00 00 00 00 00 00 00 00 00 00 00 00 00 30 00 00 00 00 7F 7F 01 00 01 00 00 00 00 00 00 00 00 00 01 00 01 00 01 00 00 00 01 01 02 02 00 04 00 00 00 00 00 00 00 78 01 00 00 7F 7F 7F 7F 07 7F 7F 7F 00 00 00 00 6B 2E 7F 7C 3E 62 56 1D 09 3D 2B 0C 57 3D 1D 3D 06 07 3E 67 5A 03 3D 56 4C 47 5E 3E 67 5A 03 3D 4F 7C 5B 0D 3E 2B 0C 57 2D 3D 62 56 1D 3D 18 51 02 35 3E 00 00 00 00 00 00 00 01 00 4D 65 61 6E 00 74 6F 6E 65 00 F7';
const bytes6E = new Uint8Array(hex6E.split(/\s+/).map((x) => parseInt(x, 16)));
const dec6E = decodePatchSysEx(bytes6E);
assert(dec6E && dec6E.slot === 101 && formatSlotCode(dec6E.slot) === 'B01', '0x6E slot decode failed');
assert(dec6E.patch.name === 'Meantone', `Expected "Meantone", got "${dec6E.patch.name}"`);
assert(dec6E.patch.extra.tuning[4] === 0xAE, `Expected Meantone tuning[4]=0xAE, got 0x${dec6E.patch.extra.tuning[4].toString(16)}`);

// 6. Version response & Request & Bank/PC
const verReq = encodeVersionRequest();
assert(verReq.length === 11 && verReq[8] === 0x08, 'Version req invalid');
const verDec = decodeVersionResponse(new Uint8Array([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00, 0x09, 0x00, 0x01, 0x04, 0x06, 0xF7]));
assert(verDec && verDec.text === '1.4.6', 'Version decode failed');

const reqD99 = encodeRequestPatch(SCRATCH_SLOT);
assert(reqD99[8] === 0x77 && reqD99[9] === 0x0F && reqD99[10] === 0x03, 'Request D99 invalid');

const [bm, pm] = encodeBankAndProgramChange(1, SCRATCH_SLOT);
assert(bm[0] === 0xB0 && bm[1] === 0x00 && bm[2] === 3, 'Bank select D invalid');
assert(pm[0] === 0xC0 && pm[1] === 99, 'PC 99 invalid');

// 7. CC encode & decode round-trip (Pro-800 11-bit: (msb_u16 & 0xF000) | (lsb << 5))
for (const p of PARAMETERS) {
  const testVal = p.kind === 'u16' ? 12345 : p.kind === 'pbRange' ? 12 : p.max;
  const msgs = encodeParamCCs(1, p.key, testVal);
  assert(msgs.length >= 1, `No CCs generated for ${p.key}`);
  if (p.kind === 'u16') {
    assert(msgs.length === 2, `Expected 2 CCs for ${p.key}`);
    const afterMsb = decodeContinuousCCMsb(msgs[0][2]);
    const recon = applyContinuousCCLsb(afterMsb, msgs[1][2]);
    assert(Math.abs(recon - testVal) <= 8, `11-bit CC round-trip failed for ${p.key}: ${recon} vs ${testVal}`);
  } else if (p.kind === 'pbRange') {
    assert(msgs.length === 1 && Math.round(msgs[0][2] / 4) === 12, 'pbRange CC round-trip failed');
  } else {
    const recon = decodeSteppedCCValue(p, msgs[0][2]);
    assert(recon === testVal, `Stepped CC round-trip failed for ${p.key}: ${recon} vs ${testVal}`);
  }
}

// 7b. Hardware-verified 11-bit cases: Freq A 603 (9888 -> CC8=77, CC80=84) & Cutoff 796 (13056 -> CC15=101, CC87=96)
const freqAMsgs = encodeParamCCs(1, 'freqA', 9888);
assert(freqAMsgs[0][1] === 8 && freqAMsgs[0][2] === 77 && freqAMsgs[1][1] === 80 && freqAMsgs[1][2] === 84, `Freq A 603 mismatch: ${freqAMsgs[0][2]}, ${freqAMsgs[1][2]}`);
const cutoffMsgs = encodeParamCCs(1, 'vcfCutoff', 13056);
assert(cutoffMsgs[0][1] === 15 && cutoffMsgs[0][2] === 101 && cutoffMsgs[1][1] === 87 && cutoffMsgs[1][2] === 96, `Cutoff 796 mismatch: ${cutoffMsgs[0][2]}, ${cutoffMsgs[1][2]}`);
const maxMsgs = encodeParamCCs(1, 'vcfCutoff', 16383);
assert(maxMsgs.length === 1 && maxMsgs[0][1] === 15 && maxMsgs[0][2] === 127, 'Exact max should send MSB=127 only');
for (let v = 0; v <= 16383; v += 7) {
  const pair = encodeContinuousCCPair(v);
  if (pair.exactMax) continue;
  const hwAfterMsb = Math.floor((pair.msb * 65535) / 127);
  assert((hwAfterMsb & 0xF000) === pair.top4, `MSB bucket mismatch at v=${v}`);
  const hwFinal = (hwAfterMsb & 0xF000) | (pair.lsb << 5);
  const targetU16 = ((v << 2) | (v >> 12)) & 0xFFFF;
  assert(Math.abs(hwFinal - targetU16) <= 32, `11-bit error too large at v=${v}: ${hwFinal} vs ${targetU16}`);
}

// 8. Bank store: 20 groups (last group D80-D98 has 19 slots), SysEx & packed hex JSON round-trip
assert(RAM_GROUPS.length === 20, `Expected 20 RAM groups, got ${RAM_GROUPS.length}`);
assert(RAM_GROUPS[19].count === 19 && RAM_GROUPS[19].baseSlot === 380, 'Group 19 D80-D98 mismatch');

const bank0 = createEmptyBank('Test Bank A', 0);
const syxBank0 = encodeBankSysEx(bank0);
assert(syxBank0.length === 20 * PATCH_SYSEX_LENGTH, `Bank0 SysEx length: ${syxBank0.length}`);
assert(decodeMultiSysEx(syxBank0).length === 20, 'Bank0 multi-SysEx decode count mismatch');

const bank19 = createEmptyBank('Test Bank D80', 19);
const syxBank19 = encodeBankSysEx(bank19);
assert(syxBank19.length === 19 * PATCH_SYSEX_LENGTH, `Bank19 SysEx length: ${syxBank19.length}`);
const dec19 = decodeMultiSysEx(syxBank19);
assert(dec19.length === 19 && dec19[18].slot === MAX_USER_SLOT, 'Bank19 last slot must be D98 (398)');

const jsonText = serializeBankJson(bank0);
const parsedJson = JSON.parse(jsonText);
assert(typeof parsedJson.slots[0].sysex === 'string' && parsedJson.slots[0].sysex.length === PATCH_SYSEX_LENGTH * 2, `Expected 420-char packed hex sysex, got ${parsedJson.slots[0].sysex?.length}`);
assert(parsedJson.slots[3].empty === true && parsedJson.slots[3].sysex === '', 'Empty slot JSON should have empty sysex');
const rtBank = parseBankJson(jsonText);
assert(rtBank.name === 'Test Bank A' && rtBank.slots[0].name === 'Init 1-Osc Saw', 'JSON bank round-trip failed');
assert(rtBank.slots[3].empty === true && rtBank.slots[0].empty === false, 'JSON empty/populated round-trip failed');
const defaultBank0 = createEmptyBank('', 0);
assert(defaultBank0.name === 'pro800-a00-a19.json', `Expected default filename pro800-a00-a19.json, got ${defaultBank0.name}`);
const defaultBank19 = createEmptyBank('', 19);
assert(defaultBank19.name === 'pro800-d80-d98.json', `Expected default filename pro800-d80-d98.json, got ${defaultBank19.name}`);

// 9. Empty/unwritten slot SysEx detection (bare F0 F7, error 01, and unwritten flash 78)
const bareEmpty = new Uint8Array([0xF0, 0xF7]);
const e0 = decodeEmptySlotSysEx(bareEmpty);
assert(e0 && e0.empty && e0.reason === 'empty-f0-f7', 'bare F0 F7 empty detection failed');

const ack00 = new Uint8Array([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00, 0x01, 0x00, 0x00, 0xF7]);
assert(decodeAckSysEx(ack00)?.ok === true, '01 00 00 should decode as Write ACK OK');
assert(decodeEmptySlotSysEx(ack00) === null, '01 00 00 must NOT decode as empty/error');

const err01 = new Uint8Array([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00, 0x01, 0x00, 0x01, 0xF7]);
assert(decodeAckSysEx(err01) === null, '01 00 01 must NOT decode as Write ACK OK');
const e1 = decodeEmptySlotSysEx(err01);
assert(e1 && e1.empty && e1.reason === 'error-01', 'error-01 empty detection failed');

const unwrittenB00 = new Uint8Array([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00, 0x78, 0x64, 0x00, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0x7F, 0xF7]);
const e2 = decodeEmptySlotSysEx(unwrittenB00);
assert(e2 && e2.empty && e2.slot === 100 && e2.reason === 'unwritten-flash', 'unwritten-flash empty detection failed');

const validSyx = encodePatchSysEx(createInitPatch('saw'), 100);
assert(decodeEmptySlotSysEx(validSyx) === null, 'Valid patch must NOT be treated as empty');

// 10. /empty sentinel round-trip via encodeBankSysEx -> decodeMultiSysEx -> bankFromSysExPatches
const decBank0 = decodeMultiSysEx(syxBank0);
assert(decBank0[0].patch.name === 'Init 1-Osc Saw', 'Populated slot name wrong');
assert(decBank0[3].patch.name === '/empty', `Expected empty slot encoded as /empty, got "${decBank0[3].patch.name}"`);
const importedBank0 = bankFromSysExPatches(decBank0, 'RT');
assert(importedBank0.slots[0].empty === false && importedBank0.slots[3].empty === true && importedBank0.slots[3].name === '', '/empty sentinel round-trip failed');

print('ALL PRO-800 CODEC & BANK TESTS PASSED (64 params, 210B SysEx, 0x6E/0x6F, empty-slot, /empty sentinel, 20 groups)');
