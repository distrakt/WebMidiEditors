import {
  SYSEX_LENGTH,
  PARAMETERS,
  PARAM_BY_KEY,
  formatSlotCode,
  formatLfoSpeed,
  createInitPatch,
  getParamValue,
  setParamValue,
  getModSlot,
  setModSlotField,
  getModifier,
  setModifierField,
  getArpStep,
  setArpStepField,
  encodeByteSysEx,
  encodeParamSysEx,
  decodeParamSysEx,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeBankAndProgramChange,
} from '../Blofeld/blofeld-midi.js';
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
} from '../Blofeld/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

// 1. Check module syntax of Blofeld app.js
const appSrc = read(`${root}/Blofeld/app.js`);
checkModuleSyntax(appSrc);

// 2. Check parameter definitions & unique keys
assert(PARAMETERS.length === 208, `Expected 208 parameters, got ${PARAMETERS.length}`);
const keys = new Set(PARAMETERS.map((p) => p.key));
assert(keys.size === PARAMETERS.length, 'Duplicate parameter key');

// 2b. Check factory Init neutral/FX hidden defaults on createInitPatch('saw')
const sawInit = createInitPatch('saw');
assert(sawInit.bytes[98] === 127, 'Filter 2 cutoff should default open (127)');
assert(sawInit.bytes[148] === 100, 'FX2 Reverb decay default missing');
assert(sawInit.bytes[154] === 110, 'FX2 Reverb damping default clobbered by shared byte');
assert(sawInit.bytes[170] === 64, 'LFO 1 keytrack should be 64');
assert(sawInit.bytes[263] === 64 && sawInit.bytes[308] === 64, 'Mod matrix amounts must default neutral (64)');

// 2c. Check Clocked Delay, invBool (Limit WT), packed Env Mode/Trigger, Mod Matrix, Modifiers & Arp Step codecs
const clkParam = PARAM_BY_KEY.get('fx2_clk_len');
assert(getParamValue(sawInit, clkParam) === 15, `Expected factory clkLen 15, got ${getParamValue(sawInit, clkParam)}`);
sawInit.bytes[156] = 127;
assert(getParamValue(sawInit, clkParam) === 0, 'Clocked Delay unset byte 127 must decode to 0');

const limWt = PARAM_BY_KEY.get('osc1limitwt');
assert(getParamValue(sawInit, limWt) === 1, 'Limit WT raw byte 0 must decode to 1 (On)');
setParamValue(sawInit, limWt, 0);
assert(sawInit.bytes[14] === 1 && getParamValue(sawInit, limWt) === 0, 'Limit WT 0 (Off) must write byte 1');

const e1m = PARAM_BY_KEY.get('envelope1mode');
const e1t = PARAM_BY_KEY.get('envelope1trigger');
setParamValue(sawInit, e1m, 3); // Loop S1S2
setParamValue(sawInit, e1t, 1); // Single
assert(sawInit.bytes[196] === 0x23, `Expected packed Env1 byte 0x23, got 0x${sawInit.bytes[196].toString(16)}`);
assert(getParamValue(sawInit, e1m) === 3 && getParamValue(sawInit, e1t) === 1, 'Env1 mode/trigger unpack failed');

setModSlotField(sawInit, 5, 'source', 1);
setModSlotField(sawInit, 5, 'destination', 20);
setModSlotField(sawInit, 5, 'amount', 96);
const ms5 = getModSlot(sawInit, 5);
assert(ms5.source === 1 && ms5.destination === 20 && ms5.amount === 96, 'Mod Matrix slot 5 round-trip failed');

setModifierField(sawInit, 2, 'sourceA', 6);
setModifierField(sawInit, 2, 'sourceB', 11);
setModifierField(sawInit, 2, 'operation', 2);
setModifierField(sawInit, 2, 'constant', 80);
const mf2 = getModifier(sawInit, 2);
assert(mf2.sourceA === 6 && mf2.sourceB === 11 && mf2.operation === 2 && mf2.constant === 80, 'Modifier 2 round-trip failed');

