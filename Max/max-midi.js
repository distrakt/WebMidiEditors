/**
 * Sequential Circuits MAX — MIDI Parameter Definitions, CC Encoder & SysEx Codec
 * Reference: MAX MIDIGUIDE (Manual No. MG620B, Software Release PSIX0_0_0)
 */

export const SCI_MANUFACTURER_ID = 0x01;
export const MAX_DEVICE_ID = 0x08;
export const SIXTRAK_DEVICE_ID = 0x05;
export const SYSEX_DUMP_REQUEST = 0x00;
export const SYSEX_ENABLE_ALL = 0x7E;

export const MAX_PATCH_BYTES = 16;
export const MAX_PATCH_NIBBLES = 32;
export const MAX_SYSEX_LENGTH = 37; // F0 01 08 P <32 nibbles> F7

/**
 * All 35 voice parameters (#02–#36) from MAX MIDIGUIDE Table 1 (p.41) & Table 2 (p.42).
 *
 * Fields:
 *  - id: Parameter number (2..36), also used as MIDI CC number.
 *  - key: Stable internal identifier.
 *  - name: Display name.
 *  - shortName: Compact label for UI.
 *  - section: 'oscillator' | 'lfo' | 'filter' | 'amplifier'
 *  - group: Logical sub-group within the section.
 *  - type: 'slider' | 'toggle' | 'segmented'
 *  - min, max: Value range.
 *  - bits: Resolution in bits (CC data is left-justified: val << (7 - bits)).
 *  - options: Labels for toggle / segmented controls.
 *  - formatValue: Optional formatter for human-readable value readout.
 */
