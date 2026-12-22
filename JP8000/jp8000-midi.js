/**
 * Roland JP-8000 — MIDI SysEx (RQ1/DT1) & CC Protocol, Parameter Table & Codec
 * Reference: Roland JP-8000 Owner's Manual Appendices (pp. 111–129, MIDI Impl v1.00)
 *
 * Implements:
 *  - Roland RQ1 (11H) / DT1 (12H) with Mfr 41H, Dev 10H..1FH (default 10H = Dev 17), Model 00H 06H
 *  - Mandatory 2-packet DT1 splitting (<= 128B/packet: 128B at +00 00, 111B at +01 00, >= 20 ms gap)
 *  - User Patch addressing (U:A11..U:B88 = 128 patches at 02 00 00 00 .. 02 01 7E 00, stride 00 00 02 00)
 *  - Temporary Performance Patch Edit Buffers: Upper (01 00 40 00) & Lower (01 00 42 00)
 *  - Live 13B/14B DT1 parameter editing + Follow Knobs via both DT1 & factory MODE 2 CCs (p. 116)
 *  - 100% coverage of all 239 Patch bytes (16B Name, 58 core voice params, 40 Ribbon + 40 Velocity assigns,
 *    Bend/Velocity switches, and 3 Active Indicator flags).
 */

export const ROLAND_MFR_ID = 0x41;
export const DEFAULT_DEVICE_ID = 0x10; // Device ID 17 (range 17..32 -> 10H..1FH)
export const JP8000_MODEL_ID = [0x00, 0x06];

export const CMD_RQ1 = 0x11;
export const CMD_DT1 = 0x12;

export const PATCH_DATA_LEN = 239; // 01 6FH (1*128 + 111)
export const PATCH_SIZE_BYTES = [0x00, 0x00, 0x01, 0x6f];
export const PACKET1_LEN = 128;    // 00 00 .. 00 7F
export const PACKET2_LEN = 111;    // 01 00 .. 01 6E
export const PACKET1_SYSEX_LEN = 12 + PACKET1_LEN; // 140B (10B hdr + 128B data + cksum + F7)
export const PACKET2_SYSEX_LEN = 12 + PACKET2_LEN; // 123B (10B hdr + 111B data + cksum + F7)
export const PATCH_SYSEX_TOTAL_LEN = PACKET1_SYSEX_LEN + PACKET2_SYSEX_LEN; // 263B

export const TEMP_UPPER_ADDR = [0x01, 0x00, 0x40, 0x00];
export const TEMP_LOWER_ADDR = [0x01, 0x00, 0x42, 0x00];

export const NUM_USER_PATCHES = 128; // U:A11..U:B88 (Bank A 64 + Bank B 64)
export const BANK_LETTERS = ['A', 'B'];

// ==================== ENUM LOOKUP TABLES ====================
export const LFO1_WAVES = ['Tri', 'Saw', 'Sqr', 'S&H'];
export const LFO2_DESTS = ['Pitch', 'Filter', 'Amp'];
export const OSC_MOD_DESTS = ['OSC 1+2', 'OSC 2', 'X-Mod'];
export const OSC1_WAVES = ['Super Saw', 'Tri Mod', 'Noise', 'Feedback', 'Sqr (PWM)', 'Saw', 'Tri'];
export const OSC2_WAVES = ['Sqr (PWM)', 'Tri', 'Saw']; // Manual p. 123: 0=SQR, 1=TRI, 2=SAW
export const FILTER_TYPES = ['HPF', 'BPF', 'LPF'];
export const FILTER_SLOPES = ['-12 dB', '-24 dB'];
export const PAN_MODES = ['Off', 'Auto Pan', 'Manual Pan'];
export const OSC_SHIFTS = ['-2 Oct', '-1 Oct', '0 Oct', '+1 Oct', '+2 Oct'];

// Dynamic OSC 1 Control 1 & 2 labels by OSC 1 Waveform (0..6)
export const OSC1_CTRL_LABELS = [
  ['Detune', 'Mix'],             // 0: Super Saw
  ['Mod Depth', 'Control 2'],    // 1: Triangle Mod
  ['Cutoff', 'Resonance'],       // 2: Noise
  ['Harmonics', 'Feedback'],     // 3: Feedback Osc
  ['Pulse Width', 'PWM Depth'],  // 4: Sqr (PWM)
  ['Control 1', 'Control 2'],    // 5: Saw
  ['Control 1', 'Control 2'],    // 6: Tri
];

export const CHORUS_TYPES = [
  'Super Chorus Slw',
  'Super Chorus Mid',
  'Super Chorus Fst',
  'Super Chorus Clr',
  'Flanger Slow',
  'Flanger Deep',
  'Flanger Fast',
  'Deep Phasing Slw',
  'Jet Phasing',
  'Twisting',
  'Freeze Phase 1',
  'Freeze Phase 2',
];

export const DELAY_TYPES = [
  'Panning L→R',
  'Panning R→L',
  'Panning Short',
  'Mono Short',
  'Mono Long',
];