setArpStepField(sawInit, 4, 'step', 6); // Chord
setArpStepField(sawInit, 4, 'glide', 1);
setArpStepField(sawInit, 4, 'accent', 7);
setArpStepField(sawInit, 4, 'length', 0); // Legato
setArpStepField(sawInit, 4, 'timing', 5);
const st4 = getArpStep(sawInit, 4);
assert(st4.step === 6 && st4.glide === 1 && st4.accent === 7 && st4.length === 0 && st4.timing === 5, 'Arp step 4 round-trip failed');
assert(formatLfoSpeed(112, 1) === 'CLK 1/8', `Expected CLK 1/8 for speed 112, got ${formatLfoSpeed(112, 1)}`);
assert(encodeByteSysEx(sawInit, 261).length === 10, 'encodeByteSysEx length mismatch');

// 3. Verify 392-byte SNDD round-trip, checksum, special packing & lossless untouched bytes
for (const tpl of ['saw', 'wavetable', 'pad']) {
  const p = createInitPatch(tpl);
  setParamValue(p, PARAM_BY_KEY.get('osc1octave'), 6); // 2' -> byte 16 + 6*12 = 88
  assert(p.bytes[1] === 88, `Expected osc1octave raw byte 88, got ${p.bytes[1]}`);
  p.bytes[58] = 0x01; // Bit 0 (Allocation Mono) preserved when setting Unisono
  setParamValue(p, PARAM_BY_KEY.get('unisono'), 4);       // 5V -> bits 4..6 = 0x40
  assert(p.bytes[58] === 0x41, `Expected packed byte 58 = 0x41, got 0x${p.bytes[58].toString(16)}`);

  // Untouched byte (Arp Step 4 at byte 330) must survive losslessly
  p.bytes[330] = 0x5B;

  const syx = encodePatchSysEx(p, 3, 127, { toEditBuffer: false });
  assert(syx.length === SYSEX_LENGTH, `Expected 392B SNDD, got ${syx.length}`);
  assert(syx[0] === 0xF0 && syx[1] === 0x3E && syx[2] === 0x13 && syx[4] === 0x10 && syx[391] === 0xF7, 'SNDD framing invalid');
  assert(syx[5] === 3 && syx[6] === 127, 'Bank D #127 header mismatch');
  for (let i = 1; i < syx.length - 1; i++) {
    assert(syx[i] <= 0x7F, `Data byte > 0x7F at ${i}`);
  }

  const dec = decodePatchSysEx(syx);
  assert(dec && dec.checksumOk && !dec.isEditBuffer, 'SNDD decode/checksum failed');
  assert(dec.bank === 3 && dec.patchNum === 127 && formatSlotCode(dec.bank, dec.patchNum) === 'D128', 'Slot D128 mismatch');
  assert(dec.patch.name === p.name, `Name mismatch: "${dec.patch.name}" vs "${p.name}"`);
  assert(dec.patch.bytes[330] === 0x5B, 'Untouched arp byte 330 lost');
  assert(getParamValue(dec.patch, PARAM_BY_KEY.get('osc1octave')) === 6, 'Decoded osc1octave mismatch');
  assert((dec.patch.bytes[58] & 0x01) === 1, 'Decoded oscallocation bit 0 lost');
  assert(getParamValue(dec.patch, PARAM_BY_KEY.get('unisono')) === 4, 'Decoded unisono mismatch');

  // Checksum wildcard 0x7F accepted on RX
  const wildSyx = new Uint8Array(syx);
  wildSyx[390] = 0x7F;
  assert(decodePatchSysEx(wildSyx)?.checksumOk === true, 'Wildcard checksum 0x7F must be accepted');
}

// 4. Verify Edit Buffer SNDD (7F 00), 9-byte SNDR, and 10-byte SNDP
const ebSyx = encodePatchSysEx(createInitPatch('saw'), 0, 0, { toEditBuffer: true });
const decEb = decodePatchSysEx(ebSyx);
assert(decEb && decEb.isEditBuffer && decEb.checksumOk, 'Edit Buffer SNDD failed');