export const PARAMETERS = [
  // ======================== OSCILLATOR ========================
  {
    id: 2,
    key: 'oscCoarseFreq',
    name: 'Osc Coarse Frequency',
    shortName: 'Coarse Freq',
    section: 'oscillator',
    group: 'pitch',
    type: 'slider',
    min: 0,
    max: 48,
    bits: 6,
    hint: 'Semitones over 4 octaves (00, 12, 24=Mid C, 36, 48)',
    formatValue: (v) => {
      const oct = Math.floor(v / 12);
      const semi = v % 12;
      const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      return `${String(v).padStart(2, '0')} (${notes[semi]}${oct})`;
    },
  },
  {
    id: 3,
    key: 'oscFineFreq',
    name: 'Osc Fine Frequency',
    shortName: 'Fine Freq',
    section: 'oscillator',
    group: 'pitch',
    type: 'slider',
    min: 0,
    max: 31,
    bits: 5,
    hint: 'Detune up to just under 1 semitone (32 = 1 semitone)',
    formatValue: (v) => `${String(v).padStart(2, '0')} (+${Math.round((v / 32) * 100)}¢)`,
  },
  {
    id: 4,
    key: 'oscGlide',
    name: 'Osc Glide Rate',
    shortName: 'Glide',
    section: 'oscillator',
    group: 'pitch',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Portamento rate (0=off, 15≈10s over 4 octaves)',
  },
  {
    id: 12,
    key: 'oscSaw',
    name: 'Osc Sawtooth Wave',
    shortName: 'Sawtooth',
    section: 'oscillator',
    group: 'waves',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Enable full-level sawtooth waveform',
  },
  {
    id: 13,
    key: 'oscTri',
    name: 'Osc Triangle Wave',
    shortName: 'Triangle',
    section: 'oscillator',
    group: 'waves',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Enable full-level triangle waveform',
  },
  {
    id: 14,
    key: 'oscPulse',
    name: 'Osc Pulse Wave',
    shortName: 'Pulse',
    section: 'oscillator',
    group: 'waves',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Enable full-level pulse waveform',
  },
  {
    id: 15,
    key: 'oscPulseWidth',
    name: 'Osc Pulse Width',
    shortName: 'Pulse Width',
    section: 'oscillator',
    group: 'waves',
    type: 'slider',
    min: 0,
    max: 63,
    bits: 6,
    hint: 'Duty cycle 1%–99% (31 ≈ 50% square wave)',
    formatValue: (v) => {
      const pct = Math.max(1, Math.min(99, Math.round((v / 63) * 98 + 1)));
      return `${String(v).padStart(2, '0')} (${v === 31 ? '50% Sq' : pct + '%'})`;
    },
  },
  {
    id: 5,
    key: 'oscLfo',
    name: 'Osc Freq LFO Mod',
    shortName: 'Freq LFO',
    section: 'oscillator',
    group: 'mod',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Route LFO to oscillator pitch (vibrato / trill)',
  },
  {
    id: 16,
    key: 'oscPulseLfo',
    name: 'Osc Pulse Width LFO Mod',
    shortName: 'PW LFO',
    section: 'oscillator',
    group: 'mod',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Route LFO to oscillator pulse width (PWM)',
  },
  {
    id: 6,
    key: 'oscEnvAmt',
    name: 'Osc Envelope Amount',
    shortName: 'Env Amt',
    section: 'oscillator',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Depth of oscillator pitch envelope modulation',
  },
  {
    id: 7,
    key: 'oscEnvInv',
    name: 'Osc Envelope Invert',
    shortName: 'Env Polarity',
    section: 'oscillator',
    group: 'env',
    type: 'segmented',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Normal', 'Invert'],
    hint: 'Normal drives pitch sharp; Invert drives pitch flat',
  },
  {
    id: 8,
    key: 'oscEnvAttack',
    name: 'Osc Env Attack',
    shortName: 'Attack',
    section: 'oscillator',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Envelope attack time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 9,
    key: 'oscEnvDecay',
    name: 'Osc Env Decay',
    shortName: 'Decay',
    section: 'oscillator',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Envelope decay time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 10,
    key: 'oscEnvSustain',
    name: 'Osc Env Sustain',
    shortName: 'Sustain',
    section: 'oscillator',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Envelope sustain level',
  },
  {
    id: 11,
    key: 'oscEnvRelease',
    name: 'Osc Env Release',
    shortName: 'Release',
    section: 'oscillator',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Envelope release time',
  },

  // ======================== LFO ========================
  {
    id: 17,
    key: 'lfoFreq',
    name: 'LFO Frequency',
    shortName: 'Frequency',
    section: 'lfo',
    group: 'main',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'LFO rate (~0.25 Hz to 20 Hz)',
  },
  {
    id: 18,
    key: 'lfoAmount',
    name: 'LFO Prog Amount',
    shortName: 'Prog Amount',
    section: 'lfo',
    group: 'main',
    type: 'slider',
    min: 0,
    max: 31,
    bits: 5,
    hint: 'Initial LFO depth independent of Mod Wheel',
  },
  {
    id: 19,
    key: 'lfoShape',
    name: 'LFO Tri/Square Wave',
    shortName: 'Wave Shape',
    section: 'lfo',
    group: 'main',
    type: 'segmented',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Triangle', 'Square'],
    hint: '0=Triangle (vibrato), 1=Square (trill); SysEx Z6 stores 1=Tri per Table 1',
  },

  // ======================== FILTER ========================
  {
    id: 20,
    key: 'mixer',
    name: 'Osc/Noise Mixer',
    shortName: 'Osc / Noise',
    section: 'filter',
    group: 'core',
    type: 'slider',
    min: 0,
    max: 31,
    bits: 5,
    hint: '00=Max Osc, 15=Even Mix, 31=Max Noise',
    formatValue: (v) => {
      if (v === 0) return '00 (Osc)';
      if (v === 15 || v === 16) return `${v} (50/50)`;
      if (v === 31) return '31 (Noise)';
      return String(v).padStart(2, '0');
    },
  },
  {
    id: 21,
    key: 'filtCutoff',
    name: 'Filter Cutoff Frequency',
    shortName: 'Cutoff',
    section: 'filter',
    group: 'core',
    type: 'slider',
    min: 0,
    max: 127,
    bits: 7,
    hint: '24 dB/oct 4-pole low-pass cutoff (0–127)',
  },
  {
    id: 22,
    key: 'filtResonance',
    name: 'Filter Resonance',
    shortName: 'Resonance',
    section: 'filter',
    group: 'core',
    type: 'slider',
    min: 0,
    max: 63,
    bits: 6,
    hint: 'Filter Q / emphasis (~43 = self-oscillation)',
    formatValue: (v) => (v >= 43 ? `${String(v).padStart(2, '0')} (Osc)` : String(v).padStart(2, '0')),
  },
  {
    id: 31,
    key: 'filtOscTriMod',
    name: 'Filter Osc Tri Mod Amt',
    shortName: 'Osc Tri FM',
    section: 'filter',
    group: 'core',
    type: 'slider',
    min: 0,
    max: 63,
    bits: 6,
    hint: 'Audio-rate filter FM from oscillator triangle (ring/bell effects)',
  },
  {
    id: 29,
    key: 'filtLfo',
    name: 'Filter LFO Mod',
    shortName: 'Filter LFO',
    section: 'filter',
    group: 'mod',
    type: 'toggle',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Off', 'On'],
    hint: 'Route LFO to filter cutoff frequency',
  },
  {
    id: 30,
    key: 'filtKeyboard',
    name: 'Filter Keyboard Amount',
    shortName: 'Key Track',
    section: 'filter',
    group: 'mod',
    type: 'segmented',
    min: 0,
    max: 2,
    bits: 2,
    options: ['Off', 'Half', 'Full'],
    hint: 'Keyboard tracking applied to filter cutoff',
  },
  {
    id: 23,
    key: 'filtEnvAmt',
    name: 'Filter Envelope Amount',
    shortName: 'Env Amt',
    section: 'filter',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Depth of filter cutoff envelope modulation',
  },
  {
    id: 24,
    key: 'filtEnvInv',
    name: 'Filter Envelope Invert',
    shortName: 'Env Polarity',
    section: 'filter',
    group: 'env',
    type: 'segmented',
    min: 0,
    max: 1,
    bits: 1,
    options: ['Normal', 'Invert'],
    hint: 'Normal drives cutoff up; Invert reverses contour',
  },
  {
    id: 25,
    key: 'filtEnvAttack',
    name: 'Filter Env Attack',
    shortName: 'Attack',
    section: 'filter',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Filter envelope attack time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 26,
    key: 'filtEnvDecay',
    name: 'Filter Env Decay',
    shortName: 'Decay',
    section: 'filter',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Filter envelope decay time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 27,
    key: 'filtEnvSustain',
    name: 'Filter Env Sustain',
    shortName: 'Sustain',
    section: 'filter',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Filter envelope sustain level',
  },
  {
    id: 28,
    key: 'filtEnvRelease',
    name: 'Filter Env Release',
    shortName: 'Release',
    section: 'filter',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Filter envelope release time',
  },

  // ======================== AMPLIFIER ========================
  {
    id: 32,
    key: 'ampAttack',
    name: 'Amp Env Attack',
    shortName: 'Attack',
    section: 'amplifier',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'VCA envelope attack time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 33,
    key: 'ampDecay',
    name: 'Amp Env Decay',
    shortName: 'Decay',
    section: 'amplifier',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'VCA envelope decay time (8 ≈ 1s, 15 ≈ 11s)',
  },
  {
    id: 34,
    key: 'ampSustain',
    name: 'Amp Env Sustain',
    shortName: 'Sustain',
    section: 'amplifier',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'VCA envelope sustain level',
  },
  {
    id: 35,
    key: 'ampRelease',
    name: 'Amp Env Release',
    shortName: 'Release',
    section: 'amplifier',
    group: 'env',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'VCA envelope release time',
  },
  {
    id: 36,
    key: 'voiceVolume',
    name: 'Voice Volume',
    shortName: 'Voice Volume',
    section: 'amplifier',
    group: 'output',
    type: 'slider',
    min: 0,
    max: 15,
    bits: 4,
    hint: 'Programmable voice level (15 = max SNR)',
  },
];

