import {
  PARAMETERS,
  PARAM_BY_ID,
  createBasicSound,
  encodeParamCC,
  decodeParamCC,
  packPatchBytes,
  unpackPatchBytes,
  encodeSoundDumpSysEx,
  decodeSoundDumpSysEx,
  encodeSoundDumpRequest,
  encodeEnableAllMIDI,
  encodeProgramChange,
} from './max-midi.js';

function assert(cond, msg = 'Assertion failed') {
  if (!cond) throw new Error(msg);
}
function assertEqual(actual, expected, msg = '') {
  if (actual !== expected) {
    throw new Error(`${msg ? msg + ': ' : ''}expected ${expected}, got ${actual}`);
  }
}
function assertArrayEqual(actual, expected, msg = '') {
  assertEqual(actual.length, expected.length, `${msg} length`);
  for (let i = 0; i < expected.length; i++) {
    assertEqual(actual[i], expected[i], `${msg}[${i}]`);
  }
}

// 1. Verify all 35 parameters (#02..#36) exist and are unique
assertEqual(PARAMETERS.length, 35, 'Should define all 35 parameters (#02..#36)');
for (let id = 2; id <= 36; id++) {
  assert(PARAM_BY_ID.has(id), `Missing parameter #${id}`);
}

// 2. Verify Table 2 CC left-justification for every parameter
const expectedShifts = {
  2: 1, 3: 2, 4: 3, 5: 6, 6: 3, 7: 6, 8: 3, 9: 3, 10: 3, 11: 3,
  12: 6, 13: 6, 14: 6, 15: 1, 16: 6, 17: 3, 18: 2, 19: 6, 20: 2,
  21: 0, 22: 1, 23: 3, 24: 6, 25: 3, 26: 3, 27: 3, 28: 3, 29: 6,
  30: 5, 31: 1, 32: 3, 33: 3, 34: 3, 35: 3, 36: 3,
};

for (const p of PARAMETERS) {
  const shift = expectedShifts[p.id];
  const [st0, cc0, val0] = encodeParamCC(3, p.id, p.min);
  assertEqual(st0, 0xB2, 'Channel 3 CC status should be 0xB2');
  assertEqual(cc0, p.id, `CC num for #${p.id}`);
  assertEqual(val0, p.min << shift, `Min CC shift for #${p.id}`);
  assertEqual(decodeParamCC(p.id, val0), p.min, `Decode min #${p.id}`);

  const [, , valMax] = encodeParamCC(3, p.id, p.max);
  assertEqual(valMax, p.max << shift, `Param #${p.id} max CC shift mismatch`);
  assertEqual(decodeParamCC(p.id, valMax), p.max, `Decode max #${p.id}`);
}

// 3. Verify Table 1 exact byte/bit positions by isolating each parameter individually
function zeroPatch() {
  const p = {};
  for (let id = 2; id <= 36; id++) p[id] = 0;
  // LFO shape param #19 = 1 (Square) sets Z6 = 0 so all 128 bits are 0
  p[19] = 1;
  return p;
}

{
  const bytes = packPatchBytes(zeroPatch());
  for (let i = 0; i < 16; i++) {
    assertEqual(bytes[i], 0, `Byte ${i} should be 0 for zeroPatch`);
  }
}

// Check every single field's exact byte & bit position against Manual p.41 Table 1:
const singleFieldBitChecks = [
  { id: 2,  val: 0b101011, expect: { 0: 0b00101011 } },
  { id: 3,  val: 0b10110,  expect: { 0: 0b10000000, 1: 0b00000101 } },
  { id: 4,  val: 0b1101,   expect: { 1: 0b01101000 } },
  { id: 6,  val: 0b1011,   expect: { 1: 0b10000000, 2: 0b00000101 } },
  { id: 8,  val: 0b1001,   expect: { 2: 0b01001000 } },
  { id: 9,  val: 0b0111,   expect: { 2: 0b10000000, 3: 0b00000011 } },
  { id: 10, val: 0b1110,   expect: { 3: 0b01110000 } },
  { id: 11, val: 0b1101,   expect: { 3: 0b10000000, 4: 0b00000110 } },
  { id: 15, val: 0b101101, expect: { 4: 0b01101000, 5: 0b00000001 } },
  { id: 17, val: 0b1010,   expect: { 5: 0b00010100 } },
  { id: 18, val: 0b10111,  expect: { 5: 0b11100000, 6: 0b00000010 } },
  { id: 20, val: 0b11001,  expect: { 6: 0b01100100 } },
  { id: 21, val: 0b1101011, expect: { 6: 0b10000000, 7: 0b00110101 } },
  { id: 22, val: 0b101110, expect: { 7: 0b10000000, 8: 0b00001011 } },
  { id: 23, val: 0b1101,   expect: { 8: 0b11010000 } },
  { id: 25, val: 0b1011,   expect: { 9: 0b00001011 } },
  { id: 26, val: 0b0110,   expect: { 9: 0b01100000 } },
  { id: 27, val: 0b1001,   expect: { 10: 0b00001001 } },
  { id: 28, val: 0b1110,   expect: { 10: 0b11100000 } },
  { id: 31, val: 0b101011, expect: { 11: 0b00101011 } },
  { id: 36, val: 0b1001,   expect: { 11: 0b01000000, 12: 0b00000010 } },
  { id: 32, val: 0b1101,   expect: { 12: 0b00110100 } },
  { id: 33, val: 0b1011,   expect: { 12: 0b11000000, 13: 0b00000010 } },
  { id: 34, val: 0b0101,   expect: { 13: 0b00010100 } },
  { id: 35, val: 0b1101,   expect: { 13: 0b01000000, 14: 0b00000011 } },
  // Switch bits Byte E (14): - Z4 Z3 Z2 Z1 Z0 Y3 Y2
  { id: 12, val: 1, expect: { 14: 0b00000100 } }, // Z0 OSC SAW
  { id: 13, val: 1, expect: { 14: 0b00001000 } }, // Z1 OSC TRI
  { id: 14, val: 1, expect: { 14: 0b00010000 } }, // Z2 OSC PULSE
  { id: 7,  val: 1, expect: { 14: 0b00100000 } }, // Z3 OSC ENV INVERT
  { id: 24, val: 1, expect: { 14: 0b01000000 } }, // Z4 FIL ENV INVERT
  // Switch bits Byte F (15): - - ZB ZA Z9 Z8 Z7 Z6
  { id: 19, val: 0, expect: { 15: 0b00000001 } }, // Z6 LFO SHAPE (1=TRI -> param #19 = 0)
  { id: 5,  val: 1, expect: { 15: 0b00000010 } }, // Z7 LFO OSC
  { id: 16, val: 1, expect: { 15: 0b00000100 } }, // Z8 LFO PULSE
  { id: 29, val: 1, expect: { 15: 0b00001000 } }, // Z9 LFO FILTER
  { id: 30, val: 1, expect: { 15: 0b00010000 } }, // ZA FIL HALF
  { id: 30, val: 2, expect: { 15: 0b00100000 } }, // ZB FIL FULL
];