const reqPatch = encodeRequestPatch(7, 127);
assert(reqPatch.length === 9 && reqPatch[4] === 0x00 && reqPatch[5] === 7 && reqPatch[6] === 127 && reqPatch[8] === 0xF7, '9B SNDR preset failed');
const reqEb = encodeRequestEditBuffer();
assert(reqEb.length === 9 && reqEb[5] === 0x7F && reqEb[6] === 0x00, '9B SNDR edit buffer failed');

const testPatch = createInitPatch('saw');
setParamValue(testPatch, PARAM_BY_KEY.get('envelope1attack'), 73); // byte 199 -> hh=1, pp=71
const sndp = encodeParamSysEx(testPatch, PARAM_BY_KEY.get('envelope1attack'));
assert(sndp.length === 10 && sndp[4] === 0x20 && sndp[5] === 0x00 && sndp[6] === 1 && sndp[7] === 71 && sndp[8] === 73, '10B SNDP env1 attack failed');
const decSndp = decodeParamSysEx(sndp);
assert(decSndp && decSndp.index === 199 && decSndp.rawVal === 73, 'SNDP decode mismatch');

const [bsMsg, pcMsg] = encodeBankAndProgramChange(1, 7, 127);
assert(bsMsg[1] === 32 && bsMsg[2] === 7 && pcMsg[0] === 0xC0 && pcMsg[1] === 127, 'Bank/PC encoding failed');

// 5. Verify 64 groups x 16 slots (A001..H128), JSON & Multi-SysEx round-trip
assert(GROUP_SIZE === 16, `Expected GROUP_SIZE 16, got ${GROUP_SIZE}`);
assert(RAM_GROUPS.length === 64, `Expected 64 RAM_GROUPS, got ${RAM_GROUPS.length}`);
assert(slotToHardwareAddress(0, 0).code === 'A001', 'First slot must be A001');
assert(slotToHardwareAddress(63, 15).code === 'H128', 'Last slot must be H128');

const grp = createEmptyBank('Blofeld Test Group', 8); // Bank B B001-B016
const groupSyx = encodeBankSysEx(grp);
assert(groupSyx.length === 3 * SYSEX_LENGTH, `Expected 3 populated slots = ${3 * SYSEX_LENGTH}B, got ${groupSyx.length}`);
const decGroup = decodeMultiSysEx(groupSyx);
assert(decGroup.length === 3 && decGroup[0].bank === 1 && decGroup[0].patchNum === 0, 'Multi-SysEx decode failed');

const imported = bankFromSysExPatches(decGroup, 'Imported Test', 8);
assert(imported.slots[0].name === 'Init Saw' && imported.slots[1].name === 'Init Wavetable' && imported.slots[2].name === 'Init Pad', 'bankFromSysExPatches names mismatch');

const jsonStr = serializeBankJson(grp);
const rawParsed = JSON.parse(jsonStr);
assert(typeof rawParsed.slots[0].sysex === 'string' && rawParsed.slots[0].sysex.length === 784, `Expected 784-char packed hex sysex, got ${rawParsed.slots[0].sysex?.length}`);
assert(rawParsed.slots[0].sysex.startsWith('f03e13') && rawParsed.slots[0].sysex.endsWith('f7'), 'Packed hex sysex must start with f03e13 and end with f7');
assert(rawParsed.slots[3].empty === true && rawParsed.slots[3].sysex === '', 'Empty slot must serialize with empty sysex');
assert(typeof rawParsed.slots[0].created === 'string' && rawParsed.slots[0].created.length > 0, 'Slot created timestamp missing');
const rtBank = parseBankJson(jsonStr);
assert(rtBank.name === 'Blofeld Test Group' && rtBank.groupId === 8 && rtBank.slots[1].name === 'Init Wavetable', 'JSON bank round-trip failed');
assert(rtBank.slots[0].synced === false && rtBank.slots[3].empty === true, 'Parsed JSON slots must start unsynced and preserve empty slots');

print('ALL BLOFELD CODEC & BANK TESTS PASSED (208 params + Mod Matrix/Modifiers/Arp Steps, 392B SNDD, 9B SNDR, 10B SNDP, 64 groups x 16 slots)');