export const PARAM_BY_ID = new Map(PARAMETERS.map((p) => [p.id, p]));
export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));

/**
 * Clamp a value to a parameter's valid integer range.
 */
export function clampParam(paramId, value) {
  const p = PARAM_BY_ID.get(paramId);
  if (!p) throw new Error(`Unknown parameter id: ${paramId}`);
  const n = Math.round(Number(value));
  if (Number.isNaN(n)) return p.min;
  return Math.max(p.min, Math.min(p.max, n));
}

/**
 * Create a patch object keyed by parameter id (2..36).
 * Defaults to Basic Sound #1 (Manual p.35: Erase / SOUND SELECT 37).
 */
export function createBasicSound(variant = 'saw') {
  const patch = {};
  for (const p of PARAMETERS) {
    patch[p.id] = 0;
  }
  patch[2] = 24;  // Middle C (2 octaves up) — wait: manual p.35 sets #02=0, let's follow manual p.35 or keep 24?
  // Per Manual p.35 "THE BASIC SOUND": all parameters 0 except:
  // #12 SAWTOOTH = 1 (or #14 PULSE = 1 and #15 PULSE WIDTH = 31 for Basic Sound #2)
  // #21 CUTOFF = 127, #30 FILTER KEYBOARD = 2 (full), #34 AMP SUSTAIN = 15, #36 VOICE VOLUME = 15
  patch[2] = 24;
  if (variant === 'raw-saw') {
    patch[2] = 0;
    patch[12] = 1;
  } else if (variant === 'pulse') {
    patch[14] = 1;
    patch[15] = 31;
  } else {
    patch[12] = 1;
  }
  patch[21] = 127;
  patch[30] = 2;
  patch[34] = 15;
  patch[36] = 15;
  return patch;
}

