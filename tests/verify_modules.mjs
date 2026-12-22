import * as maxMidi from '../Max/max-midi.js';
import * as maxBank from '../Max/bank-store.js';
import * as m1000Midi from '../Matrix1000/matrix1000-midi.js';
import * as m1000Bank from '../Matrix1000/bank-store.js';

const root = '.';

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

// 1. Check module syntax for all shared + MAX + Matrix-1000 JS files
const files = [
  'common/file-io.js',
  'common/kbd-play.js',
  'common/ui-helpers.js',
  'common/dialogs.js',
  'common/webmidi-host.js',
  'common/bank-store-factory.js',
  'common/param-controls.js',
  'common/archive-browser.js',
  'common/group-file-io.js',
  'common/group-sidebar.js',
  'common/editor-chrome.js',
  'common/editor-engine.js',
  'Max/max-midi.js',
  'Max/bank-store.js',
  'Max/app.js',
  'Matrix1000/matrix1000-midi.js',
  'Matrix1000/bank-store.js',
  'Matrix1000/app.js',
];

for (const rel of files) {
  const src = readFile(`${root}/${rel}`);
  checkModuleSyntax(src);
}
print(`OK: checkModuleSyntax passed for all ${files.length} JS modules.`);

// 2. MAX bank-store checks
assert(maxBank.RAM_SLOT_MIN === 80, `MAX RAM_SLOT_MIN=${maxBank.RAM_SLOT_MIN}`);
assert(maxBank.RAM_SLOT_MAX === 98, `MAX RAM_SLOT_MAX=${maxBank.RAM_SLOT_MAX}`);
assert(maxBank.RAM_SLOT_COUNT === 19, `MAX RAM_SLOT_COUNT=${maxBank.RAM_SLOT_COUNT}`);
assert(maxBank.SCRATCH_RAM_SLOT === 99, `MAX SCRATCH_RAM_SLOT=${maxBank.SCRATCH_RAM_SLOT}`);

const maxB = maxBank.createEmptyBank('Test MAX');
const maxKeys = Object.keys(maxB.slots).map(Number).sort((a, b) => a - b);
assert(maxKeys.length === 19, `MAX slots count=${maxKeys.length}`);
assert(maxKeys[0] === 80 && maxKeys[18] === 98, `MAX slot range ${maxKeys[0]}..${maxKeys[18]}`);
assert(!('99' in maxB.slots), 'MAX bank should not contain reserved slot 99');

const maxSyx = maxBank.encodeBankSysEx(maxB);
assert(maxSyx.length === 19 * 37, `MAX bank syx length=${maxSyx.length}, expected 703`);

const decodedMax = maxBank.decodeMultiSysEx(maxSyx);
assert(decodedMax.length === 19, `decodedMax.length=${decodedMax.length}`);
assert(decodedMax[0].preset === 80 && decodedMax[18].preset === 98, 'decodedMax preset range 80..98');

// JSON round-trip (packed 74-char hex sysex) & backward compatibility with legacy 20-slot bank (containing slot 99)
const maxDefault = maxBank.createEmptyBank();
assert(maxDefault.name === 'max-80-98.json', `Expected default MAX filename max-80-98.json, got ${maxDefault.name}`);
const maxJsonStr = maxBank.serializeBankJson(maxB);
const maxJson = JSON.parse(maxJsonStr);
assert(typeof maxJson.slots[80].sysex === 'string' && maxJson.slots[80].sysex.length === 74, `Expected 74-char packed hex sysex, got ${maxJson.slots[80].sysex?.length}`);
assert(maxJson.slots[80].sysex.startsWith('f001') && maxJson.slots[80].sysex.endsWith('f7'), 'MAX packed hex sysex framing invalid');
assert(maxJson.slots[81].empty === true && maxJson.slots[81].sysex === '', 'MAX empty slot must serialize with empty sysex');
const maxRt = maxBank.parseBankJson(maxJsonStr);
assert(maxRt.slots[80].name === 'Init Saw' && maxRt.slots[80].empty === false && maxRt.slots[81].empty === true, 'MAX packed hex JSON round-trip failed');
maxJson.slots[99] = { name: 'Legacy 99', notes: '', empty: false, params: maxMidi.createBasicSound('saw') };
const normalizedLegacy = maxBank.normalizeBank(maxJson);
const normKeys = Object.keys(normalizedLegacy.slots).map(Number).sort((a, b) => a - b);
assert(normKeys.length === 19, `normalizedLegacy count=${normKeys.length}`);
assert(!('99' in normalizedLegacy.slots), 'legacy slot 99 should be dropped');
print('OK: MAX bank-store (19 slots 80..98, #99 reserved, 703-byte syx, packed hex JSON + legacy compat).');

