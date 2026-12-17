/**
 * Oberheim Matrix-1000 — Complete 134-Byte Patch Codec, Parameter Map & SysEx Protocol
 * Reference: Oberheim Matrix-1000 Owner's Manual (2nd Edition, July 1988, pp. 42–53)
 */

export const OBERHEIM_ID = 0x10;
export const MATRIX_DEVICE_ID = 0x06;

export const OPCODE_SINGLE_PATCH = 0x01;   // F0 10 06 01 <num> <268 nibbles> <cksum> F7
export const OPCODE_REQUEST_DATA = 0x04;   // F0 10 06 04 <type> <num> F7
export const OPCODE_PARAM_EDIT = 0x06;     // F0 10 06 06 <parm> <val> F7
export const OPCODE_SET_BANK = 0x0A;       // F0 10 06 0A <bank 0..9> F7
export const OPCODE_MOD_EDIT = 0x0B;       // F0 10 06 0B <path> <src> <val> <dst> F7
export const OPCODE_UNLOCK_BANK = 0x0C;    // F0 10 06 0C F7
export const OPCODE_EDIT_BUFFER = 0x0D;    // F0 10 06 0D 00 <268 nibbles> <cksum> F7
export const OPCODE_STORE_EDIT = 0x0E;     // F0 10 06 0E <num> <bank> <id> F7

export const PATCH_DATA_BYTES = 134;
export const PATCH_NIBBLES = 268;
export const PATCH_SYSEX_LENGTH = 275; // 5 header + 268 nibbles + 1 checksum + 1 F7

export const LFO_WAVES = [
  'Triangle',
  'Up Saw',
  'Down Saw',
  'Square',
  'Random',
  'Noise',
  'Sampled',
];

export const KEYBOARD_MODES = ['Reassign', 'Rotate', 'Unison', 'Rob'];
export const SYNC_MODES = ['Off', 'Soft', 'Hard', 'Hard+Sub'];
export const LAG_MODES = ['Const Spd', 'Const Time', 'Exp 1', 'Exp 2'];
export const LFO_TRIGGERS = ['Off', 'Single', 'Multi', 'External'];
export const RAMP_MODES = ['Single', 'Multi', 'External', 'Ext Gated'];

// Table 2 — Modulation Source Codes (Manual p. 52)
export const MOD_SOURCES = [
  'Unused',            // 0
  'Envelope 1',        // 1
  'Envelope 2',        // 2
  'Envelope 3',        // 3
  'LFO 1',             // 4
  'LFO 2',             // 5
  'Vibrato',           // 6
  'Ramp 1',            // 7
  'Ramp 2',            // 8
  'Keyboard',          // 9
  'Portamento',        // 10
  'Tracking Gen',      // 11
  'Keyboard Gate',     // 12
  'Velocity',          // 13
  'Release Vel',       // 14
  'Pressure',          // 15
  'Pedal 1',           // 16
  'Pedal 2',           // 17
  'Lever 1 (Bend)',    // 18
  'Lever 2 (Mod)',     // 19
  'Lever 3 (Breath)',  // 20
];