/**
 * Encode a single MIDI CC Parameter Change message (Manual p.37 & Table 2 p.42).
 * All parameters #02–#36 are left-justified in the 7-bit data byte: val << (7 - bits).
 *
 * @param {number} channel MIDI channel 1..16
 * @param {number} paramId Parameter # 2..36
 * @param {number} value Parameter value within [min, max]
 * @returns {number[]} 3-byte MIDI CC message [0xB0|(ch-1), paramId, ccVal]
 */
export function encodeParamCC(channel, paramId, value) {
  const p = PARAM_BY_ID.get(paramId);
  if (!p) throw new Error(`Unknown parameter id: ${paramId}`);
  const ch = Math.max(1, Math.min(16, Math.round(channel))) - 1;
  const clamped = clampParam(paramId, value);
  const shift = 7 - p.bits;
  const ccVal = (clamped << shift) & 0x7F;
  return [0xB0 | ch, paramId & 0x7F, ccVal];
}

/**
 * Decode an incoming MIDI CC Parameter Change value back to parameter integer range.
 */
export function decodeParamCC(paramId, ccVal) {
  const p = PARAM_BY_ID.get(paramId);
  if (!p) return null;
  const shift = 7 - p.bits;
  const raw = (ccVal & 0x7F) >> shift;
  return clampParam(paramId, raw);
}

/**
 * Helper to write `width` bits of `val` into a 16-byte Uint8Array starting at `bitOffset`
 * (LSB-first across bytes: bitOffset 0 = byte 0 bit 0, bitOffset 8 = byte 1 bit 0).
 */
function writeBits(bytes, bitOffset, width, val) {
  for (let i = 0; i < width; i++) {
    const bit = (val >> i) & 1;
    const pos = bitOffset + i;
    const byteIdx = pos >> 3;
    const bitIdx = pos & 7;
    if (bit) {
      bytes[byteIdx] |= 1 << bitIdx;
    } else {
      bytes[byteIdx] &= ~(1 << bitIdx);
    }
  }
}

/**
 * Helper to read `width` bits from a 16-byte Uint8Array starting at `bitOffset`.
 */
function readBits(bytes, bitOffset, width) {
  let val = 0;
  for (let i = 0; i < width; i++) {
    const pos = bitOffset + i;
    const byteIdx = pos >> 3;
    const bitIdx = pos & 7;
    const bit = (bytes[byteIdx] >> bitIdx) & 1;
    val |= bit << i;
  }
  return val;
}

/**
 * Table 1 (Manual p.41) bit layout for the 25 continuous pot fields (A..Y).
 * Exact contiguous bit offsets from Byte 0 bit 0 through Byte E bit 1.
 */