// 3. Parameter counts & Matrix-1000 codec & bank-store checks
assert(maxMidi.PARAMETERS.length === 35, `MAX PARAMETERS.length=${maxMidi.PARAMETERS.length}`);
assert(m1000Midi.PARAMETERS.length === 96, `M1000 PARAMETERS.length=${m1000Midi.PARAMETERS.length}`);

const mixParam = m1000Midi.PARAMETERS.find(p => p.param === 20);
assert(mixParam && mixParam.invertSlider === true, 'Matrix-1000 param #20 should have invertSlider: true');
const sawInit = m1000Midi.createInitPatch('saw');
assert(sawInit.params[mixParam.byte] === 63, `Init 1-Osc Saw mix=${sawInit.params[mixParam.byte]}, expected 63 (DCO 1 solo)`);

const mB = m1000Bank.createEmptyBank('Test M1000', 0);
assert(mB.slots.length === 20, `M1000 slots.length=${mB.slots.length}`);
const mSyx = m1000Bank.encodeBankSysEx(mB);
assert(mSyx.length === 20 * 275, `M1000 bank syx length=${mSyx.length}, expected 5500`);
const decodedM = m1000Bank.decodeMultiSysEx(mSyx);
assert(decodedM.length === 20, `decodedM.length=${decodedM.length}`);
const mJsonStr = m1000Bank.serializeBankJson(mB);
const mRaw = JSON.parse(mJsonStr);
assert(typeof mRaw.slots[0].sysex === 'string' && mRaw.slots[0].sysex.length === 550, `Expected 550-char packed hex sysex, got ${mRaw.slots[0].sysex?.length}`);
assert(mRaw.slots[0].sysex.startsWith('f0100601') && mRaw.slots[0].sysex.endsWith('f7'), 'M1000 packed hex sysex framing invalid');
assert(mRaw.slots[3].empty === true && mRaw.slots[3].sysex === '', 'M1000 empty slot must serialize with empty sysex');
assert(typeof mRaw.slots[0].created === 'string' && mRaw.slots[0].created.length > 0, 'M1000 slot created timestamp missing');
const mParsed = m1000Bank.parseBankJson(mJsonStr);
assert(mParsed.slots.length === 20 && mParsed.name === 'Test M1000', 'M1000 JSON round-trip');
assert(mParsed.slots[0].synced === false && mParsed.slots[3].empty === true, 'M1000 parsed slots must start unsynced');

// Verify cross-synth JSON rejection
let wrongSynthRejected = false;
try {
  m1000Bank.parseBankJson(maxJsonStr);
} catch (err) {
  wrongSynthRejected = /oberheim-matrix-1000/.test(err.message) && /sci-max/.test(err.message);
}
assert(wrongSynthRejected, 'Expected Matrix-1000 parseBankJson to reject MAX JSON');

let wrongSynthRejected2 = false;
try {
  maxBank.parseBankJson(mJsonStr);
} catch (err) {
  wrongSynthRejected2 = /sci-max/.test(err.message) && /oberheim-matrix-1000/.test(err.message);
}
assert(wrongSynthRejected2, 'Expected MAX parseBankJson to reject Matrix-1000 JSON');
print('OK: Matrix-1000 codec & bank-store (invertSlider, 5500-byte syx, packed hex JSON round-trip, cross-synth JSON guard).');
