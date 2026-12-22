import {
  SYSEX_LENGTH,
  DATA_LENGTH,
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
} from '../K4r/k4r-midi.js';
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
} from '../K4r/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Check module syntax of K4r app.js
const appSrc = read(`${root}/K4r/app.js`);
checkModuleSyntax(appSrc);

// 2. Check parameter definitions, unique keys, and 256-wave table
assert(WAVE_NAMES.length === 256, `Expected 256 waves, got ${WAVE_NAMES.length}`);
assert(WAVE_NAMES[0] === 'SIN 1ST' && WAVE_NAMES[9] === 'SAW 1' && WAVE_NAMES[255] === 'LOOP 12', 'Wave table endpoints mismatch');
assert(formatWave(9) === '10 SAW 1' && formatWave(255) === '256 LOOP 12', 'formatWave mismatch');
assert(formatFixedKey(0) === 'C-1' && formatFixedKey(60) === 'C4' && formatFixedKey(115) === 'G8', 'formatFixedKey mismatch');

assert(PARAMETERS.length === 142, `Expected 142 Single parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate K4r parameter key');

// 3. Verify bitfield packing across s13, s14, s15, s34+s38 (wave 9-bit), s42, s54, s104
const p = createInitPatch('saw');
assert(p.bytes.length === DATA_LENGTH, `Expected 131B payload, got ${p.bytes.length}`);
assert(p.bytes[130] === computeChecksum(p.bytes), 'Init Saw checksum invalid');

setParamValue(p, PARAM_BY_KEY.get('sourcemode'), 2); // Double (bits 1..0 = 2)
setParamValue(p, PARAM_BY_KEY.get('polymode'), 3);   // Solo 2 (bits 3..2 = 0x0C)
setParamValue(p, PARAM_BY_KEY.get('ams1s2'), 1);     // bit 4 = 0x10
setParamValue(p, PARAM_BY_KEY.get('ams3s4'), 1);     // bit 5 = 0x20
assert(p.bytes[13] === 0x3e, `Expected s13 = 0x3E, got 0x${p.bytes[13].toString(16)}`);

// Init Saw must have S1 active (raw bit 0 = 0) and S2..S4 muted (raw bits 1..3 = 1)
assert(p.bytes[14] === 0x0e, `Expected Init Saw s14 = 0x0E (S1 active, S2-S4 muted), got 0x${p.bytes[14].toString(16)}`);
assert(getParamValue(p, PARAM_BY_KEY.get('s1mute')) === 1 && getParamValue(p, PARAM_BY_KEY.get('s2mute')) === 0, 'Init Saw s1/s2 mute decode failed');

setParamValue(p, PARAM_BY_KEY.get('s1mute'), 1); // raw bit 0 = 0 (active)
setParamValue(p, PARAM_BY_KEY.get('s2mute'), 0); // raw bit 1 = 1 (muted)
setParamValue(p, PARAM_BY_KEY.get('s3mute'), 1); // raw bit 2 = 0 (active)
setParamValue(p, PARAM_BY_KEY.get('s4mute'), 0); // raw bit 3 = 1 (muted)
setParamValue(p, PARAM_BY_KEY.get('vibshape'), 3); // Rnd -> bits 5..4 = 0x30
assert(p.bytes[14] === 0x3a, `Expected s14 = 0x3A, got 0x${p.bytes[14].toString(16)}`);

setParamValue(p, PARAM_BY_KEY.get('pitchbend'), 12);
setParamValue(p, PARAM_BY_KEY.get('wheelassign'), 2); // DCF -> bits 5..4 = 0x20
assert(p.bytes[15] === 0x2c, `Expected s15 = 0x2C, got 0x${p.bytes[15].toString(16)}`);

// 9-bit Wave Select + KS Curve packed in s34 & s38
setParamValue(p, PARAM_BY_KEY.get('s1kscurve'), 5); // bits 6..4 = 0x50
setParamValue(p, PARAM_BY_KEY.get('s1wave'), 255);  // hi=1 (s34 bit 0), lo=127 (s38)
assert(p.bytes[34] === 0x51 && p.bytes[38] === 0x7f, `Wave/KS packing failed: s34=0x${p.bytes[34].toString(16)}, s38=0x${p.bytes[38].toString(16)}`);
assert(getParamValue(p, PARAM_BY_KEY.get('s1wave')) === 255 && getParamValue(p, PARAM_BY_KEY.get('s1kscurve')) === 5, 'Wave/KS unpack failed');

// s42 Fixed Key Sw (invBool: UI 1 = Fixed Key ON -> bit 6 = 0; UI 0 = Fixed Key OFF -> bit 6 = 1) + Coarse
setParamValue(p, PARAM_BY_KEY.get('s2keytrack'), 1); // Fixed Key ON -> bit 6 = 0
setParamValue(p, PARAM_BY_KEY.get('s2coarse'), 36); // +12 st
assert(p.bytes[43] === 36, `Expected s43 = 36 (Fixed Key ON), got ${p.bytes[43]}`);
const fixOnMsg = encodeParamSysEx(p, PARAM_BY_KEY.get('s2keytrack'), 1);
assert(fixOnMsg[6] === 38 && fixOnMsg[7] === 0x02 && fixOnMsg[8] === 0, '10H Fixed Key ON must send raw 0 (key track off)');
setParamValue(p, PARAM_BY_KEY.get('s2keytrack'), 0); // Fixed Key OFF -> bit 6 = 1
assert(p.bytes[43] === (0x40 | 36), `Expected s43 = 0x64 (Fixed Key OFF), got 0x${p.bytes[43].toString(16)}`);
const fixOffMsg = encodeParamSysEx(p, PARAM_BY_KEY.get('s2keytrack'), 1);
assert(fixOffMsg[6] === 38 && fixOffMsg[7] === 0x02 && fixOffMsg[8] === 1, '10H Fixed Key OFF must send raw 1 (key track on)');

// s54 Vel Curve + Vib Sw + Pres->Freq Sw
setParamValue(p, PARAM_BY_KEY.get('s3velcurve'), 6); // bits 4..2 = 0x18
setParamValue(p, PARAM_BY_KEY.get('s3vibsw'), 1);    // bit 1 = 0x02
setParamValue(p, PARAM_BY_KEY.get('s3prsfreq'), 1);  // bit 0 = 0x01
assert(p.bytes[56] === 0x1b, `Expected s56 = 0x1B, got 0x${p.bytes[56].toString(16)}`);

// s104 Resonance + LFO Sw
setParamValue(p, PARAM_BY_KEY.get('f2res'), 7);
setParamValue(p, PARAM_BY_KEY.get('f2lfosw'), 1);
assert(p.bytes[105] === 0x0f, `Expected s105 = 0x0F, got 0x${p.bytes[105].toString(16)}`);

// 4. Verify 10-byte 10H Parameter Send (including Wave MSB in sub2 bit 0 and null for s14 mutes)
const waveParamMsg = encodeParamSysEx(p, PARAM_BY_KEY.get('s1wave'), 4);
assert(
  waveParamMsg.length === 10 &&
    waveParamMsg[1] === 0x40 &&
    waveParamMsg[2] === 0x03 && // Ch 4 -> 0x03
    waveParamMsg[3] === 0x10 &&
    waveParamMsg[6] === 36 &&
    waveParamMsg[7] === 0x01 && // S1 (0<<1) | MSB 1
    waveParamMsg[8] === 0x7f &&
    waveParamMsg[9] === 0xf7,
  '10H Wave Select MSB encoding failed'
);
const s3CutoffMsg = encodeParamSysEx(p, PARAM_BY_KEY.get('f2cutoff'), 1);
assert(s3CutoffMsg[6] === 55 && s3CutoffMsg[7] === 0x02, '10H F2 subIdx=1 should set sub2=0x02');
assert(encodeParamSysEx(p, PARAM_BY_KEY.get('s1mute'), 1) === null, 's1mute must return null for 10H');

// 5. Verify 140-byte 20H & 23H SysEx round-trip, 9-byte 00H request, PC, and 40H..43H ACK
for (const tpl of ['saw', 'brass', 'pad']) {
  const tp = createInitPatch(tpl);
  const syx20 = encodePatchSysEx(tp, 3, 15, { channel: 6, toEditBuffer: false }); // D-16 = 63 (0x3F)
  assert(syx20.length === SYSEX_LENGTH, `Expected 140B 20H, got ${syx20.length}`);
  assert(syx20[1] === 0x40 && syx20[2] === 5 && syx20[3] === 0x20 && syx20[6] === 0x00 && syx20[7] === 63, '20H header mismatch');
  for (let i = 1; i < syx20.length - 1; i++) {
    assert(syx20[i] <= 0x7f, `Data byte > 0x7F at ${i}`);
  }
  const dec20 = decodePatchSysEx(syx20);
  assert(dec20 && dec20.checksumOk && !dec20.isEditBuffer, '20H decode failed');
  assert(dec20.channel === 6 && dec20.bank === 3 && dec20.patchNum === 15 && formatSlotCode(dec20.bank, dec20.patchNum) === 'D-16', 'D-16 slot mismatch');
  assert(dec20.patch.name === tp.name, `Name mismatch: "${dec20.patch.name}" vs "${tp.name}"`);

  const syx23 = encodePatchSysEx(tp, 0, 0, { channel: 2, toEditBuffer: true });
  const dec23 = decodePatchSysEx(syx23);
  assert(dec23 && dec23.isEditBuffer && dec23.checksumOk && dec23.channel === 2, '23H edit buffer decode failed');
}

const req = encodeRequestPatch(3, 15, { channel: 3 });
assert(req.length === 9 && req[2] === 2 && req[3] === 0x00 && req[6] === 0x00 && req[7] === 63 && req[8] === 0xf7, '9B 00H request failed');
const pc = encodeProgramChange(5, 2, 0); // C-1 = 32
assert(pc.length === 2 && pc[0] === 0xc4 && pc[1] === 32, 'Program Change failed');

assert(decodeWriteStatusSysEx(new Uint8Array([0xf0, 0x40, 0x00, 0x40, 0x00, 0x04, 0xf7]))?.kind === 'ok', '40H ACK failed');
assert(decodeWriteStatusSysEx(new Uint8Array([0xf0, 0x40, 0x00, 0x42, 0x00, 0x04, 0xf7]))?.kind === 'protect', '42H Protect decode failed');

// 6. Verify 21H 64-patch Block Single Dump decoding
const blockBytes = new Uint8Array(9 + 64 * DATA_LENGTH);
blockBytes.set([0xf0, 0x40, 0x00, 0x21, 0x00, 0x04, 0x00, 0x00], 0);
const tplBrass = createInitPatch('brass');
for (let i = 0; i < 64; i++) {
  blockBytes.set(tplBrass.bytes, 8 + i * DATA_LENGTH);
}
blockBytes[blockBytes.length - 1] = 0xf7;
const decBlock = decodeBlockSinglesSysEx(blockBytes);
assert(decBlock && decBlock.length === 64 && decBlock[63].bank === 3 && decBlock[63].patchNum === 15, '21H Block Single decode failed');
const decViaMulti = decodeMultiSysEx(blockBytes);
assert(decViaMulti.length === 64, 'decodeMultiSysEx should expand 21H 64-single block');

// 7. Verify 4 banks x 16 slots, JSON & SysEx round-trip + cross-synth JSON guard
assert(GROUP_SIZE === 16 && RAM_GROUPS.length === 4, 'Expected 4 banks x 16 slots');
assert(slotToHardwareAddress(0, 0).code === 'A-1' && slotToHardwareAddress(3, 15).code === 'D-16', 'Bank A-1..D-16 addressing mismatch');

const grp = createEmptyBank('K4r Test Bank', 1); // Bank B
const groupSyx = encodeBankSysEx(grp, 1);
assert(groupSyx.length === 3 * SYSEX_LENGTH, `Expected 3 populated slots = ${3 * SYSEX_LENGTH}B, got ${groupSyx.length}`);
const decGroup = decodeMultiSysEx(groupSyx);
assert(decGroup.length === 3 && decGroup[0].bank === 1 && decGroup[0].patchNum === 0, 'Multi-SysEx decode failed');

const imported = bankFromSysExPatches(decGroup, 'Imported K4r', 1);
assert(imported.slots[0].name === 'Init Saw' && imported.slots[1].name === 'Init Brass' && imported.slots[2].name === 'Init Pad', 'bankFromSysExPatches names mismatch');

const jsonStr = serializeBankJson(grp);
const rawParsed = JSON.parse(jsonStr);
assert(rawParsed.synth === 'kawai-k4r', 'JSON synth id mismatch');
assert(rawParsed.slots[0].sysex.length === 280 && rawParsed.slots[0].sysex.startsWith('f0400020'), 'Packed hex sysex invalid');
assert(rawParsed.slots[3].empty === true && rawParsed.slots[3].sysex === '', 'Empty slot serialization invalid');
const rtBank = parseBankJson(jsonStr);
assert(rtBank.name === 'K4r Test Bank' && rtBank.groupId === 1 && rtBank.slots[1].name === 'Init Brass', 'JSON round-trip failed');

let rejectedWrongSynth = false;
try {
  parseBankJson(JSON.stringify({ synth: 'waldorf-blofeld', slots: [] }));
} catch (err) {
  rejectedWrongSynth = err.message.includes('waldorf-blofeld') && err.message.includes('kawai-k4r');
}
assert(rejectedWrongSynth, 'Cross-synth JSON must be rejected');

print('ALL K4R CODEC & BANK TESTS PASSED (142 params, 256 waves, 140B 20H/23H, 10B 10H, 9B 00H, 21H 64-patch block, 4 banks x 16 slots)');