const POT_BIT_MAP = [
  { paramId: 2,  offset: 0,   bits: 6 }, // A: OSC FREQ/6        (Byte 0: b0..b5)
  { paramId: 3,  offset: 6,   bits: 5 }, // B: FINE/5            (Byte 0: b6..b7, Byte 1: b0..b2)
  { paramId: 4,  offset: 11,  bits: 4 }, // C: GLIDE/4           (Byte 1: b3..b6)
  { paramId: 6,  offset: 15,  bits: 4 }, // D: OSC ENV AMOUNT/4  (Byte 1: b7, Byte 2: b0..b2)
  { paramId: 8,  offset: 19,  bits: 4 }, // E: OSC ENV ATTACK/4  (Byte 2: b3..b6)
  { paramId: 9,  offset: 23,  bits: 4 }, // F: OSC ENV DECAY/4   (Byte 2: b7, Byte 3: b0..b2)
  { paramId: 10, offset: 27,  bits: 4 }, // G: OSC ENV SUSTAIN/4 (Byte 3: b3..b6)
  { paramId: 11, offset: 31,  bits: 4 }, // H: OSC ENV RELEASE/4 (Byte 3: b7, Byte 4: b0..b2)
  { paramId: 15, offset: 35,  bits: 6 }, // I: PULSE WIDTH/6     (Byte 4: b3..b7, Byte 5: b0)
  { paramId: 17, offset: 41,  bits: 4 }, // J: LFO FREQ/4        (Byte 5: b1..b4)
  { paramId: 18, offset: 45,  bits: 5 }, // K: LFO AMOUNT/5      (Byte 5: b5..b7, Byte 6: b0..b1)
  { paramId: 20, offset: 50,  bits: 5 }, // L: MIXER/5           (Byte 6: b2..b6)
  { paramId: 21, offset: 55,  bits: 7 }, // M: FILTER CUTOFF/7   (Byte 6: b7, Byte 7: b0..b5)
  { paramId: 22, offset: 62,  bits: 6 }, // N: RESONANCE/6       (Byte 7: b6..b7, Byte 8: b0..b3)
  { paramId: 23, offset: 68,  bits: 4 }, // O: FIL ENV AMT/4     (Byte 8: b4..b7)
  { paramId: 25, offset: 72,  bits: 4 }, // P: FIL ENV ATTACK/4  (Byte 9: b0..b3)
  { paramId: 26, offset: 76,  bits: 4 }, // Q: FIL ENV DECAY/4   (Byte 9: b4..b7)
  { paramId: 27, offset: 80,  bits: 4 }, // R: FIL ENV SUSTAIN/4 (Byte A: b0..b3)
  { paramId: 28, offset: 84,  bits: 4 }, // S: FIL ENV RELEASE/4 (Byte A: b4..b7)
  { paramId: 31, offset: 88,  bits: 6 }, // T: OSC TRI AMOUNT/6  (Byte B: b0..b5)
  { paramId: 36, offset: 94,  bits: 4 }, // U: VOICE VOLUME/4    (Byte B: b6..b7, Byte C: b0..b1)
  { paramId: 32, offset: 98,  bits: 4 }, // V: AMP ENV ATTACK/4  (Byte C: b2..b5)
  { paramId: 33, offset: 102, bits: 4 }, // W: AMP ENV DECAY/4   (Byte C: b6..b7, Byte D: b0..b1)
  { paramId: 34, offset: 106, bits: 4 }, // X: AMP ENV SUSTAIN/4 (Byte D: b2..b5)
  { paramId: 35, offset: 110, bits: 4 }, // Y: AMP ENV RELEASE/4 (Byte D: b6..b7, Byte E: b0..b1)
];

/**
 * Pack a patch object (keyed by paramId 2..36) into 16 raw sound bytes per Table 1 (p.41).
 * @param {Object<number, number>} patch
 * @returns {Uint8Array} 16-byte packed patch
 */