// Table 3 — Modulation Destination Codes (Manual p. 53)
export const MOD_DESTINATIONS = [
  'Unused',            // 0
  'DCO 1 Frequency',   // 1
  'DCO 1 Pulse Width', // 2
  'DCO 1 Waveshape',   // 3
  'DCO 2 Frequency',   // 4
  'DCO 2 Pulse Width', // 5
  'DCO 2 Waveshape',   // 6
  'Mix Level',         // 7
  'VCF FM Amount',     // 8
  'VCF Frequency',     // 9
  'VCF Resonance',     // 10
  'VCA 1 Level',       // 11
  'VCA 2 Level',       // 12
  'Env 1 Delay',       // 13
  'Env 1 Attack',      // 14
  'Env 1 Decay',       // 15
  'Env 1 Release',     // 16
  'Env 1 Amplitude',   // 17
  'Env 2 Delay',       // 18
  'Env 2 Attack',      // 19
  'Env 2 Decay',       // 20
  'Env 2 Release',     // 21
  'Env 2 Amplitude',   // 22
  'Env 3 Delay',       // 23
  'Env 3 Attack',      // 24
  'Env 3 Decay',       // 25
  'Env 3 Release',     // 26
  'Env 3 Amplitude',   // 27
  'LFO 1 Speed',       // 28
  'LFO 1 Amplitude',   // 29
  'LFO 2 Speed',       // 30
  'LFO 2 Amplitude',   // 31
  'Portamento Time',   // 32
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function fmtSemitone(v) {
  const oct = Math.floor(v / 12);
  const note = NOTE_NAMES[v % 12];
  return `${String(v).padStart(2, '0')} (${note}${oct})`;
}
function fmtSigned(v) {
  return v > 0 ? `+${v}` : String(v);
}
function fmtWave(v) {
  if (v === 0) return '00 (Saw)';
  if (v === 31 || v === 32) return `${v} (Tri)`;
  if (v === 63) return '63 (Wave)';
  return String(v).padStart(2, '0');
}
function fmtMix(v) {
  if (v === 63) return '63 (DCO1)';
  if (v === 31 || v === 32) return `${v} (50/50)`;
  if (v === 0) return '00 (DCO2)';
  return String(v).padStart(2, '0');
}

/**
 * Every scalar/bitfield parameter in the Matrix-1000 134-byte patch (Bytes 8..103).
 *
 * Fields:
 *  - byte: Index in the 134-byte patch (8..103)
 *  - param: Matrix-1000 Remote Parameter Edit # (0..98) for Opcode 06H
 *  - key: Stable identifier
 *  - name: Full descriptive name
 *  - shortName: Compact UI label
 *  - bits: Bit width (1..7)
 *  - signed: Whether 6-bit (-31..+31) or 7-bit (-63..+63) signed
 *  - min, max: Allowed integer range
 *  - tier: 'core' (visible on main high-fun panel) | 'deep' (inside Deep Dive drawer)
 *  - section / group: Layout destination
 *  - control: 'slider' | 'toggle' | 'segmented' | 'select' | 'bitmask'
 *  - options: Labels for segmented/select/bitmask controls
 */
export const PARAMETERS = [
  // ==================== OSCILLATORS (CORE) ====================
  { byte: 9,  param: 0,  key: 'dco1Freq',  name: 'DCO 1 Frequency', shortName: 'Pitch', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco1', control: 'slider', formatValue: fmtSemitone, hint: 'DCO 1 pitch in semitones (0–63; 24 = standard)' },
  { byte: 10, param: 5,  key: 'dco1Wave',  name: 'DCO 1 Waveshape', shortName: 'Saw / Tri', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco1', control: 'slider', formatValue: fmtWave, hint: '0=Sawtooth, 31=Triangle, 63=Inverse Saw' },
  { byte: 11, param: 3,  key: 'dco1Pw',    name: 'DCO 1 Pulse Width', shortName: 'Pulse Width', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco1', control: 'slider', hint: 'DCO 1 pulse duty cycle (31 ≈ square)' },
  { byte: 13, param: 6,  key: 'dco1En',    name: 'DCO 1 Wave Enable', shortName: 'Waves', bits: 2, signed: false, min: 0, max: 3, tier: 'core', section: 'osc', group: 'dco1', control: 'bitmask', options: ['Pulse', 'Wave'], hint: 'Enable DCO 1 Pulse and/or Waveshape output' },

  { byte: 14, param: 10, key: 'dco2Freq',  name: 'DCO 2 Frequency', shortName: 'Pitch', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco2', control: 'slider', formatValue: fmtSemitone, hint: 'DCO 2 pitch in semitones (0–63)' },
  { byte: 19, param: 12, key: 'dco2Detune',name: 'DCO 2 Detune', shortName: 'Detune', bits: 6, signed: true, min: -31, max: 31, tier: 'core', section: 'osc', group: 'dco2', control: 'slider', formatValue: fmtSigned, hint: 'Fine detune DCO 2 (-31 to +31)' },
  { byte: 15, param: 15, key: 'dco2Wave',  name: 'DCO 2 Waveshape', shortName: 'Saw / Tri', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco2', control: 'slider', formatValue: fmtWave, hint: '0=Sawtooth, 31=Triangle' },
  { byte: 16, param: 13, key: 'dco2Pw',    name: 'DCO 2 Pulse Width', shortName: 'Pulse Width', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'dco2', control: 'slider', hint: 'DCO 2 pulse duty cycle' },
  { byte: 18, param: 16, key: 'dco2En',    name: 'DCO 2 Wave Enable', shortName: 'Waves', bits: 3, signed: false, min: 0, max: 7, tier: 'core', section: 'osc', group: 'dco2', control: 'bitmask', options: ['Pulse', 'Wave', 'Noise'], hint: 'Enable DCO 2 Pulse, Waveshape, and/or Noise' },

  { byte: 20, param: 20, key: 'mix',       name: 'DCO 1 / DCO 2 Mix', shortName: 'Osc Mix', bits: 6, signed: false, min: 0, max: 63, invertSlider: true, tier: 'core', section: 'osc', group: 'mix', control: 'slider', formatValue: fmtMix, hint: 'Full left = DCO 1 only (hw 63), center = 50/50 (32), full right = DCO 2 only (hw 0)' },
  { byte: 25, param: 2,  key: 'dcoSync',   name: 'DCO Sync Mode', shortName: 'Sync', bits: 2, signed: false, min: 0, max: 3, tier: 'core', section: 'osc', group: 'mix', control: 'segmented', options: SYNC_MODES, hint: 'Hard/soft sync DCO 2 to DCO 1' },
  { byte: 32, param: 44, key: 'portaRate', name: 'Portamento Rate', shortName: 'Glide', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'osc', group: 'mix', control: 'slider', hint: 'Portamento / glide time' },
  { byte: 8,  param: 48, key: 'kbdMode',   name: 'Keyboard Mode', shortName: 'Voice Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'core', section: 'osc', group: 'mix', control: 'segmented', options: KEYBOARD_MODES, hint: 'Voice allocation mode (Unison stacks all 6 voices)' },

  // ==================== LFO & QUICK MOD (CORE) ====================
  { byte: 35, param: 80, key: 'lfo1Speed', name: 'LFO 1 Speed', shortName: 'LFO 1 Rate', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'lfo', group: 'lfo1', control: 'slider', hint: 'LFO 1 oscillation speed' },
  { byte: 38, param: 82, key: 'lfo1Wave',  name: 'LFO 1 Waveshape', shortName: 'LFO 1 Wave', bits: 3, signed: false, min: 0, max: 6, tier: 'core', section: 'lfo', group: 'lfo1', control: 'select', options: LFO_WAVES, hint: 'LFO 1 waveform' },
  { byte: 86, param: 1,  key: 'dco1Lfo1',  name: 'DCO 1 Pitch ← LFO 1', shortName: '→ DCO 1 Pitch', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'lfo', group: 'lfo1', control: 'slider', formatValue: fmtSigned, hint: 'LFO 1 pitch modulation depth to DCO 1' },
  { byte: 88, param: 11, key: 'dco2Lfo1',  name: 'DCO 2 Pitch ← LFO 1', shortName: '→ DCO 2 Pitch', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'lfo', group: 'lfo1', control: 'slider', formatValue: fmtSigned, hint: 'LFO 1 pitch modulation depth to DCO 2' },

  { byte: 42, param: 90, key: 'lfo2Speed', name: 'LFO 2 Speed', shortName: 'LFO 2 Rate', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'lfo', group: 'lfo2', control: 'slider', hint: 'LFO 2 oscillation speed' },
  { byte: 45, param: 92, key: 'lfo2Wave',  name: 'LFO 2 Waveshape', shortName: 'LFO 2 Wave', bits: 3, signed: false, min: 0, max: 6, tier: 'core', section: 'lfo', group: 'lfo2', control: 'select', options: LFO_WAVES, hint: 'LFO 2 waveform' },
  { byte: 87, param: 4,  key: 'dco1PwLfo2',name: 'DCO 1 PW ← LFO 2', shortName: '→ DCO 1 PW', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'lfo', group: 'lfo2', control: 'slider', formatValue: fmtSigned, hint: 'LFO 2 pulse-width modulation to DCO 1' },
  { byte: 89, param: 14, key: 'dco2PwLfo2',name: 'DCO 2 PW ← LFO 2', shortName: '→ DCO 2 PW', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'lfo', group: 'lfo2', control: 'slider', formatValue: fmtSigned, hint: 'LFO 2 pulse-width modulation to DCO 2' },

  // ==================== FILTER & ENV 1 (CORE) ====================
  { byte: 26, param: 21, key: 'vcfFreq',   name: 'VCF Cutoff Frequency', shortName: 'Cutoff', bits: 7, signed: false, min: 0, max: 127, tier: 'core', section: 'filter', group: 'core', control: 'slider', hint: '24 dB/oct 4-pole low-pass filter cutoff (0–127)' },
  { byte: 27, param: 24, key: 'vcfRes',    name: 'VCF Resonance', shortName: 'Resonance', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'core', control: 'slider', hint: 'Filter resonance / emphasis (0–63)' },
  { byte: 30, param: 30, key: 'vcfFm',     name: 'VCF FM Amount', shortName: 'Filter FM', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'core', control: 'slider', hint: 'Audio-rate DCO 1 → Filter FM (metallic/bell/woody grit)' },
  { byte: 90, param: 22, key: 'vcfEnv1',   name: 'VCF Cutoff ← Env 1', shortName: 'Env 1 Amt', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'filter', group: 'core', control: 'slider', formatValue: fmtSigned, hint: 'Filter envelope depth (-63 inverted to +63 positive)' },
  { byte: 29, param: 26, key: 'vcfKbd',    name: 'VCF Keyboard / Glide', shortName: 'Tracking', bits: 2, signed: false, min: 0, max: 3, tier: 'core', section: 'filter', group: 'core', control: 'bitmask', options: ['Glide', 'Key Track'], hint: 'Apply Portamento and/or Keyboard tracking to VCF cutoff' },

  { byte: 51, param: 51, key: 'env1A',     name: 'Env 1 Attack', shortName: 'Attack', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'env1', control: 'slider' },
  { byte: 52, param: 52, key: 'env1D',     name: 'Env 1 Decay', shortName: 'Decay', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'env1', control: 'slider' },
  { byte: 53, param: 53, key: 'env1S',     name: 'Env 1 Sustain', shortName: 'Sustain', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'env1', control: 'slider' },
  { byte: 54, param: 54, key: 'env1R',     name: 'Env 1 Release', shortName: 'Release', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'filter', group: 'env1', control: 'slider' },

  // ==================== AMPLIFIER & ENV 2 (CORE) ====================
  { byte: 60, param: 61, key: 'env2A',     name: 'Env 2 Attack', shortName: 'Attack', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'amp', group: 'env2', control: 'slider' },
  { byte: 61, param: 62, key: 'env2D',     name: 'Env 2 Decay', shortName: 'Decay', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'amp', group: 'env2', control: 'slider' },
  { byte: 62, param: 63, key: 'env2S',     name: 'Env 2 Sustain', shortName: 'Sustain', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'amp', group: 'env2', control: 'slider' },
  { byte: 63, param: 64, key: 'env2R',     name: 'Env 2 Release', shortName: 'Release', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'amp', group: 'env2', control: 'slider' },

  { byte: 31, param: 27, key: 'vca1Amt',   name: 'VCA 1 Level', shortName: 'Voice Level', bits: 6, signed: false, min: 0, max: 63, tier: 'core', section: 'amp', group: 'output', control: 'slider', hint: 'Initial VCA 1 gain (63 = full)' },
  { byte: 93, param: 29, key: 'vca2Env2',  name: 'VCA 2 ← Env 2', shortName: 'Env 2 → VCA', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'amp', group: 'output', control: 'slider', formatValue: fmtSigned, hint: 'Depth of Amp Envelope (Env 2) to VCA 2 (+63 normal)' },
  { byte: 92, param: 28, key: 'vca1Vel',   name: 'VCA 1 ← Velocity', shortName: 'Velocity → Amp', bits: 7, signed: true, min: -63, max: 63, tier: 'core', section: 'amp', group: 'output', control: 'slider', formatValue: fmtSigned, hint: 'Key velocity dynamics on output volume' },

  // ==================== DEEP DIVE: ENV 3 & ENV EXTRAS ====================
  { byte: 68, param: 70, key: 'env3Delay', name: 'Env 3 Delay', shortName: 'Env 3 Delay', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 69, param: 71, key: 'env3A',     name: 'Env 3 Attack', shortName: 'Env 3 Attack', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 70, param: 72, key: 'env3D',     name: 'Env 3 Decay', shortName: 'Env 3 Decay', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 71, param: 73, key: 'env3S',     name: 'Env 3 Sustain', shortName: 'Env 3 Sustain', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 72, param: 74, key: 'env3R',     name: 'Env 3 Release', shortName: 'Env 3 Release', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 73, param: 75, key: 'env3Amp',   name: 'Env 3 Amplitude', shortName: 'Env 3 Amp', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider' },
  { byte: 96, param: 76, key: 'env3Vel',   name: 'Env 3 Amp ← Velocity', shortName: 'Env 3 Vel', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-env', group: 'env3', control: 'slider', formatValue: fmtSigned },
  { byte: 67, param: 77, key: 'env3Trig',  name: 'Env 3 Trigger', shortName: 'Env 3 Trigger', bits: 3, signed: false, min: 0, max: 7, tier: 'deep', section: 'deep-env', group: 'env3', control: 'bitmask', options: ['Reset', 'Multi', 'Ext'] },
  { byte: 74, param: 79, key: 'env3LfoTrg',name: 'Env 3 LFO Trigger', shortName: 'Env 3 LFO Trg', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env3', control: 'bitmask', options: ['Gated', 'LFO Trg'] },
  { byte: 75, param: 78, key: 'env3Mode',  name: 'Env 3 Mode', shortName: 'Env 3 Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env3', control: 'bitmask', options: ['DADR', 'Free Run'] },

  { byte: 50, param: 50, key: 'env1Delay', name: 'Env 1 Delay', shortName: 'Env 1 Delay', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider' },
  { byte: 55, param: 55, key: 'env1Amp',   name: 'Env 1 Amplitude', shortName: 'Env 1 Amp', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider' },
  { byte: 94, param: 56, key: 'env1Vel',   name: 'Env 1 Amp ← Velocity', shortName: 'Env 1 Vel', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider', formatValue: fmtSigned },
  { byte: 49, param: 57, key: 'env1Trig',  name: 'Env 1 Trigger', shortName: 'Env 1 Trigger', bits: 3, signed: false, min: 0, max: 7, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['Reset', 'Multi', 'Ext'] },
  { byte: 56, param: 59, key: 'env1LfoTrg',name: 'Env 1 LFO Trigger', shortName: 'Env 1 LFO Trg', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['Gated', 'LFO Trg'] },
  { byte: 57, param: 58, key: 'env1Mode',  name: 'Env 1 Mode', shortName: 'Env 1 Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['DADR', 'Free Run'] },

  { byte: 59, param: 60, key: 'env2Delay', name: 'Env 2 Delay', shortName: 'Env 2 Delay', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider' },
  { byte: 64, param: 65, key: 'env2Amp',   name: 'Env 2 Amplitude', shortName: 'Env 2 Amp', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider' },
  { byte: 95, param: 66, key: 'env2Vel',   name: 'Env 2 Amp ← Velocity', shortName: 'Env 2 Vel', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-env', group: 'env12', control: 'slider', formatValue: fmtSigned },
  { byte: 58, param: 67, key: 'env2Trig',  name: 'Env 2 Trigger', shortName: 'Env 2 Trigger', bits: 3, signed: false, min: 0, max: 7, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['Reset', 'Multi', 'Ext'] },
  { byte: 65, param: 69, key: 'env2LfoTrg',name: 'Env 2 LFO Trigger', shortName: 'Env 2 LFO Trg', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['Gated', 'LFO Trg'] },
  { byte: 66, param: 68, key: 'env2Mode',  name: 'Env 2 Mode', shortName: 'Env 2 Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-env', group: 'env12', control: 'bitmask', options: ['DADR', 'Free Run'] },

  // ==================== DEEP DIVE: LFO EXTRAS & RAMPS ====================
  { byte: 41, param: 84, key: 'lfo1Amp',   name: 'LFO 1 Amplitude', shortName: 'LFO 1 Amp', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'slider' },
  { byte: 36, param: 86, key: 'lfo1Trig',  name: 'LFO 1 Trigger', shortName: 'LFO 1 Trigger', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'segmented', options: LFO_TRIGGERS },
  { byte: 37, param: 87, key: 'lfo1Lag',   name: 'LFO 1 Lag Enable', shortName: 'LFO 1 Lag', bits: 1, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'toggle' },
  { byte: 39, param: 83, key: 'lfo1Retrig',name: 'LFO 1 Retrigger Point', shortName: 'LFO 1 Retrig', bits: 5, signed: false, min: 0, max: 31, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'slider' },
  { byte: 40, param: 88, key: 'lfo1Sample',name: 'LFO 1 Sampled Source', shortName: 'LFO 1 Sample', bits: 5, signed: false, min: 0, max: 20, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'select', options: MOD_SOURCES },
  { byte: 97, param: 85, key: 'lfo1Ramp1', name: 'LFO 1 Amp ← Ramp 1', shortName: 'LFO 1 ← Ramp 1', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'slider', formatValue: fmtSigned },
  { byte: 102,param: 81, key: 'lfo1Press', name: 'LFO 1 Speed ← Pressure', shortName: 'LFO 1 ← Press', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo1', control: 'slider', formatValue: fmtSigned },

  { byte: 48, param: 94, key: 'lfo2Amp',   name: 'LFO 2 Amplitude', shortName: 'LFO 2 Amp', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'slider' },
  { byte: 43, param: 96, key: 'lfo2Trig',  name: 'LFO 2 Trigger', shortName: 'LFO 2 Trigger', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'segmented', options: LFO_TRIGGERS },
  { byte: 44, param: 97, key: 'lfo2Lag',   name: 'LFO 2 Lag Enable', shortName: 'LFO 2 Lag', bits: 1, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'toggle' },
  { byte: 46, param: 93, key: 'lfo2Retrig',name: 'LFO 2 Retrigger Point', shortName: 'LFO 2 Retrig', bits: 5, signed: false, min: 0, max: 31, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'slider' },
  { byte: 47, param: 98, key: 'lfo2Sample',name: 'LFO 2 Sampled Source', shortName: 'LFO 2 Sample', bits: 5, signed: false, min: 0, max: 20, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'select', options: MOD_SOURCES },
  { byte: 98, param: 95, key: 'lfo2Ramp2', name: 'LFO 2 Amp ← Ramp 2', shortName: 'LFO 2 ← Ramp 2', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'slider', formatValue: fmtSigned },
  { byte: 103,param: 91, key: 'lfo2Kbd',   name: 'LFO 2 Speed ← Keyboard', shortName: 'LFO 2 ← Kbd', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-lfo', group: 'lfo2', control: 'slider', formatValue: fmtSigned },

  { byte: 82, param: 40, key: 'ramp1Rate', name: 'Ramp 1 Rate', shortName: 'Ramp 1 Rate', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-lfo', group: 'ramps', control: 'slider' },
  { byte: 83, param: 41, key: 'ramp1Mode', name: 'Ramp 1 Mode', shortName: 'Ramp 1 Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-lfo', group: 'ramps', control: 'segmented', options: RAMP_MODES },
  { byte: 84, param: 42, key: 'ramp2Rate', name: 'Ramp 2 Rate', shortName: 'Ramp 2 Rate', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-lfo', group: 'ramps', control: 'slider' },
  { byte: 85, param: 43, key: 'ramp2Mode', name: 'Ramp 2 Mode', shortName: 'Ramp 2 Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-lfo', group: 'ramps', control: 'segmented', options: RAMP_MODES },

  // ==================== DEEP DIVE: TRACKING GEN & HARDWARE EXTRAS ====================
  { byte: 76, param: 33, key: 'trackSrc',  name: 'Tracking Input Source', shortName: 'Track Source', bits: 5, signed: false, min: 1, max: 20, tier: 'deep', section: 'deep-extra', group: 'track', control: 'select', options: MOD_SOURCES, minOptionIndex: 1 },
  { byte: 77, param: 34, key: 'trackPt1',  name: 'Tracking Point 1', shortName: 'Point 1', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-extra', group: 'track', control: 'slider' },
  { byte: 78, param: 35, key: 'trackPt2',  name: 'Tracking Point 2', shortName: 'Point 2', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-extra', group: 'track', control: 'slider' },
  { byte: 79, param: 36, key: 'trackPt3',  name: 'Tracking Point 3', shortName: 'Point 3', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-extra', group: 'track', control: 'slider' },
  { byte: 80, param: 37, key: 'trackPt4',  name: 'Tracking Point 4', shortName: 'Point 4', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-extra', group: 'track', control: 'slider' },
  { byte: 81, param: 38, key: 'trackPt5',  name: 'Tracking Point 5', shortName: 'Point 5', bits: 6, signed: false, min: 0, max: 63, tier: 'deep', section: 'deep-extra', group: 'track', control: 'slider' },

  { byte: 12, param: 7,  key: 'dco1Fix',   name: 'DCO 1 Bend / Vibrato', shortName: 'DCO 1 Mod', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'bitmask', options: ['Bend', 'Vibrato'] },
  { byte: 21, param: 8,  key: 'dco1Porta', name: 'DCO 1 Portamento', shortName: 'DCO 1 Glide', bits: 2, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'toggle' },
  { byte: 22, param: 9,  key: 'dco1Click', name: 'DCO 1 Key Click', shortName: 'DCO 1 Click', bits: 1, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'toggle' },
  { byte: 17, param: 17, key: 'dco2Fix',   name: 'DCO 2 Bend / Vibrato', shortName: 'DCO 2 Mod', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'bitmask', options: ['Bend', 'Vibrato'] },
  { byte: 23, param: 18, key: 'dco2Kbd',   name: 'DCO 2 Glide / Kbd Track', shortName: 'DCO 2 Track', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'bitmask', options: ['Glide', 'Kbd Track'] },
  { byte: 24, param: 19, key: 'dco2Click', name: 'DCO 2 Key Click', shortName: 'DCO 2 Click', bits: 1, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'toggle' },
  { byte: 28, param: 25, key: 'vcfFix',    name: 'VCF Bend / Vibrato', shortName: 'VCF Mod', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'bitmask', options: ['Bend', 'Vibrato'] },
  { byte: 33, param: 46, key: 'lagMode',   name: 'Portamento Lag Mode', shortName: 'Glide Mode', bits: 2, signed: false, min: 0, max: 3, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'segmented', options: LAG_MODES },
  { byte: 34, param: 47, key: 'legato',    name: 'Legato Portamento', shortName: 'Legato Glide', bits: 1, signed: false, min: 0, max: 1, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'toggle' },
  { byte: 99, param: 45, key: 'portaVel',  name: 'Portamento ← Velocity', shortName: 'Glide ← Vel', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'slider', formatValue: fmtSigned },
  { byte: 91, param: 23, key: 'vcfPress',  name: 'VCF Cutoff ← Pressure', shortName: 'VCF ← Press', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'slider', formatValue: fmtSigned },
  { byte: 100,param: 31, key: 'vcfFmEnv3', name: 'VCF FM ← Env 3', shortName: 'VCF FM ← Env 3', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'slider', formatValue: fmtSigned },
  { byte: 101,param: 32, key: 'vcfFmPress',name: 'VCF FM ← Pressure', shortName: 'VCF FM ← Press', bits: 7, signed: true, min: -63, max: 63, tier: 'deep', section: 'deep-extra', group: 'routing', control: 'slider', formatValue: fmtSigned },
];

export const PARAM_BY_BYTE = new Map(PARAMETERS.map((p) => [p.byte, p]));
export const PARAM_BY_ID = new Map(PARAMETERS.map((p) => [p.param, p]));
export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));

export function clampParam(paramDef, value) {
  const n = Math.round(Number(value));
  if (Number.isNaN(n)) return paramDef.min;
  return Math.max(paramDef.min, Math.min(paramDef.max, n));
}

/**
 * Format/sanitize an 8-character uppercase Matrix-1000 hardware patch name.
 */
export function normalizeHardwareName(str) {
  const upper = String(str || '').toUpperCase();
  let out = '';
  for (let i = 0; i < 8; i++) {
    const code = i < upper.length ? upper.charCodeAt(i) : 0x20;
    // Matrix-1000 6-bit ASCII supports 0x20 (' ') through 0x5F ('_')
    out += code >= 0x20 && code <= 0x5F ? String.fromCharCode(code) : ' ';
  }
  return out;
}

/**
 * Decode 8 bytes of Matrix-1000 6-bit ASCII name (also tolerates 7-bit ASCII and 0x00 blank bytes).
 */
export function decodeHardwareName(bytes) {
  let out = '';
  for (let i = 0; i < 8; i++) {
    const c = (bytes[i] ?? 0x20) & 0x3F;
    if (c === 0x00) {
      out += ' ';
      continue;
    }
    const ascii = c < 0x20 ? (c | 0x40) : c;
    out += ascii >= 0x20 && ascii <= 0x5F ? String.fromCharCode(ascii) : ' ';
  }
  return out.trimEnd();
}

/**
 * Create a clean musical patch object:
 *  { name: 'INIT SAW', params: { [byte]: val }, mods: Array(10) of { src, amt, dst } }
 */
export function createInitPatch(template = 'saw') {
  const params = {};
  for (const p of PARAMETERS) {
    params[p.byte] = p.min > 0 ? p.min : 0;
  }

  // Sensible musical defaults (MAX-inspired immediacy, zero silent-patch traps)
  params[8]  = 1;   // Keyboard Mode = Rotate
  params[9]  = 24;  // DCO 1 Freq = 24
  params[10] = 0;   // DCO 1 Wave = Sawtooth
  params[11] = 31;  // DCO 1 PW = 50%
  params[12] = 3;   // DCO 1 Bend + Vibrato enabled
  params[13] = 2;   // DCO 1 Wave enabled (bit 1)
  params[14] = 24;  // DCO 2 Freq = 24
  params[15] = 0;   // DCO 2 Wave = Sawtooth
  params[16] = 31;  // DCO 2 PW = 50%
  params[17] = 3;   // DCO 2 Bend + Vibrato enabled
  params[18] = 2;   // DCO 2 Wave enabled
  params[19] = 0;   // DCO 2 Detune = 0
  params[20] = 63;  // Mix = 63 (DCO 1 only on Matrix-1000 hardware; full left on slider)
  params[21] = 1;   // DCO 1 Portamento enabled
  params[23] = 3;   // DCO 2 Portamento + Kbd Track enabled
  params[26] = 110; // VCF Cutoff wide open
  params[27] = 0;   // VCF Resonance
  params[28] = 1;   // VCF Bend enabled
  params[29] = 2;   // VCF Keyboard Tracking enabled
  params[30] = 0;   // VCF FM
  params[31] = 63;  // VCA 1 Level = full
  params[35] = 28;  // LFO 1 Speed
  params[38] = 0;   // LFO 1 Triangle
  params[41] = 63;  // LFO 1 Amp = full (so routing sliders work immediately!)
  params[42] = 16;  // LFO 2 Speed
  params[45] = 0;   // LFO 2 Triangle
  params[48] = 63;  // LFO 2 Amp = full (so PWM sliders work immediately!)
  params[51] = 0;   // Env 1 Attack
  params[52] = 24;  // Env 1 Decay
  params[53] = 32;  // Env 1 Sustain
  params[54] = 18;  // Env 1 Release
  params[55] = 63;  // Env 1 Amp = full
  params[60] = 0;   // Env 2 Attack
  params[61] = 20;  // Env 2 Decay
  params[62] = 63;  // Env 2 Sustain = full
  params[63] = 12;  // Env 2 Release
  params[64] = 63;  // Env 2 Amp = full
  params[73] = 63;  // Env 3 Amp = full
  params[76] = 9;   // Tracking source = Keyboard
  params[77] = 0;   params[78] = 16; params[79] = 32; params[80] = 48; params[81] = 63;
  params[90] = 0;   // VCF Env 1 Amt
  params[92] = 0;   // VCA 1 Velocity Amt
  params[93] = 63;  // VCA 2 <- Env 2 = full (+63)

  const mods = Array.from({ length: 10 }, () => ({ src: 0, amt: 0, dst: 0 }));
  let name = 'INIT SAW';

  if (template === 'brass') {
    name = '2OSC BRS';
    params[19] = 5;   // Detune +5
    params[20] = 32;  // Even DCO 1 + DCO 2 mix
    params[26] = 44;  // Warm cutoff
    params[27] = 14;  // Mild resonance
    params[90] = 42;  // Punchy Env 1 filter sweep
    params[51] = 6;   // Brass attack
    params[52] = 30;  // Decay
    params[53] = 26;  // Sustain
    params[54] = 18;  // Release
    params[60] = 4;   // Amp attack
    params[62] = 56;  // Amp sustain
    params[63] = 18;  // Amp release
    params[92] = 22;  // Touch of velocity
  } else if (template === 'pad') {
    name = 'PWM PAD ';
    params[13] = 1;   // DCO 1 Pulse
    params[18] = 1;   // DCO 2 Pulse
    params[19] = -4;  // Subtle detune
    params[20] = 32;  // Even mix
    params[42] = 14;  // Slow LFO 2
    params[87] = 26;  // DCO 1 PWM
    params[89] = -24; // Opposite DCO 2 PWM
    params[26] = 56;  // Lush warm cutoff
    params[27] = 10;
    params[90] = 28;
    params[51] = 28;  // Slow filter swell
    params[52] = 38;
    params[53] = 42;
    params[54] = 36;
    params[60] = 26;  // Slow amp swell
    params[62] = 58;
    params[63] = 38;
  }

  return { name: name.trim(), params, mods };
}

export function clonePatch(patch) {
  const params = {};
  for (const p of PARAMETERS) {
    params[p.byte] = clampParam(p, patch?.params?.[p.byte] ?? 0);
  }
  const mods = Array.from({ length: 10 }, (_, i) => {
    const m = patch?.mods?.[i];
    return {
      src: Math.max(0, Math.min(20, Math.round(Number(m?.src ?? 0)) || 0)),
      amt: Math.max(-63, Math.min(63, Math.round(Number(m?.amt ?? 0)) || 0)),
      dst: Math.max(0, Math.min(32, Math.round(Number(m?.dst ?? 0)) || 0)),
    };
  });
  return {
    name: typeof patch?.name === 'string' ? patch.name.slice(0, 40) : '',
    params,
    mods,
  };
}

/**
 * Pack a patch object into 134 raw Matrix-1000 bytes (Manual pp. 46–51).
 */
export function packPatchBytes(patch) {
  const bytes = new Uint8Array(PATCH_DATA_BYTES);

  // Bytes 0..7: 6-bit ASCII name
  const padded = normalizeHardwareName(patch.name);
  for (let i = 0; i < 8; i++) {
    bytes[i] = padded.charCodeAt(i) & 0x3F;
  }

  // Bytes 8..103: scalar & bitmask parameters
  for (const p of PARAMETERS) {
    const val = clampParam(p, patch.params?.[p.byte] ?? 0);
    if (p.signed) {
      // 8-bit two's complement (consistent with 6809 sign extension of bit 6->7)
      bytes[p.byte] = val & 0xFF;
    } else {
      bytes[p.byte] = val & 0x7F;
    }
  }

  // Bytes 104..133: 10 Matrix Modulation buses (Source, Amount, Destination)
  for (let i = 0; i < 10; i++) {
    const m = patch.mods?.[i] || { src: 0, amt: 0, dst: 0 };
    const active = m.src > 0 && m.dst > 0;
    const base = 104 + i * 3;
    bytes[base] = active ? (m.src & 0x1F) : 0;
    bytes[base + 1] = active ? (Math.max(-63, Math.min(63, Math.round(m.amt))) & 0xFF) : 0;
    bytes[base + 2] = active ? (m.dst & 0x3F) : 0;
  }

  return bytes;
}

/**
 * Unpack 134 raw Matrix-1000 bytes into a patch object.
 */
export function unpackPatchBytes(bytes) {
  if (!bytes || bytes.length !== PATCH_DATA_BYTES) {
    throw new Error(`Expected ${PATCH_DATA_BYTES} bytes, got ${bytes?.length}`);
  }

  const name = decodeHardwareName(bytes);
  const params = {};

  for (const p of PARAMETERS) {
    const b = bytes[p.byte];
    let val;
    if (p.signed && p.bits === 6) {
      // Tolerates 6-bit, 7-bit, or 8-bit two's complement negative encoding
      val = (b & 0x20) ? (b | ~0x3F) : (b & 0x3F);
    } else if (p.signed && p.bits === 7) {
      // Tolerates 7-bit or 8-bit two's complement negative encoding
      val = (b & 0x40) ? (b | ~0x7F) : (b & 0x7F);
    } else {
      const mask = (1 << p.bits) - 1;
      val = b & mask;
    }
    params[p.byte] = clampParam(p, val);
  }

  const mods = [];
  for (let i = 0; i < 10; i++) {
    const base = 104 + i * 3;
    const src = Math.max(0, Math.min(20, bytes[base] & 0x1F));
    const rawAmt = bytes[base + 1];
    const amt = Math.max(-63, Math.min(63, (rawAmt & 0x40) ? (rawAmt | ~0x7F) : (rawAmt & 0x7F)));
    const dst = Math.max(0, Math.min(32, bytes[base + 2] & 0x3F));
    mods.push({ src, amt, dst });
  }

  return { name, params, mods };
}

export function computeChecksum(rawBytes) {
  let sum = 0;
  for (let i = 0; i < rawBytes.length; i++) {
    sum = (sum + rawBytes[i]) & 0xFF;
  }
  return sum & 0x7F;
}

/**
 * Encode 275-byte Single Patch SysEx (Opcode 01H for RAM slot 0..99, or 0DH for Edit Buffer).
 */
export function encodePatchSysEx(patch, { opcode = OPCODE_SINGLE_PATCH, patchNum = 0 } = {}) {
  const raw = packPatchBytes(patch);
  const out = new Uint8Array(PATCH_SYSEX_LENGTH);
  out[0] = 0xF0;
  out[1] = OBERHEIM_ID;
  out[2] = MATRIX_DEVICE_ID;
  out[3] = opcode & 0x7F;
  out[4] = opcode === OPCODE_EDIT_BUFFER ? 0x00 : (Math.max(0, Math.min(99, Math.round(patchNum))) & 0x7F);

  for (let i = 0; i < PATCH_DATA_BYTES; i++) {
    out[5 + i * 2] = raw[i] & 0x0F;         // LS nibble first
    out[5 + i * 2 + 1] = (raw[i] >> 4) & 0x0F; // MS nibble second
  }
  out[273] = computeChecksum(raw);
  out[274] = 0xF7;
  return out;
}

/**
 * Decode a 275-byte Matrix-1000 Single Patch (01H) or Edit Buffer (0DH) SysEx message.
 */
export function decodePatchSysEx(data) {
  if (!data || data.length !== PATCH_SYSEX_LENGTH) return null;
  if (data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  if (data[1] !== OBERHEIM_ID || data[2] !== MATRIX_DEVICE_ID) return null;
  const opcode = data[3];
  if (opcode !== OPCODE_SINGLE_PATCH && opcode !== OPCODE_EDIT_BUFFER) return null;

  const patchNum = data[4] & 0x7F;
  const raw = new Uint8Array(PATCH_DATA_BYTES);
  for (let i = 0; i < PATCH_DATA_BYTES; i++) {
    raw[i] = (data[5 + i * 2] & 0x0F) | ((data[5 + i * 2 + 1] & 0x0F) << 4);
  }
  const expectedChecksum = computeChecksum(raw);
  const checksumOk = (data[273] & 0x7F) === expectedChecksum;

  return {
    opcode,
    isEditBuffer: opcode === OPCODE_EDIT_BUFFER,
    patchNum,
    checksumOk,
    patch: unpackPatchBytes(raw),
    rawBytes: raw,
  };
}

/**
 * Opcode 06H — Remote Parameter Edit (Manual p. 43).
 * F0 10 06 06 <parm> <val> F7
 * Values are 7-bit two's complement (sign-extended bit 6->7 by M-1000 except param 21 VCF Freq).
 */
export function encodeParamEdit(paramNum, value) {
  const def = PARAM_BY_ID.get(paramNum);
  const clamped = def ? clampParam(def, value) : Math.round(value);
  const dataByte = def?.signed ? (clamped & 0x7F) : (clamped & 0x7F);
  return new Uint8Array([0xF0, OBERHEIM_ID, MATRIX_DEVICE_ID, OPCODE_PARAM_EDIT, paramNum & 0x7F, dataByte, 0xF7]);
}

/**
 * Opcode 0BH — Remote Matrix Modulation Edit (Manual p. 44).
 * F0 10 06 0B <path 0..9> <src 0..20> <val -63..+63> <dst 0..32> F7
 */
export function encodeModEdit(path, src, amt, dst) {
  const active = src > 0 && dst > 0;
  const p = Math.max(0, Math.min(9, Math.round(path))) & 0x7F;
  const s = active ? (Math.max(0, Math.min(20, Math.round(src))) & 0x7F) : 0;
  const a = active ? (Math.max(-63, Math.min(63, Math.round(amt))) & 0x7F) : 0;
  const d = active ? (Math.max(0, Math.min(32, Math.round(dst))) & 0x7F) : 0;
  return new Uint8Array([0xF0, OBERHEIM_ID, MATRIX_DEVICE_ID, OPCODE_MOD_EDIT, p, s, a, d, 0xF7]);
}

/**
 * Opcode 0AH — Set Bank (0..9) and enable Bank Lock (Manual p. 44).
 */
export function encodeSetBank(bank) {
  const b = Math.max(0, Math.min(9, Math.round(bank))) & 0x7F;
  return new Uint8Array([0xF0, OBERHEIM_ID, MATRIX_DEVICE_ID, OPCODE_SET_BANK, b, 0xF7]);
}

/**
 * Opcode 04H — Request Data (Manual p. 43).
 * type=1: single patch (0..99) in current bank; type=4: edit buffer (num=0).
 */
export function encodeRequestPatch(patchNum) {
  const n = Math.max(0, Math.min(99, Math.round(patchNum))) & 0x7F;
  return new Uint8Array([0xF0, OBERHEIM_ID, MATRIX_DEVICE_ID, OPCODE_REQUEST_DATA, 0x01, n, 0xF7]);
}

export function encodeRequestEditBuffer() {
  return new Uint8Array([0xF0, OBERHEIM_ID, MATRIX_DEVICE_ID, OPCODE_REQUEST_DATA, 0x04, 0x00, 0xF7]);
}

/**
 * Program Change (Cn P, P = 0..99 within locked bank).
 */
export function encodeProgramChange(channel, patchNum) {
  const ch = Math.max(1, Math.min(16, Math.round(channel))) - 1;
  const n = Math.max(0, Math.min(99, Math.round(patchNum))) & 0x7F;
  return new Uint8Array([0xC0 | ch, n]);
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