// 40 assignable targets shared by Ribbon Assign (00 4A..01 1A) and Velocity Assign (01 1C..01 6B)
export const MOD_ASSIGN_TARGETS = [
  { key: 'lfo1Rate', name: 'LFO 1 Rate', maxAbs: 127 },
  { key: 'lfo1Fade', name: 'LFO 1 Fade', maxAbs: 127 },
  { key: 'lfo2Rate', name: 'LFO 2 Rate', maxAbs: 127 },
  { key: 'xmodDepth', name: 'Cross Mod Depth', maxAbs: 127 },
  { key: 'oscBalance', name: 'Osc Balance', maxAbs: 127 },
  { key: 'pitchLfo1', name: 'Pitch LFO 1 Depth', maxAbs: 127 },
  { key: 'pitchLfo2', name: 'Pitch LFO 2 Depth', maxAbs: 127 },
  { key: 'oscEnvDepth', name: 'OSC Env Depth', maxAbs: 127 },
  { key: 'oscEnvAtk', name: 'OSC Env Attack', maxAbs: 127 },
  { key: 'oscEnvDcy', name: 'OSC Env Decay', maxAbs: 127 },
  { key: 'osc1Ctrl1', name: 'OSC 1 Control 1', maxAbs: 127 },
  { key: 'osc1Ctrl2', name: 'OSC 1 Control 2', maxAbs: 127 },
  { key: 'osc2Range', name: 'OSC 2 Range', maxAbs: 50 },
  { key: 'osc2Fine', name: 'OSC 2 Fine/Wide', maxAbs: 100 },
  { key: 'osc2Ctrl1', name: 'OSC 2 Pulse Width', maxAbs: 127 },
  { key: 'osc2Ctrl2', name: 'OSC 2 PWM Depth', maxAbs: 127 },
  { key: 'cutoff', name: 'Filter Cutoff', maxAbs: 127 },
  { key: 'resonance', name: 'Filter Resonance', maxAbs: 127 },
  { key: 'keyFollow', name: 'Filter Key Follow', maxAbs: 127 },
  { key: 'filtLfo1', name: 'Filter LFO 1 Depth', maxAbs: 127 },
  { key: 'filtLfo2', name: 'Filter LFO 2 Depth', maxAbs: 127 },
  { key: 'filtEnvDepth', name: 'Filter Env Depth', maxAbs: 127 },
  { key: 'filtEnvAtk', name: 'Filter Env Attack', maxAbs: 127 },
  { key: 'filtEnvDcy', name: 'Filter Env Decay', maxAbs: 127 },
  { key: 'filtEnvSus', name: 'Filter Env Sustain', maxAbs: 127 },
  { key: 'filtEnvRel', name: 'Filter Env Release', maxAbs: 127 },
  { key: 'ampLevel', name: 'Amp Level', maxAbs: 127 },
  { key: 'ampLfo1', name: 'Amp LFO 1 / Pan', maxAbs: 127 },
  { key: 'ampLfo2', name: 'Amp LFO 2 Depth', maxAbs: 127 },
  { key: 'ampEnvAtk', name: 'Amp Env Attack', maxAbs: 127 },
  { key: 'ampEnvDcy', name: 'Amp Env Decay', maxAbs: 127 },
  { key: 'ampEnvSus', name: 'Amp Env Sustain', maxAbs: 127 },
  { key: 'ampEnvRel', name: 'Amp Env Release', maxAbs: 127 },
  { key: 'toneBass', name: 'Tone Bass', maxAbs: 127 },
  { key: 'toneTreble', name: 'Tone Treble', maxAbs: 127 },
  { key: 'chorusLevel', name: 'Chorus Level', maxAbs: 127 },
  { key: 'delayTime', name: 'Delay Time', maxAbs: 127 },
  { key: 'delayFeedback', name: 'Delay Feedback', maxAbs: 127 },
  { key: 'delayLevel', name: 'Delay Level', maxAbs: 127 },
  { key: 'portaTime', name: 'Portamento Time', maxAbs: 127 },
];

// ==================== SLOT ADDRESSING (U:A11 .. U:B88) ====================
export function clampPatchIndex(idx) {
  return Math.max(0, Math.min(NUM_USER_PATCHES - 1, Math.round(Number(idx) || 0)));
}

export function formatSlotCode(idx, prefix = '') {
  const i = clampPatchIndex(idx);
  const bank = BANK_LETTERS[i >> 6]; // A (0..63), B (64..127)
  const inBank = i & 0x3f;
  const tens = (inBank >> 3) + 1;    // 1..8
  const ones = (inBank & 0x07) + 1;  // 1..8
  return `${prefix}${bank}${tens}${ones}`;
}

export function userPatchIndexToAddress(idx) {
  const i = clampPatchIndex(idx);
  return [0x02, (i >> 6) & 0x01, (i & 0x3f) << 1, 0x00];
}

export function addressToUserPatchIndex(addr) {
  if (!addr || addr.length < 4) return -1;
  if (addr[0] !== 0x02 || (addr[1] !== 0x00 && addr[1] !== 0x01)) return -1;
  const baseLo = addr[2] & 0xfe;
  const idx = (addr[1] << 6) | (baseLo >> 1);
  return idx >= 0 && idx < NUM_USER_PATCHES ? idx : -1;
}

export function tempPatchAddress(part = 'upper') {
  return part === 'lower' ? TEMP_LOWER_ADDR.slice() : TEMP_UPPER_ADDR.slice();
}

export function addAddressOffset(baseAddr, rawOffset) {
  const off = Math.max(0, Math.min(PATCH_DATA_LEN - 1, Number(rawOffset) || 0));
  const out = baseAddr.slice(0, 4);
  const hi = (off >> 7) & 0x7f;
  const lo = off & 0x7f;
  out[3] = (out[3] + lo) & 0x7f;
  out[2] = (out[2] + hi) & 0x7f;
  return out;
}

// ==================== DISPLAY FORMATTERS ====================
export function formatSigned64(v) {
  const d = (Number(v) || 0) - 64;
  return d > 0 ? `+${d}` : String(d);
}

export function formatBalance(v) {
  const d = (Number(v) || 0) - 64;
  if (d === 0) return '0 (50/50)';
  if (d === -64) return '-64 (OSC 1)';
  if (d === 63) return '+63 (OSC 2)';
  return d > 0 ? `+${d} (O2)` : `${d} (O1)`;
}

export function formatOsc2Range(v) {
  const n = Number(v) || 0;
  if (n <= 0) return '-WIDE';
  if (n >= 50) return '+WIDE';
  const st = n - 25;
  return st > 0 ? `+${st} st` : `${st} st`;
}

export function formatOsc2Fine(v, rangeVal = 25) {
  const n = (Number(v) || 0) - 50;
  if (rangeVal === 0 || rangeVal === 50) {
    const oct = (n / 50) * 4;
    return `${oct > 0 ? '+' : ''}${oct.toFixed(2)} oct`;
  }
  return `${n > 0 ? '+' : ''}${n}¢`;
}