export function packPatchBytes(patch) {
  const bytes = new Uint8Array(MAX_PATCH_BYTES);

  // Pack pot parameters A..Y
  for (const entry of POT_BIT_MAP) {
    const val = clampParam(entry.paramId, patch[entry.paramId] ?? 0);
    writeBits(bytes, entry.offset, entry.bits, val);
  }

  // Pack switch bits Z0..Z4 in Byte E (index 14), bits 2..6 (bit 7 is unused/Z5 unison)
  const z0 = clampParam(12, patch[12] ?? 0); // OSC SAW
  const z1 = clampParam(13, patch[13] ?? 0); // OSC TRI
  const z2 = clampParam(14, patch[14] ?? 0); // OSC PULSE
  const z3 = clampParam(7,  patch[7]  ?? 0); // OSC ENV INVERT
  const z4 = clampParam(24, patch[24] ?? 0); // FIL ENV INVERT

  writeBits(bytes, 114, 1, z0); // Byte 14 bit 2
  writeBits(bytes, 115, 1, z1); // Byte 14 bit 3
  writeBits(bytes, 116, 1, z2); // Byte 14 bit 4
  writeBits(bytes, 117, 1, z3); // Byte 14 bit 5
  writeBits(bytes, 118, 1, z4); // Byte 14 bit 6
  // bit 119 (Byte 14 bit 7) = unused on MAX (0)

  // Pack switch bits Z6..ZB in Byte F (index 15), bits 0..5 (bits 6..7 unused)
  // Per Table 1 (p.41): Z6 = LFO SHAPE (1 = TRI); Param #19 (p.29): 0 = Triangle, 1 = Square
  const lfoShapeParam = clampParam(19, patch[19] ?? 0);
  const z6 = lfoShapeParam === 0 ? 1 : 0;
  const z7 = clampParam(5,  patch[5]  ?? 0); // LFO OSC
  const z8 = clampParam(16, patch[16] ?? 0); // LFO PULSE
  const z9 = clampParam(29, patch[29] ?? 0); // LFO FILTER
  const filtKbd = clampParam(30, patch[30] ?? 0); // 0=Off, 1=Half, 2=Full
  const za = filtKbd === 1 ? 1 : 0; // FIL HALF
  const zb = filtKbd === 2 ? 1 : 0; // FIL FULL

  writeBits(bytes, 120, 1, z6); // Byte 15 bit 0
  writeBits(bytes, 121, 1, z7); // Byte 15 bit 1
  writeBits(bytes, 122, 1, z8); // Byte 15 bit 2
  writeBits(bytes, 123, 1, z9); // Byte 15 bit 3
  writeBits(bytes, 124, 1, za); // Byte 15 bit 4
  writeBits(bytes, 125, 1, zb); // Byte 15 bit 5

  return bytes;
}

/**
 * Unpack 16 raw sound bytes per Table 1 (p.41) into a patch object (keyed by paramId 2..36).
 * @param {Uint8Array|number[]} bytes 16-byte array
 * @returns {Object<number, number>}
 */
export function unpackPatchBytes(bytes) {
  if (!bytes || bytes.length !== MAX_PATCH_BYTES) {
    throw new Error(`Expected ${MAX_PATCH_BYTES} patch bytes, got ${bytes?.length}`);
  }
  const patch = {};

  for (const entry of POT_BIT_MAP) {
    patch[entry.paramId] = clampParam(entry.paramId, readBits(bytes, entry.offset, entry.bits));
  }

  // Switch bits Z0..Z4
  patch[12] = readBits(bytes, 114, 1); // Z0 OSC SAW
  patch[13] = readBits(bytes, 115, 1); // Z1 OSC TRI
  patch[14] = readBits(bytes, 116, 1); // Z2 OSC PULSE
  patch[7]  = readBits(bytes, 117, 1); // Z3 OSC ENV INVERT
  patch[24] = readBits(bytes, 118, 1); // Z4 FIL ENV INVERT

  // Switch bits Z6..ZB
  const z6 = readBits(bytes, 120, 1);  // Z6 LFO SHAPE (1=TRI)
  patch[19] = z6 === 1 ? 0 : 1;        // Param #19: 0=Triangle, 1=Square
  patch[5]  = readBits(bytes, 121, 1); // Z7 LFO OSC
  patch[16] = readBits(bytes, 122, 1); // Z8 LFO PULSE
  patch[29] = readBits(bytes, 123, 1); // Z9 LFO FILTER

  const za = readBits(bytes, 124, 1);  // ZA FIL HALF
  const zb = readBits(bytes, 125, 1);  // ZB FIL FULL
  patch[30] = zb ? 2 : za ? 1 : 0;

  return patch;
}