for (const tc of singleFieldBitChecks) {
  const p = zeroPatch();
  p[tc.id] = tc.val;
  const bytes = packPatchBytes(p);
  for (let i = 0; i < 16; i++) {
    const exp = tc.expect[i] ?? 0;
    assertEqual(
      bytes[i],
      exp,
      `Param #${tc.id}=${tc.val} Byte ${i} (expected 0b${exp.toString(2).padStart(8, '0')}, got 0b${bytes[i].toString(2).padStart(8, '0')})`
    );
  }
  const unpacked = unpackPatchBytes(bytes);
  assertEqual(unpacked[tc.id], tc.val, `Round-trip failed for param #${tc.id}`);
}

// 4. Full randomized SysEx round-trip (500 random patches across slots 0..99)
for (let trial = 0; trial < 500; trial++) {
  const patch = {};
  for (const p of PARAMETERS) {
    patch[p.id] = Math.floor(Math.random() * (p.max - p.min + 1)) + p.min;
  }
  const preset = trial % 100;
  const sysex = encodeSoundDumpSysEx(preset, patch);

  assertEqual(sysex.length, 37, 'SysEx length');
  assertEqual(sysex[0], 0xF0, 'SysEx start');
  assertEqual(sysex[1], 0x01, 'SCI ID');
  assertEqual(sysex[2], 0x08, 'MAX ID');
  assertEqual(sysex[3], preset, 'Preset byte');
  assertEqual(sysex[36], 0xF7, 'SysEx EOX');
  for (let i = 4; i < 36; i++) {
    assert(sysex[i] >= 0 && sysex[i] <= 0x0F, `Nibble ${i} out of range: ${sysex[i]}`);
  }

  const decoded = decodeSoundDumpSysEx(sysex);
  assert(decoded !== null, 'decodeSoundDumpSysEx returned null');
  assertEqual(decoded.preset, preset, 'Decoded preset');
  for (const p of PARAMETERS) {
    assertEqual(decoded.patch[p.id], patch[p.id], `Trial ${trial} param #${p.id}`);
  }
}

// 5. Verify Six-Trak dump receive compatibility (deviceId 0x05)
{
  const patch = createBasicSound('pulse');
  const sysex = encodeSoundDumpSysEx(87, patch);
  sysex[2] = 0x05;
  const decoded = decodeSoundDumpSysEx(sysex);
  assert(decoded !== null, 'Six-Trak decode');
  assertEqual(decoded.deviceId, 0x05, 'Six-Trak ID');
  assertEqual(decoded.preset, 87, 'Six-Trak preset');
  assertEqual(decoded.patch[14], 1, 'Pulse on');
  assertEqual(decoded.patch[15], 31, 'Pulse width 31');
  assertEqual(decoded.patch[21], 127, 'Cutoff 127');
  assertEqual(decoded.patch[30], 2, 'Filter kbd full');
}

// 6. Verify helper SysEx & Program Change builders
assertArrayEqual(Array.from(encodeSoundDumpRequest(42)), [0xF0, 0x01, 0x00, 42, 0xF7], 'Dump request');
assertArrayEqual(Array.from(encodeEnableAllMIDI()), [0xF0, 0x01, 0x7E, 0xF7], 'Enable all MIDI');
assertArrayEqual(Array.from(encodeProgramChange(3, 85)), [0xC2, 85], 'Program change');

const log = typeof print === 'function' ? print : console.log;
log('ALL MAX MIDI CODEC TESTS PASSED (35 params, Table 1 bit map, Table 2 CC, 500x SysEx round-trip)!');