export function formatPanDepth(v, panMode = 0) {
  const d = (Number(v) || 0) - 64;
  if (panMode === 2) {
    if (d === 0) return 'Center';
    return d < 0 ? `L ${Math.abs(d)}` : `R ${d}`;
  }
  return d > 0 ? `+${d}` : String(d);
}

export function formatSemitones(v) {
  return `${Number(v) || 0} st`;
}

// ==================== CORE PARAMETER TABLE (BYTES 16..73 + SWITCHES 152, 155) ====================
export const PARAMETERS = [
  // ---- OSC 1 (Hero) ----
  { key: 'osc1wave', name: 'OSC 1 Waveform', shortName: 'Waveform', byte: 30, min: 0, max: 6, control: 'slider', options: OSC1_WAVES, container: 'ctrl-osc1', hint: 'JP-8000 Super Saw, Tri Mod, Noise, Feedback Osc, Square, Saw, Tri' },
  { key: 'osc1ctrl1', name: 'OSC 1 Control 1', shortName: 'Detune', byte: 31, min: 0, max: 127, cc: 4, control: 'slider', container: 'ctrl-osc1', hint: 'Context-dependent: Super Saw Detune, Tri Mod Depth, Feedback Harmonics, Square PW' },
  { key: 'osc1ctrl2', name: 'OSC 1 Control 2', shortName: 'Mix', byte: 32, min: 0, max: 127, cc: 76, control: 'slider', container: 'ctrl-osc1', hint: 'Context-dependent: Super Saw Mix, Noise Reso, Feedback Amt, Square PWM' },

  // ---- OSC 2 (Hero) ----
  { key: 'osc2wave', name: 'OSC 2 Waveform', shortName: 'Waveform', byte: 33, min: 0, max: 2, control: 'segmented', options: OSC2_WAVES, container: 'ctrl-osc2', hint: 'OSC 2 waveform (Sqr, Tri, Saw — manual p. 123)' },
  { key: 'osc2sync', name: 'OSC 2 Sync', shortName: 'Hard Sync', byte: 34, min: 0, max: 1, control: 'toggle', container: 'ctrl-osc2', hint: 'Hard-sync OSC 2 to OSC 1' },
  { key: 'osc2range', name: 'OSC 2 Range', shortName: 'Range', byte: 35, min: 0, max: 50, cc: 21, bipolar: true, control: 'slider', formatValue: formatOsc2Range, container: 'ctrl-osc2', hint: '-WIDE, -24..+24 semitones, or +WIDE' },
  { key: 'osc2fine', name: 'OSC 2 Fine / Wide', shortName: 'Fine / Wide', byte: 36, min: 0, max: 100, cc: 77, bipolar: true, control: 'slider', container: 'ctrl-osc2', hint: '-50..+50 cents (or -4..+4 octaves when Range is ±WIDE)' },
  { key: 'osc2pw', name: 'OSC 2 Pulse Width', shortName: 'Pulse Width', byte: 37, min: 0, max: 127, cc: 78, control: 'slider', container: 'ctrl-osc2' },
  { key: 'osc2pwm', name: 'OSC 2 PWM Depth', shortName: 'PWM Depth', byte: 38, min: 0, max: 127, cc: 79, control: 'slider', container: 'ctrl-osc2' },

  // ---- OSC COMMON & PITCH ENV (Hero) ----
  { key: 'oscbalance', name: 'Oscillator Balance', shortName: 'OSC 1/2 Bal', byte: 23, min: 0, max: 127, cc: 8, bipolar: true, control: 'slider', formatValue: formatBalance, container: 'ctrl-osc-common', hint: '-64 = OSC 1 only, 0 = 50/50, +63 = OSC 2 only' },
  { key: 'ringmod', name: 'Ring Modulator', shortName: 'Ring Mod', byte: 21, min: 0, max: 1, control: 'toggle', container: 'ctrl-osc-common' },
  { key: 'xmod', name: 'Cross Mod Depth', shortName: 'X-Mod Depth', byte: 22, min: 0, max: 127, cc: 70, control: 'slider', container: 'ctrl-osc-common', hint: 'OSC 2 → OSC 1 linear FM / cross modulation' },
  { key: 'oscdest', name: 'OSC Mod Dest', shortName: 'LFO1/Env →', byte: 24, min: 0, max: 2, control: 'segmented', options: OSC_MOD_DESTS, container: 'ctrl-osc-common' },
  { key: 'pitchlfo1', name: 'Pitch LFO 1 Depth', shortName: 'LFO 1 Depth', byte: 25, min: 0, max: 127, cc: 18, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-osc-common' },
  { key: 'oscenvdepth', name: 'OSC Env Depth', shortName: 'Pitch Env', byte: 27, min: 0, max: 127, cc: 25, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-osc-common' },
  { key: 'oscenvatk', name: 'OSC Env Attack', shortName: 'Pitch Atk', byte: 28, min: 0, max: 127, cc: 26, control: 'slider', container: 'ctrl-osc-common' },
  { key: 'oscenvdcy', name: 'OSC Env Decay', shortName: 'Pitch Dcy', byte: 29, min: 0, max: 127, cc: 27, control: 'slider', container: 'ctrl-osc-common' },

  // ---- AMP ENVELOPE & VOICE (Hero) ----
  { key: 'ampatk', name: 'Amp Env Attack', shortName: 'Attack', byte: 54, min: 0, max: 127, cc: 73, control: 'slider', container: 'ctrl-env-amp' },
  { key: 'ampdcy', name: 'Amp Env Decay', shortName: 'Decay', byte: 55, min: 0, max: 127, cc: 75, control: 'slider', container: 'ctrl-env-amp' },
  { key: 'ampsus', name: 'Amp Env Sustain', shortName: 'Sustain', byte: 56, min: 0, max: 127, cc: 31, control: 'slider', container: 'ctrl-env-amp' },
  { key: 'amprel', name: 'Amp Env Release', shortName: 'Release', byte: 57, min: 0, max: 127, cc: 72, control: 'slider', container: 'ctrl-env-amp' },
  { key: 'amplevel', name: 'Amplifier Level', shortName: 'Amp Level', byte: 51, min: 0, max: 127, cc: 7, control: 'slider', container: 'ctrl-amp' },
  { key: 'panmode', name: 'Auto / Manual Pan', shortName: 'Pan Mode', byte: 58, min: 0, max: 2, control: 'segmented', options: PAN_MODES, container: 'ctrl-amp' },
  { key: 'amplfo1', name: 'Amp LFO 1 / Pan', shortName: 'LFO 1 / Pan', byte: 52, min: 0, max: 127, cc: 80, bipolar: true, control: 'slider', container: 'ctrl-amp', hint: 'Amp LFO 1 depth (or Pan position/depth when Pan Mode is On)' },
  { key: 'mono', name: 'Mono Mode', shortName: 'Mono', byte: 71, min: 0, max: 1, control: 'toggle', container: 'ctrl-voice' },
  { key: 'legato', name: 'Legato Mode', shortName: 'Legato', byte: 72, min: 0, max: 1, control: 'toggle', container: 'ctrl-voice' },
  { key: 'portasw', name: 'Portamento', shortName: 'Glide', byte: 69, min: 0, max: 1, control: 'toggle', inlineWithSlider: 'portatime', container: 'ctrl-voice' },
  { key: 'portatime', name: 'Portamento Time', shortName: 'Glide Time', byte: 70, min: 0, max: 127, cc: 5, inlineToggleId: 'portasw', control: 'slider', container: 'ctrl-voice' },
  { key: 'oscshift', name: 'Oscillator Shift', shortName: 'Oct Shift', byte: 73, min: 0, max: 4, control: 'segmented', options: OSC_SHIFTS, container: 'ctrl-voice' },
  { key: 'bendup', name: 'Bend Range Up', shortName: 'Bend Up', byte: 67, min: 0, max: 24, control: 'slider', formatValue: formatSemitones, container: 'ctrl-voice' },
  { key: 'benddown', name: 'Bend Range Down', shortName: 'Bend Down', byte: 68, min: 0, max: 24, control: 'slider', formatValue: formatSemitones, container: 'ctrl-voice' },

  // ---- LFO 1 & LFO 2 (Hero) ----
  { key: 'lfo1wave', name: 'LFO 1 Waveform', shortName: 'Waveform', byte: 16, min: 0, max: 3, control: 'segmented', options: LFO1_WAVES, container: 'ctrl-lfo1' },
  { key: 'lfo1rate', name: 'LFO 1 Rate', shortName: 'Rate', byte: 17, min: 0, max: 127, cc: 16, control: 'slider', container: 'ctrl-lfo1' },
  { key: 'lfo1fade', name: 'LFO 1 Fade', shortName: 'Fade Time', byte: 18, min: 0, max: 127, cc: 20, control: 'slider', container: 'ctrl-lfo1' },

  { key: 'lfo2rate', name: 'LFO 2 Rate', shortName: 'Rate', byte: 19, min: 0, max: 127, cc: 17, control: 'slider', container: 'ctrl-lfo2' },
  { key: 'lfo2sel', name: 'LFO 2 Depth Select', shortName: 'Mod Wheel →', byte: 20, min: 0, max: 2, control: 'segmented', options: LFO2_DESTS, container: 'ctrl-lfo2', hint: 'Front-panel Depth knob select' },
  { key: 'pitchlfo2', name: 'Pitch LFO 2 Depth', shortName: '→ Pitch', byte: 26, min: 0, max: 127, cc: 22, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-lfo2' },
  { key: 'filtlfo2', name: 'Filter LFO 2 Depth', shortName: '→ Filter', byte: 45, min: 0, max: 127, cc: 23, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-lfo2' },
  { key: 'amplfo2', name: 'Amp LFO 2 Depth', shortName: '→ Amp', byte: 53, min: 0, max: 127, cc: 24, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-lfo2' },

  // ---- FILTER & FILTER ENV (Hero) ----
  { key: 'filttype', name: 'Filter Type', shortName: 'Type', byte: 39, min: 0, max: 2, control: 'segmented', options: FILTER_TYPES, container: 'ctrl-filter' },
  { key: 'filtslope', name: 'Filter Slope', shortName: 'Slope', byte: 40, min: 0, max: 1, control: 'segmented', options: FILTER_SLOPES, container: 'ctrl-filter' },
  { key: 'cutoff', name: 'Filter Cutoff', shortName: 'Cutoff', byte: 41, min: 0, max: 127, cc: 74, control: 'slider', container: 'ctrl-filter' },
  { key: 'resonance', name: 'Filter Resonance', shortName: 'Resonance', byte: 42, min: 0, max: 127, cc: 71, control: 'slider', container: 'ctrl-filter' },
  { key: 'keyfollow', name: 'Filter Key Follow', shortName: 'Key Follow', byte: 43, min: 0, max: 127, cc: 30, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-filter' },
  { key: 'filtlfo1', name: 'Filter LFO 1 Depth', shortName: 'LFO 1 Depth', byte: 44, min: 0, max: 127, cc: 19, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-filter' },
  { key: 'filtenvdepth', name: 'Filter Env Depth', shortName: 'Env Depth', byte: 46, min: 0, max: 127, cc: 81, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-filter' },

  { key: 'filtatk', name: 'Filter Env Attack', shortName: 'Attack', byte: 47, min: 0, max: 127, cc: 82, control: 'slider', container: 'ctrl-env-filt' },
  { key: 'filtdcy', name: 'Filter Env Decay', shortName: 'Decay', byte: 48, min: 0, max: 127, cc: 83, control: 'slider', container: 'ctrl-env-filt' },
  { key: 'filtsus', name: 'Filter Env Sustain', shortName: 'Sustain', byte: 49, min: 0, max: 127, cc: 28, control: 'slider', container: 'ctrl-env-filt' },
  { key: 'filtrel', name: 'Filter Env Release', shortName: 'Release', byte: 50, min: 0, max: 127, cc: 29, control: 'slider', container: 'ctrl-env-filt' },

  // ---- TONE CONTROL, CHORUS & DELAY (Hero Violet Span) ----
  { key: 'tonebass', name: 'Tone Control Bass', shortName: 'Bass EQ', byte: 59, min: 0, max: 127, cc: 92, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-fx-tone' },
  { key: 'tonetreble', name: 'Tone Control Treble', shortName: 'Treble EQ', byte: 60, min: 0, max: 127, cc: 95, bipolar: true, control: 'slider', formatValue: formatSigned64, container: 'ctrl-fx-tone' },

  { key: 'chorustype', name: 'Chorus Type', shortName: 'Chorus Type', byte: 61, min: 0, max: 11, control: 'slider', options: CHORUS_TYPES, container: 'ctrl-fx-chorus' },
  { key: 'choruslevel', name: 'Chorus Level', shortName: 'Chorus Level', byte: 62, min: 0, max: 127, cc: 93, control: 'slider', container: 'ctrl-fx-chorus' },

  { key: 'delaytype', name: 'Delay Type', shortName: 'Delay Type', byte: 63, min: 0, max: 4, control: 'segmented', options: DELAY_TYPES, container: 'ctrl-fx-delay' },
  { key: 'delaytime', name: 'Delay Time', shortName: 'Time', byte: 64, min: 0, max: 127, cc: 12, control: 'slider', container: 'ctrl-fx-delay' },
  { key: 'delayfb', name: 'Delay Feedback', shortName: 'Feedback', byte: 65, min: 0, max: 127, cc: 13, control: 'slider', container: 'ctrl-fx-delay' },
  { key: 'delaylevel', name: 'Delay Level', shortName: 'Level', byte: 66, min: 0, max: 127, cc: 94, control: 'slider', container: 'ctrl-fx-delay' },

  // ---- DEEP DIVE SWITCHES (Ribbon Bend Switch & Velocity Switch) ----
  { key: 'velsw', name: 'Velocity Switch', shortName: 'Velocity Assign On', byte: 155, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-vel-head', hint: 'Enable Velocity Assign modulation matrix' },
  { key: 'ribbendsw', name: 'Ribbon Bend Switch', shortName: 'Ribbon Pitch Bend', byte: 152, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-rib-head', hint: 'Allow Ribbon Controller to also control Pitch Bend' },
];

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));
export const PARAM_BY_BYTE = new Map(PARAMETERS.map((p) => [p.byte, p]));
export const PARAM_BY_CC = new Map(PARAMETERS.filter((p) => p.cc !== undefined).map((p) => [p.cc, p]));

// ==================== NAME & PARAMETER CODEC ====================
export function normalizeHardwareName(name) {
  return String(name ?? '')
    .replace(/[^\x20-\x7d]/g, ' ')
    .slice(0, 16)
    .padEnd(16, ' ');
}

export function readNameFromBytes(bytes) {
  let out = '';
  for (let i = 0; i < 16; i++) {
    const ch = bytes[i] & 0x7f;
    out += ch >= 0x20 && ch <= 0x7d ? String.fromCharCode(ch) : ' ';
  }
  return out.trim();
}

export function writeNameToBytes(bytes, name) {
  const padded = normalizeHardwareName(name);
  for (let i = 0; i < 16; i++) {
    bytes[i] = padded.charCodeAt(i) & 0x7f;
  }
}

export function getParamValue(patch, param) {
  let v = patch.bytes[param.byte] & 0x7f;
  if (v < param.min) v = param.min;
  if (v > param.max) v = param.max;
  return v;
}

export function setParamValue(patch, param, rawVal) {
  let v = Math.round(Number(rawVal) || 0);
  if (v < param.min) v = param.min;
  if (v > param.max) v = param.max;
  patch.bytes[param.byte] = v & 0x7f;
  return v;
}

// Ribbon Assign offsets: targets 0..38 at bytes 74..151 (2B each); byte 152 = Bend Sw; target 39 (Porta) at 153..154
export function getRibbonTargetByteIndex(targetIdx) {
  if (targetIdx < 39) return 74 + targetIdx * 2;
  return 153;
}

// Velocity Assign offsets: byte 155 = Vel Sw; targets 0..39 at bytes 156..235 (2B each)
export function getVelocityTargetByteIndex(targetIdx) {
  return 156 + targetIdx * 2;
}

/**
 * Decode a 2-byte JP-8000 signed assign pair (MSB 00..01, LSB 00..7F, centered at 0x7F = 127 -> 0).
 */
export function getModAssignDepth(patch, kind, targetIdx) {
  const base = kind === 'ribbon' ? getRibbonTargetByteIndex(targetIdx) : getVelocityTargetByteIndex(targetIdx);
  const raw = ((patch.bytes[base] & 0x01) << 7) | (patch.bytes[base + 1] & 0x7f);
  const maxAbs = MOD_ASSIGN_TARGETS[targetIdx]?.maxAbs ?? 127;
  const signed = raw - 127;
  return Math.max(-maxAbs, Math.min(maxAbs, signed));
}

export function setModAssignDepth(patch, kind, targetIdx, signedVal) {
  const base = kind === 'ribbon' ? getRibbonTargetByteIndex(targetIdx) : getVelocityTargetByteIndex(targetIdx);
  const maxAbs = MOD_ASSIGN_TARGETS[targetIdx]?.maxAbs ?? 127;
  const clamped = Math.max(-maxAbs, Math.min(maxAbs, Math.round(Number(signedVal) || 0)));
  const raw = clamped + 127; // 0..254 (0x00..0xFE)
  const msb = (raw >> 7) & 0x01;
  const lsb = raw & 0x7f;
  patch.bytes[base] = msb;
  patch.bytes[base + 1] = lsb;
  updateActiveIndicators(patch);
  return { byteIndex: base, msb, lsb, value: clamped };
}

export function countActiveModAssigns(patch, kind) {
  let n = 0;
  for (let i = 0; i < MOD_ASSIGN_TARGETS.length; i++) {
    if (getModAssignDepth(patch, kind, i) !== 0) n++;
  }
  return n;
}

export function updateActiveIndicators(patch) {
  const b = patch.bytes;
  b[236] = (b[67] > 0 || b[68] > 0) ? 1 : 0;                               // Bender Active
  b[237] = (b[155] === 1 && countActiveModAssigns(patch, 'velocity') > 0) ? 1 : 0; // Velocity Active
  b[238] = (b[152] === 1 || countActiveModAssigns(patch, 'ribbon') > 0) ? 1 : 0;   // Ribbon Active
}

// ==================== INIT TEMPLATES ====================
function createBaseBytes() {
  const b = new Uint8Array(PATCH_DATA_LEN);
  // Neutral voice defaults (Sawtooth, wide-open 24dB LPF, full amp sustain, FX off)
  b[16] = 0;   // LFO1 Tri
  b[17] = 60;  // LFO1 Rate
  b[18] = 0;   // LFO1 Fade
  b[19] = 64;  // LFO2 Rate
  b[20] = 0;   // LFO2 Dest = Pitch
  b[21] = 0;   // Ring Mod Off
  b[22] = 0;   // X-Mod 0
  b[23] = 0;   // Balance = -64 (OSC 1 only)
  b[24] = 0;   // LFO1/Env Dest = OSC 1+2
  b[25] = 64;  // Pitch LFO1 = 0
  b[26] = 64;  // Pitch LFO2 = 0
  b[27] = 64;  // Pitch Env Depth = 0
  b[28] = 0;   // Pitch Env Atk
  b[29] = 0;   // Pitch Env Dcy
  b[30] = 5;   // OSC1 = Saw
  b[31] = 64;  // OSC1 Ctrl 1
  b[32] = 64;  // OSC1 Ctrl 2
  b[33] = 2;   // OSC2 = Saw
  b[34] = 0;   // Sync Off
  b[35] = 25;  // OSC2 Range = 0 st
  b[36] = 50;  // OSC2 Fine = 0c
  b[37] = 64;  // OSC2 PW = 50%
  b[38] = 0;   // OSC2 PWM = 0
  b[39] = 2;   // Filter = LPF
  b[40] = 1;   // Slope = -24 dB
  b[41] = 127; // Cutoff open
  b[42] = 0;   // Reso 0
  b[43] = 64;  // Key Follow = 0
  b[44] = 64;  // Filt LFO1 = 0
  b[45] = 64;  // Filt LFO2 = 0
  b[46] = 64;  // Filt Env Depth = 0
  b[47] = 0;   // Filt A
  b[48] = 64;  // Filt D
  b[49] = 127; // Filt S
  b[50] = 32;  // Filt R
  b[51] = 110; // Amp Level
  b[52] = 64;  // Amp LFO1/Pan = 0
  b[53] = 64;  // Amp LFO2 = 0
  b[54] = 0;   // Amp A
  b[55] = 64;  // Amp D
  b[56] = 127; // Amp S
  b[57] = 24;  // Amp R
  b[58] = 0;   // Pan Off
  b[59] = 64;  // Tone Bass = 0
  b[60] = 64;  // Tone Treble = 0
  b[61] = 0;   // Chorus Type = Super Chorus Slw
  b[62] = 0;   // Chorus Level = 0
  b[63] = 0;   // Delay Type = Panning L->R
  b[64] = 64;  // Delay Time
  b[65] = 32;  // Delay Feedback
  b[66] = 0;   // Delay Level = 0
  b[67] = 2;   // Bend Up = 2 st
  b[68] = 2;   // Bend Down = 2 st
  b[69] = 0;   // Porta Off
  b[70] = 0;   // Porta Time
  b[71] = 0;   // Mono Off
  b[72] = 0;   // Legato Off
  b[73] = 2;   // Osc Shift = 0 Oct

  // All 40 Ribbon Assigns & 40 Velocity Assigns neutral (0x00, 0x7F -> 0)
  for (let i = 0; i < MOD_ASSIGN_TARGETS.length; i++) {
    const rb = getRibbonTargetByteIndex(i);
    b[rb] = 0x00;
    b[rb + 1] = 0x7f;
    const vb = getVelocityTargetByteIndex(i);
    b[vb] = 0x00;
    b[vb + 1] = 0x7f;
  }
  b[152] = 0; // Ribbon Bend Sw Off
  b[155] = 0; // Velocity Sw Off
  b[236] = 1; // Bender Active
  b[237] = 0; // Velocity Active
  b[238] = 0; // Ribbon Active

  writeNameToBytes(b, 'Init Saw');
  return b;
}

export function createInitPatch(template = 'saw') {
  const patch = {
    name: 'Init Saw',
    bytes: createBaseBytes(),
  };
  const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

  if (template === 'supersaw') {
    patch.name = 'Init SuperSaw';
    set('osc1wave', 0);     // Super Saw!
    set('osc1ctrl1', 72);   // Detune
    set('osc1ctrl2', 92);   // Mix
    set('oscbalance', 36);  // Mostly Super Saw + touch of OSC 2 sub
    set('osc2range', 13);   // -12 st sub
    set('cutoff', 88);
    set('resonance', 20);
    set('keyfollow', 96);
    set('filtenvdepth', 96);
    set('filtatk', 6);
    set('filtdcy', 74);
    set('filtsus', 56);
    set('filtrel', 54);
    set('ampatk', 4);
    set('ampsus', 112);
    set('amprel', 48);
    set('chorustype', 0);   // Super Chorus Slw
    set('choruslevel', 42);
    set('delaytype', 0);    // Panning L->R
    set('delaytime', 64);
    set('delayfb', 36);
    set('delaylevel', 28);
    writeNameToBytes(patch.bytes, patch.name);
  } else if (template === 'pad') {
    patch.name = 'Init JP Pad';
    set('osc1wave', 0);     // Super Saw
    set('osc1ctrl1', 54);   // Gentle Detune
    set('osc1ctrl2', 80);   // Warm Mix
    set('osc2wave', 0);     // Square PWM
    set('osc2fine', 56);    // +6c detune
    set('osc2pwm', 48);
    set('oscbalance', 58);  // Balanced O1+O2
    set('cutoff', 64);
    set('resonance', 16);
    set('keyfollow', 88);
    set('filtenvdepth', 88);
    set('filtatk', 68);
    set('filtdcy', 88);
    set('filtsus', 72);
    set('filtrel', 78);
    set('ampatk', 64);
    set('ampsus', 116);
    set('amprel', 84);
    set('panmode', 1);      // Auto Pan
    set('amplfo1', 78);
    set('lfo1rate', 28);
    set('chorustype', 1);   // Super Chorus Mid
    set('choruslevel', 64);
    set('delaytype', 0);
    set('delaytime', 78);
    set('delayfb', 42);
    set('delaylevel', 38);
    writeNameToBytes(patch.bytes, patch.name);
  } else {
    writeNameToBytes(patch.bytes, 'Init Saw');
  }
  updateActiveIndicators(patch);
  return patch;
}

export function clonePatch(src) {
  const bytes = new Uint8Array(PATCH_DATA_LEN);
  if (src?.bytes && src.bytes.length >= PATCH_DATA_LEN) {
    for (let i = 0; i < PATCH_DATA_LEN; i++) {
      bytes[i] = src.bytes[i] & 0x7f;
    }
  } else {
    bytes.set(createBaseBytes());
  }
  const name =
    typeof src?.name === 'string' && src.name.length > 0
      ? src.name
      : readNameFromBytes(bytes);
  return { name, bytes };
}

// ==================== ROLAND CHECKSUM & RQ1 / DT1 CODEC ====================
export function computeRolandChecksum(addrAndData) {
  let sum = 0;
  for (let i = 0; i < addrAndData.length; i++) {
    sum += addrAndData[i] & 0x7f;
  }
  return (128 - (sum & 0x7f)) & 0x7f;
}

function clampDevId(devId) {
  const n = Number(devId);
  if (!Number.isFinite(n)) return DEFAULT_DEVICE_ID;
  if (n >= 0x10 && n <= 0x1f) return n & 0x7f;
  return DEFAULT_DEVICE_ID;
}

function buildRolandFrame(cmd, addr4, bodyBytes, deviceId = DEFAULT_DEVICE_ID) {
  const out = new Uint8Array(10 + bodyBytes.length + 2);
  out[0] = 0xf0;
  out[1] = ROLAND_MFR_ID;
  out[2] = clampDevId(deviceId);
  out[3] = JP8000_MODEL_ID[0];
  out[4] = JP8000_MODEL_ID[1];
  out[5] = cmd & 0x7f;
  out[6] = addr4[0] & 0x7f;
  out[7] = addr4[1] & 0x7f;
  out[8] = addr4[2] & 0x7f;
  out[9] = addr4[3] & 0x7f;
  for (let i = 0; i < bodyBytes.length; i++) {
    out[10 + i] = bodyBytes[i] & 0x7f;
  }
  out[10 + bodyBytes.length] = computeRolandChecksum(out.subarray(6, 10 + bodyBytes.length));
  out[11 + bodyBytes.length] = 0xf7;
  return out;
}

/**
 * 16-byte RQ1 (11H) request for a full 239-byte Patch (size 00 00 01 6F).
 */
export function encodeRequestPatch(patchIdx, deviceId = DEFAULT_DEVICE_ID) {
  return buildRolandFrame(CMD_RQ1, userPatchIndexToAddress(patchIdx), PATCH_SIZE_BYTES, deviceId);
}

export function encodeRequestEditBuffer(part = 'upper', deviceId = DEFAULT_DEVICE_ID) {
  return buildRolandFrame(CMD_RQ1, tempPatchAddress(part), PATCH_SIZE_BYTES, deviceId);
}

/**
 * 13-byte (1B) or 14-byte (2B) DT1 (12H) single-parameter live edit frame.
 */
export function encodeParamDt1(rawOffset, dataBytes, { part = 'upper', deviceId = DEFAULT_DEVICE_ID } = {}) {
  const addr = addAddressOffset(tempPatchAddress(part), rawOffset);
  const body = Array.isArray(dataBytes) || dataBytes instanceof Uint8Array ? dataBytes : [dataBytes];
  return buildRolandFrame(CMD_DT1, addr, body, deviceId);
}

/**
 * Encode a 239-byte Patch into the 2 mandatory <=128-byte Roland DT1 packets:
 *  - Packet 1: base + 00 00 (128 bytes -> 140B SysEx)
 *  - Packet 2: base + 01 00 (111 bytes -> 123B SysEx)
 */
export function encodePatchSysExPackets(
  patch,
  patchIdx = 0,
  { deviceId = DEFAULT_DEVICE_ID, toEditBuffer = false, part = 'upper' } = {}
) {
  const base = toEditBuffer ? tempPatchAddress(part) : userPatchIndexToAddress(patchIdx);
  const raw = new Uint8Array(PATCH_DATA_LEN);
  for (let i = 0; i < PATCH_DATA_LEN; i++) {
    raw[i] = (patch.bytes?.[i] ?? 0) & 0x7f;
  }
  const pkt1 = buildRolandFrame(CMD_DT1, base, raw.subarray(0, PACKET1_LEN), deviceId);
  const addr2 = [base[0], base[1], (base[2] + 1) & 0x7f, base[3]];
  const pkt2 = buildRolandFrame(CMD_DT1, addr2, raw.subarray(PACKET1_LEN, PATCH_DATA_LEN), deviceId);
  return [pkt1, pkt2];
}

/**
 * Concatenated 263-byte 2-packet SysEx stream (for .syx files and packed-hex JSON).
 */
export function encodePatchSysEx(patch, patchIdx = 0, opts = {}) {
  const [p1, p2] = encodePatchSysExPackets(patch, patchIdx, opts);
  const out = new Uint8Array(p1.length + p2.length);
  out.set(p1, 0);
  out.set(p2, p1.length);
  return out;
}

/**
 * Parse a single Roland JP-8000 DT1 (12H) SysEx frame.
 */
export function decodeDt1Frame(data) {
  if (!data || data.length < 13) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== ROLAND_MFR_ID ||
    data[3] !== JP8000_MODEL_ID[0] ||
    data[4] !== JP8000_MODEL_ID[1] ||
    data[5] !== CMD_DT1 ||
    data[data.length - 1] !== 0xf7
  ) {
    return null;
  }
  const deviceId = data[2] & 0x7f;
  const addr = [data[6] & 0x7f, data[7] & 0x7f, data[8] & 0x7f, data[9] & 0x7f];
  const payload = data.subarray(10, data.length - 2);
  const rxSum = data[data.length - 2] & 0x7f;
  const expectedSum = computeRolandChecksum(data.subarray(6, data.length - 2));
  return {
    deviceId,
    addr,
    payload,
    checksumOk: rxSum === expectedSum,
  };
}

/**
 * Identify whether a DT1 address belongs to Temp Upper (01 00 40/41), Temp Lower (01 00 42/43),
 * or User Patch 0..127 (02 00/01 xx yy), returning { kind, part, patchIdx, byteOffset } or null.
 */
export function classifyPatchAddress(addr) {
  if (!addr || addr.length < 4) return null;
  const [a0, a1, a2, a3] = addr;
  if (a0 === 0x01 && a1 === 0x00) {
    if (a2 === 0x40 || a2 === 0x41) {
      return { kind: 'temp', part: 'upper', patchIdx: 0, byteOffset: ((a2 - 0x40) << 7) | a3 };
    }
    if (a2 === 0x42 || a2 === 0x43) {
      return { kind: 'temp', part: 'lower', patchIdx: 0, byteOffset: ((a2 - 0x42) << 7) | a3 };
    }
  }
  if (a0 === 0x02 && (a1 === 0x00 || a1 === 0x01)) {
    const patchIdx = (a1 << 6) | (a2 >> 1);
    const byteOffset = ((a2 & 0x01) << 7) | a3;
    if (patchIdx >= 0 && patchIdx < NUM_USER_PATCHES && byteOffset < PATCH_DATA_LEN) {
      return { kind: 'user', part: 'upper', patchIdx, byteOffset };
    }
  }
  return null;
}

/**
 * Decode a .syx byte stream containing one or more JP-8000 patches
 * (handles both standard 2-packet 128B+111B DT1 pairs AND monolithic 239B DT1 frames).
 */
export function decodePatchSysExStream(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const frames = [];
  let i = 0;
  while (i < data.length) {
    while (i < data.length && data[i] !== 0xf0) i++;
    if (i >= data.length) break;
    let end = i + 1;
    while (end < data.length && data[end] !== 0xf7) end++;
    if (end >= data.length) break;
    frames.push(data.subarray(i, end + 1));
    i = end + 1;
  }

  const results = [];
  const pending = new Map();

  for (const frame of frames) {
    const dt1 = decodeDt1Frame(frame);
    if (!dt1) continue;
    const loc = classifyPatchAddress(dt1.addr);
    if (!loc) continue;

    // Monolithic 239-byte patch frame
    if (loc.byteOffset === 0 && dt1.payload.length >= PATCH_DATA_LEN) {
      const raw = new Uint8Array(PATCH_DATA_LEN);
      raw.set(dt1.payload.subarray(0, PATCH_DATA_LEN));
      results.push({
        deviceId: dt1.deviceId,
        isEditBuffer: loc.kind === 'temp',
        part: loc.part,
        patchIdx: loc.patchIdx,
        checksumOk: dt1.checksumOk,
        patch: { name: readNameFromBytes(raw), bytes: raw },
      });
      continue;
    }

    // 2-packet pair (Packet 1 = 128B at offset 0, Packet 2 = 111B at offset 128)
    const key = `${loc.kind}:${loc.part}:${loc.patchIdx}`;
    if (loc.byteOffset === 0 && dt1.payload.length === PACKET1_LEN) {
      pending.set(key, {
        deviceId: dt1.deviceId,
        loc,
        part1: dt1.payload,
        checksumOk: dt1.checksumOk,
      });
    } else if (loc.byteOffset === PACKET1_LEN && dt1.payload.length === PACKET2_LEN) {
      const first = pending.get(key);
      if (first) {
        pending.delete(key);
        const raw = new Uint8Array(PATCH_DATA_LEN);
        raw.set(first.part1, 0);
        raw.set(dt1.payload, PACKET1_LEN);
        results.push({
          deviceId: dt1.deviceId,
          isEditBuffer: loc.kind === 'temp',
          part: loc.part,
          patchIdx: loc.patchIdx,
          checksumOk: first.checksumOk && dt1.checksumOk,
          patch: { name: readNameFromBytes(raw), bytes: raw },
        });
      }
    }
  }
  return results;
}

export function encodeBankAndProgramChange(channel, patchIdx, { preset = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const idx = clampPatchIndex(patchIdx);
  return [
    new Uint8Array([0xb0 | ch, 0, preset ? 81 : 80]), // CC 0 MSB: 80=User, 81=Preset
    new Uint8Array([0xb0 | ch, 32, 0]),               // CC 32 LSB: 0
    new Uint8Array([0xc0 | ch, idx & 0x7f]),          // PC 0..127
  ];
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