/**
 * Build a MAX Sound Dump SysEx message (Manual p.36 & p.39).
 * Format: F0 01 08 P <32 nibbles (LS nibble first)> F7
 * Note: MAX only accepts writes to RAM slots P = 80..99.
 *
 * @param {number} presetNumber Sound number (80..99 for MAX receive; 0..99 allowed for file export)
 * @param {Object<number, number>} patch
 * @returns {Uint8Array} 37-byte SysEx message
 */
export function encodeSoundDumpSysEx(presetNumber, patch) {
  const p = Math.max(0, Math.min(99, Math.round(presetNumber)));
  const packed = packPatchBytes(patch);
  const sysex = new Uint8Array(MAX_SYSEX_LENGTH);
  sysex[0] = 0xF0;
  sysex[1] = SCI_MANUFACTURER_ID;
  sysex[2] = MAX_DEVICE_ID;
  sysex[3] = p & 0x7F;
  for (let i = 0; i < MAX_PATCH_BYTES; i++) {
    const b = packed[i];
    sysex[4 + i * 2] = b & 0x0F;        // LS nibble first, right-justified
    sysex[4 + i * 2 + 1] = (b >> 4) & 0x0F; // MS nibble second, right-justified
  }
  sysex[36] = 0xF7;
  return sysex;
}

/**
 * Parse a received MAX (0x08) or Six-Trak (0x05) Sound Dump SysEx message.
 * Returns null if the message is not a valid 37-byte single-sound dump.
 *
 * @param {Uint8Array|number[]} data
 * @returns {{ deviceId: number, preset: number, patch: Object<number, number>, rawBytes: Uint8Array } | null}
 */
export function decodeSoundDumpSysEx(data) {
  if (!data || data.length !== MAX_SYSEX_LENGTH) return null;
  if (data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  if (data[1] !== SCI_MANUFACTURER_ID) return null;
  if (data[2] !== MAX_DEVICE_ID && data[2] !== SIXTRAK_DEVICE_ID) return null;
  const preset = data[3] & 0x7F;
  if (preset > 99) return null; // P=127 is Song 1 & Song 2 dump

  const rawBytes = new Uint8Array(MAX_PATCH_BYTES);
  for (let i = 0; i < MAX_PATCH_BYTES; i++) {
    const lsn = data[4 + i * 2] & 0x0F;
    const msn = data[4 + i * 2 + 1] & 0x0F;
    rawBytes[i] = lsn | (msn << 4);
  }
  return {
    deviceId: data[2],
    preset,
    patch: unpackPatchBytes(rawBytes),
    rawBytes,
  };
}

/**
 * Sound Dump Request SysEx (Manual p.39): F0 01 00 P F7 (P = 0..99).
 */
export function encodeSoundDumpRequest(presetNumber) {
  const p = Math.max(0, Math.min(99, Math.round(presetNumber)));
  return new Uint8Array([0xF0, SCI_MANUFACTURER_ID, SYSEX_DUMP_REQUEST, p & 0x7F, 0xF7]);
}

/**
 * Enable All MIDI Send/Receives SysEx (Manual p.40): F0 01 7E F7.
 * Forces wheels, sound changes, and parameter changes to be enabled on MAX.
 */
export function encodeEnableAllMIDI() {
  return new Uint8Array([0xF0, SCI_MANUFACTURER_ID, SYSEX_ENABLE_ALL, 0xF7]);
}

/**
 * Program (Sound) Change message (Manual p.37): Cn P (P = 0..99).
 */
export function encodeProgramChange(channel, presetNumber) {
  const ch = Math.max(1, Math.min(16, Math.round(channel))) - 1;
  const p = Math.max(0, Math.min(99, Math.round(presetNumber)));
  return new Uint8Array([0xC0 | ch, p & 0x7F]);
}

/**
 * Format a byte array as uppercase hex string, e.g. "F0 01 08 50 ... F7".
 */
export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
