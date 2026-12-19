/**
 * Waldorf Blofeld — MIDI SysEx Protocol, Parameter Table & Codec
 *
 * Implements Waldorf Blofeld Sound Dump (SNDD, 392 bytes), Sound Request (SNDR, 9 bytes),
 * and live Sound Parameter Change (SNDP, 10 bytes) targeting Edit Buffer (BB=0x7F, NN=0x00)
 * or Banks A–H presets (BB=0..7, NN=0..127, displayed A001..H128).
 */

export const WALDORF_MFR_ID = 0x3e;
export const BLOFELD_MODEL_ID = 0x13;
export const BROADCAST_DEV_ID = 0x7f;

export const CMD_SNDR = 0x00; // Sound Request (9 bytes)
export const CMD_SNDD = 0x10; // Sound Dump (392 bytes)
export const CMD_SNDP = 0x20; // Sound Parameter Change (10 bytes)

export const SYSEX_LENGTH = 392;
export const DATA_LENGTH = 383;
export const EDIT_BUFFER_BANK = 0x7f;
export const EDIT_BUFFER_NUM = 0x00;

export const BANK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const NUM_BANKS = 8;
export const PATCHES_PER_BANK = 128;

export const OSCILLATOR_OCTAVES = ["128'", "64'", "32'", "16'", "8'", "4'", "2'", "1'", "1/2'"];

export const WAVETABLE_NAMES = [
  'Off', 'Pulse', 'Saw', 'Triangle', 'Sine', 'Alt 1', 'Alt 2',
  'Resonant', 'Resonant2', 'MalletSyn', 'Sqr-Sweep', 'Bellish', 'Pul-Sweep', 'Saw-Sweep',
  'MellowSaw', 'Feedback', 'Add Harm', 'Reso 3 HP', 'Wind Syn', 'HighHarm', 'Clipper',
  'OrganSyn', 'SquareSaw', 'Formant1', 'Polated', 'Transient', 'ElectricP', 'Robotic',
  'StrongHrm', 'PercOrgan', 'ClipSweep', 'ResoHarms', '2 Echoes', 'Formant2', 'FmntVocal',
  'MicroSync', 'MicroPWM', 'Glassy', 'SquareHP', 'SawSync1', 'SawSync2', 'SawSync3',
  'PulSync1', 'PulSync2', 'PulSync3', 'SinSync1', 'SinSync2', 'SinSync3', 'PWM Pulse',
  'PWM Saw', 'Fuzz Wave', 'Distorted', 'HeavyFuzz', 'Fuzz Sync', 'K+Strong1', 'K+Strong2',
  'K+Strong3', '1-2-3-4-5', '19/twenty', 'Wavetrip1', 'Wavetrip2', 'Wavetrip3', 'Wavetrip4',
  'MaleVoice', 'Low Piano', 'ResoSweep', 'Xmas Bell', 'FM Piano', 'Fat Organ', 'Vibes',
  'Chorus 2', 'True PWM', 'UpperWaves',
];

export const FILTER_TYPES = [
  'Bypass', 'LP 24dB', 'LP 12dB', 'BP 24dB', 'BP 12dB',
  'HP 24dB', 'HP 12dB', 'Notch 24dB', 'Notch 12dB', 'Comb+', 'Comb-', 'PPG LP',
];

export const EFFECT1_TYPES = ['Bypass', 'Chorus', 'Flanger', 'Phaser', 'Overdrive', 'Triple FX'];
export const EFFECT2_TYPES = ['Bypass', 'Chorus', 'Flanger', 'Phaser', 'Overdrive', 'Triple FX', 'Delay', 'Clk Delay', 'Reverb'];
export const DRIVE_CURVES = [
  'Clipping', 'Tube', 'Hard', 'Medium', 'Soft', 'Pickup 1', 'Pickup 2',
  'Rectifier', 'Square', 'Binary', 'Overflow', 'Sine Shaper', 'Osc 1 Mod',
];
export const CLOCKED_DELAY_LENGTHS = [
  '1/96', '1/48', '1/32', '1/16 T', '1/32 .', '1/16', '1/8 T', '1/16 .', '1/8', '1/4 T',
  '1/8 .', '1/4', '1/2 T', '1/4 .', '1/2', '1/1 T', '1/2 .', '1', '1.5', '2',
  '2.5', '3', '3.5', '4', '5', '6', '7', '8', '9', '10',
];
export const POLARITY_MODES = ['Pos', 'Neg'];
export const LFO_SHAPES = ['Sine', 'Tri', 'Square', 'Saw', 'Rand', 'S&H'];
export const LFO_SPEEDS = [
  '1280', '1152', '1024', '896', '768', '640', '576', '512',
  '448', '384', '320', '288', '256', '224', '192', '160',
  '144', '128', '112', '96', '80', '72', '64', '56',
  '48', '40', '36', '32', '28', '24', '20', '18',
  '16', '14', '12', '10', '9', '8', '7', '6',
  '5', '4', '3.5', '3', '2.5', '2', '1.5', '1',
  '1/2 .', '1/1 T', '1/2', '1/4 .', '1/2 T', '1/4', '1/8 .', '1/4 T',
  '1/8', '1/16 .', '1/8 T', '1/16', '1/32 .', '1/16 T', '1/32', '1/48',
];
export const UNISON_MODES = ['Off', 'Dual', '3V', '4V', '5V', '6V'];
export const ALLOC_MODES = ['Poly', 'Mono'];
export const GLIDE_MODES = ['Portamento', 'Fingered P', 'Glissando', 'Fingered G'];
export const OSC3_SHAPES = ['Off', 'Pulse', 'Saw', 'Triangle', 'Sine'];
export const SAMPLE_BANKS = ['None', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L'];
export const FM_SOURCES = ['Off', 'Osc 1', 'Osc 2', 'Osc 3', 'Noise', 'LFO 1', 'LFO 2', 'LFO 3', 'Filter Env', 'Amp Env', 'Env 3', 'Env 4'];
export const FILTER_ROUTINGS = ['Parallel', 'Serial'];
export const ENVELOPE_TYPES = ['ADSR', 'ADS1DS2R', 'One Shot', 'Loop S1S2', 'Loop All'];
export const ENV_TRIGGER_MODES = ['Normal', 'Single'];
export const MODIFIER_OPERATORS = ['+', '−', '*', 'AND', 'OR', 'XOR', 'MAX', 'MIN'];
export const CATEGORIES = ['Init', 'Arp', 'Atmo', 'Bass', 'Drum', 'FX', 'Keys', 'Lead', 'Mono', 'Pad', 'Perc', 'Poly', 'Seq'];
export const MOD_SOURCES = [
  'Off', 'LFO 1', 'LFO1*MW', 'LFO 2', 'LFO2*Press.', 'LFO 3',
  'Filter Env', 'Amp Env', 'Env 3', 'Env 4', 'Keytrack', 'Velocity',
  'Rel. Velo', 'Pressure', 'Poly Press', 'Pitch Bend', 'Mod Wheel',
  'Sustain', 'Foot Ctrl', 'Breath Ctrl', 'Control W', 'Control X',
  'Control Y', 'Control Z', 'Unisono V.', 'Modifier 1', 'Modifier 2',
  'Modifier 3', 'Modifier 4', 'Minimum', 'Maximum',
];
export const MODIFIER_B_SOURCES = ['Constant', ...MOD_SOURCES.slice(1)];
export const MOD_DESTINATIONS = [
  'Pitch', 'O1 Pitch', 'O1 FM', 'O1 PW/Wave', 'O2 Pitch', 'O2 FM', 'O2 PW/Wave',
  'O3 Pitch', 'O3 FM', 'O3 PW', 'O1 Level', 'O1 Balance', 'O2 Level', 'O2 Balance',
  'O3 Level', 'O3 Balance', 'RMod Level', 'RMod Bal.', 'Noise Level', 'Noise Bal.',
  'F1 Cutoff', 'F1 Reson.', 'F1 FM', 'F1 Drive', 'F1 Pan',
  'F2 Cutoff', 'F2 Reson.', 'F2 FM', 'F2 Drive', 'F2 Pan',
  'Volume', 'LFO1 Speed', 'LFO2 Speed', 'LFO3 Speed',
  'FE Attack', 'FE Decay', 'FE Sustain', 'FE Release',
  'AE Attack', 'AE Decay', 'AE Sustain', 'AE Release',
  'E3 Attack', 'E3 Decay', 'E3 Sustain', 'E3 Release',
  'E4 Attack', 'E4 Decay', 'E4 Sustain', 'E4 Release',
  'M1 Amount', 'M2 Amount', 'M3 Amount', 'M4 Amount',
  'O1 WT/Smp', 'O2 WT/Smp',
];
export const ARP_MODES = ['Off', 'On', 'One Shot', 'Hold'];
export const ARP_DIRECTIONS = ['Up', 'Down', 'Alt Up', 'Alt Down'];
export const ARP_SORT_ORDERS = ['As Played', 'Reversed', 'Key Lo>Hi', 'Key Hi>Lo', 'Vel Lo>Hi', 'Vel Hi>Lo'];
export const ARP_VEL_MODES = ['Each Note', 'First Note', 'Last Note', 'Fix 32', 'Fix 64', 'Fix 100', 'Fix 127'];
export const ARP_SPEEDS = [
  ...CLOCKED_DELAY_LENGTHS,
  '12', '14', '16', '18', '20', '24', '28', '32', '36', '40', '48', '56', '64',
];
export const ARP_LENGTHS = [...ARP_SPEEDS, 'Legato'];
export const ARP_STEP_TYPES = ['Normal', 'Pause', 'Previous', 'First', 'Last', 'First+Last', 'Chord', 'Random'];

export function formatWavetable(v, sampleBank = 0) {
  if (sampleBank > 0) {
    return `Smp ${SAMPLE_BANKS[sampleBank] || sampleBank}:${v + 1}`;
  }
  if (v < WAVETABLE_NAMES.length) return `${v}: ${WAVETABLE_NAMES[v]}`;
  if (v >= 86 && v <= 124) return `User WT ${v - 85}`;
  return `Resv ${v}`;
}

export function formatLfoSpeed(v, clocked = 0) {
  if (clocked) return `CLK ${LFO_SPEEDS[Math.floor(v / 2)] || String(v)}`;
  return String(v);
}

function formatModSource(v) {
  return `${v}: ${MOD_SOURCES[v] || String(v)}`;
}

function formatFmSource(v) {
  return FM_SOURCES[v] || String(v);
}

export function formatSigned64(v) {
  const d = v - 64;
  return d === 0 ? '0' : `${d > 0 ? '+' : ''}${d}`;
}

function formatSemitone(v) {
  const d = v - 64;
  return d === 0 ? '0 st' : `${d > 0 ? '+' : ''}${d} st`;
}

function formatKeytrack(v) {
  const pct = Math.trunc(((v - 64) / 64) * 200);
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

function formatFilterBalance(v) {
  const d = v - 64;
  if (d < 0) return `F1 ${Math.abs(d)}`;
  if (d > 0) return `F2 ${d}`;
  return 'Center';
}

function formatPan(v) {
  const d = v - 64;
  if (d < 0) return `L ${Math.abs(d)}`;
  if (d > 0) return `R ${d}`;
  return 'Center';
}

function formatStartPhase(v) {
  if (v === 0) return 'Free';
  return `${Math.trunc(((v - 1) * 355) / 126)}°`;
}

function formatArpPattern(v) {
  if (v === 0) return 'Off';
  if (v === 1) return 'User';
  return `Preset ${v - 1}`;
}

function formatArpTempo(v) {
  let bpm;
  if (v < 25) bpm = v * 2 + 40;
  else if (v < 101) bpm = v + 65;
  else bpm = (v - 101) * 5 + 170;
  return `${bpm} BPM`;
}

export function formatArpAccent(v) {
  if (v === 0) return 'Rest';
  const d = Math.trunc(((v - 4) * 96) / 3);
  return d === 0 ? '0' : `${d > 0 ? '+' : ''}${d}`;
}

export function formatArpStepLength(v) {
  if (v === 0) return 'Legato';
  const d = v - 4;
  return d === 0 ? '0' : `${d > 0 ? '+' : ''}${d}`;
}

export function formatArpStepTiming(v) {
  if (v === 0) return 'Rand';
  const d = v - 4;
  return d === 0 ? '0' : `${d > 0 ? '+' : ''}${d}`;
}

export const PARAMETERS = [
  // ---- OSC 1 (ctrl-osc1, 4 controls) ----
  {
    key: 'osc1shape', byte: 8, name: 'Osc 1 Shape / Wavetable', shortName: 'Wave / WT',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 127, defaultVal: 2,
    formatValue: formatWavetable, hint: 'Analog waveforms (1–4), 68 factory wavetables, User WT, or SL Sample',
  },
  {
    key: 'osc1pulsewidth', byte: 9, name: 'Osc 1 PW / WT Position', shortName: 'PW / WavePos',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 127, defaultVal: 64,
    hint: 'Pulse width for Pulse wave or starting wave scan position for wavetables',
  },
  {
    key: 'osc1octave', byte: 1, special: 'octave', name: 'Osc 1 Octave', shortName: 'Octave',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 8, defaultVal: 4,
    formatValue: (v) => OSCILLATOR_OCTAVES[v] || String(v),
    hint: "Coarse footage (8' = concert pitch)",
  },
  {
    key: 'osc1level', byte: 61, name: 'Osc 1 Level', shortName: 'Osc 1 Level',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 127, defaultVal: 127,
  },

  // ---- OSC 2 (ctrl-osc2, 6 controls) ----
  {
    key: 'osc2shape', byte: 24, name: 'Osc 2 Shape / Wavetable', shortName: 'Wave / WT',
    container: 'ctrl-osc2', control: 'slider', min: 0, max: 127, defaultVal: 2,
    formatValue: formatWavetable, hint: 'Analog waveforms (1–4), 68 factory wavetables, User WT, or SL Sample',
  },
  {
    key: 'osc2pulsewidth', byte: 25, name: 'Osc 2 PW / WT Position', shortName: 'PW / WavePos',
    container: 'ctrl-osc2', control: 'slider', min: 0, max: 127, defaultVal: 64,
  },
  {
    key: 'osc2octave', byte: 17, special: 'octave', name: 'Osc 2 Octave', shortName: 'Octave',
    container: 'ctrl-osc2', control: 'slider', min: 0, max: 8, defaultVal: 4,
    formatValue: (v) => OSCILLATOR_OCTAVES[v] || String(v),
  },
  {
    key: 'osc2semitone', byte: 18, name: 'Osc 2 Semitone', shortName: 'Semitone',
    container: 'ctrl-osc2', control: 'slider', min: 52, max: 76, defaultVal: 64, bipolar: true,
    formatValue: formatSemitone, hint: 'Semitone transpose (−12 .. +12)',
  },
  {
    key: 'osc2detune', byte: 19, name: 'Osc 2 Detune', shortName: 'Detune',
    container: 'ctrl-osc2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, hint: 'Fine detune (−64 .. +63)',
  },
  {
    key: 'osc2level', byte: 63, name: 'Osc 2 Level', shortName: 'Osc 2 Level',
    container: 'ctrl-osc2', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },

  // ---- MIX & GLIDE (ctrl-mix, 3 params across 2 visual rows) ----
  {
    key: 'noiselevel', byte: 67, name: 'Noise Level', shortName: 'Noise Level',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'oscglide', byte: 53, name: 'Glide Enable', shortName: 'Glide',
    container: 'ctrl-osc1', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    inlineWithSlider: true,
    hint: 'Toggle portamento/glide on or off while keeping stored Glide Time',
  },
  {
    key: 'oscgliderate', byte: 57, name: 'Glide Time (All Oscs)', shortName: 'Glide Time (All Oscs)',
    container: 'ctrl-osc1', control: 'slider', min: 0, max: 127, defaultVal: 56,
    inlineToggleId: 'oscglide',
    hint: 'Portamento glide time when Glide is enabled (higher = slower glide)',
  },

  // ---- LFO 1 (ctrl-lfo1, 3 params / 2 visual rows) ----
  {
    key: 'lfo1shape', byte: 160, name: 'LFO 1 Shape', shortName: 'LFO 1 Shape',
    container: 'ctrl-lfo1', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: LFO_SHAPES,
  },
  {
    key: 'lfo1clocked', byte: 164, name: 'LFO 1 Clocked', shortName: 'Clocked',
    container: 'ctrl-lfo1', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    inlineWithSlider: true,
    hint: 'Sync LFO 1 speed to tempo clock divisions instead of free-running rate',
  },
  {
    key: 'lfo1speed', byte: 161, name: 'LFO 1 Speed', shortName: 'LFO 1 Speed',
    container: 'ctrl-lfo1', control: 'slider', min: 0, max: 127, defaultVal: 48,
    inlineToggleId: 'lfo1clocked',
    hint: 'LFO 1 rate (0–127 free-running, or rhythmic divisions when Clocked is lit)',
  },

  // ---- DEDICATED MOD LANES (ctrl-mod, 6 params / 3 rows: Source | Amount) ----
  {
    key: 'osc1pwmsource', byte: 10, name: 'Osc 1 WT/PW Mod Source', shortName: 'WT/PW Src',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 30, defaultVal: 1,
    formatValue: formatModSource,
    hint: 'Modulation source driving Osc 1 Pulsewidth / Wavetable scan',
  },
  {
    key: 'osc1pwmamount', byte: 11, name: 'Osc 1 WT/PW Mod Amount', shortName: 'WT/PW Amt',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64,
    hint: 'Modulation depth on Osc 1 Pulsewidth / Wavetable scan (−64 .. +63)',
  },
  {
    key: 'oscpitchsource', byte: 50, name: 'Osc Pitch Mod Source', shortName: 'Pitch Src',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 30, defaultVal: 1,
    formatValue: formatModSource,
    hint: 'Modulation source driving shared Oscillator Pitch',
  },
  {
    key: 'oscpitchamount', byte: 51, name: 'Osc Pitch Mod Amount', shortName: 'Pitch Amt',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64,
    hint: 'Modulation depth on shared Oscillator Pitch (−64 .. +63)',
  },
  {
    key: 'filter1modsource', byte: 89, name: 'Filter 1 Cutoff Mod Source', shortName: 'Filter 1 Src',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 30, defaultVal: 1,
    formatValue: formatModSource,
    hint: 'Modulation source driving Filter 1 Cutoff',
  },
  {
    key: 'filter1modamount', byte: 90, name: 'Filter 1 Cutoff Mod Amount', shortName: 'Filter 1 Amt',
    container: 'ctrl-mod', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64,
    hint: 'Modulation depth on Filter 1 Cutoff (−64 .. +63)',
  },

  // ---- EFFECTS HEADERS (ctrl-fx1-head, ctrl-fx2-head) ----
  {
    key: 'effect1type', byte: 128, name: 'Effect 1 Type', shortName: 'FX 1 Type',
    container: 'ctrl-fx1-head', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: EFFECT1_TYPES,
  },
  {
    key: 'effect1mix', byte: 129, name: 'Effect 1 Mix', shortName: 'FX 1 Mix',
    container: 'ctrl-fx1-head', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'effect2type', byte: 144, name: 'Effect 2 Type', shortName: 'FX 2 Type',
    container: 'ctrl-fx2-head', control: 'slider', min: 0, max: 8, defaultVal: 0,
    formatValue: (v) => EFFECT2_TYPES[v] || String(v),
  },
  {
    key: 'effect2mix', byte: 145, name: 'Effect 2 Mix', shortName: 'FX 2 Mix',
    container: 'ctrl-fx2-head', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },

  // ---- FILTER 1 (ctrl-filter1, 5 controls) ----
  {
    key: 'filter1type', byte: 77, name: 'Filter 1 Type', shortName: 'Filter 1 Type',
    container: 'ctrl-filter1', control: 'slider', min: 0, max: 11, defaultVal: 1,
    formatValue: (v) => FILTER_TYPES[v] || String(v),
  },
  {
    key: 'filter1cutoff', byte: 78, name: 'Filter 1 Cutoff', shortName: 'Cutoff',
    container: 'ctrl-filter1', control: 'slider', min: 0, max: 127, defaultVal: 110,
  },
  {
    key: 'filter1resonance', byte: 80, name: 'Filter 1 Resonance', shortName: 'Resonance',
    container: 'ctrl-filter1', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'filter1drive', byte: 81, name: 'Filter 1 Drive', shortName: 'Drive',
    container: 'ctrl-filter1', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'filter1envamount', byte: 87, name: 'Filter 1 Env Amount', shortName: 'Env Amt',
    container: 'ctrl-filter1', control: 'slider', min: 0, max: 127, defaultVal: 80, bipolar: true,
    formatValue: formatSigned64,
  },

  // ---- FILTER ENVELOPE (ctrl-env1, 4 controls) ----
  {
    key: 'envelope1attack', byte: 199, name: 'Filter Env Attack', shortName: 'Attack',
    container: 'ctrl-env1', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'envelope1decay', byte: 201, name: 'Filter Env Decay', shortName: 'Decay',
    container: 'ctrl-env1', control: 'slider', min: 0, max: 127, defaultVal: 52,
  },
  {
    key: 'envelope1sustain', byte: 202, name: 'Filter Env Sustain', shortName: 'Sustain',
    container: 'ctrl-env1', control: 'slider', min: 0, max: 127, defaultVal: 55,
  },
  {
    key: 'envelope1release', byte: 205, name: 'Filter Env Release', shortName: 'Release',
    container: 'ctrl-env1', control: 'slider', min: 0, max: 127, defaultVal: 38,
  },

  // ---- AMP ENVELOPE (ctrl-env2, 4 controls) ----
  {
    key: 'envelope2attack', byte: 211, name: 'Amp Env Attack', shortName: 'Attack',
    container: 'ctrl-env2', control: 'slider', min: 0, max: 127, defaultVal: 0,
  },
  {
    key: 'envelope2decay', byte: 213, name: 'Amp Env Decay', shortName: 'Decay',
    container: 'ctrl-env2', control: 'slider', min: 0, max: 127, defaultVal: 45,
  },
  {
    key: 'envelope2sustain', byte: 214, name: 'Amp Env Sustain', shortName: 'Sustain',
    container: 'ctrl-env2', control: 'slider', min: 0, max: 127, defaultVal: 110,
  },
  {
    key: 'envelope2release', byte: 217, name: 'Amp Env Release', shortName: 'Release',
    container: 'ctrl-env2', control: 'slider', min: 0, max: 127, defaultVal: 32,
  },

  // ---- AMPLIFIER & VOICE OUTPUT (ctrl-amp, 2 controls) ----
  {
    key: 'amplifiervolume', byte: 121, name: 'Amplifier Volume', shortName: 'Amp Volume',
    container: 'ctrl-amp', control: 'slider', min: 0, max: 127, defaultVal: 110,
  },
  {
    key: 'unisono', byte: 58, special: 'unisono', name: 'Unisono Voices', shortName: 'Unisono',
    container: 'ctrl-amp', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: UNISON_MODES,
  },
  {
    key: 'unisonodetune', byte: 59, name: 'Unisono Detune', shortName: 'Unisono Detune',
    container: 'ctrl-amp', control: 'slider', min: 0, max: 127, defaultVal: 32,
    skipInitDefault: true, showWhenUnisono: true,
    hint: 'Voice detune spread when Unisono is Dual–6V',
  },

  // ---- EFFECT 1 SUB-PARAMETERS (ctrl-fx1-params, bytes 130..140; shown by FX 1 Type) ----
  {
    key: 'fx1_speed', byte: 130, name: 'FX 1 Speed', shortName: 'Speed',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 20,
    fxSlot: 1, fxTypes: [1, 2, 3, 5], skipInitDefault: true,
  },
  {
    key: 'fx1_depth', byte: 131, name: 'FX 1 Depth', shortName: 'Depth',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [1, 2, 3, 5], skipInitDefault: true,
  },
  {
    key: 'fx1_drive', byte: 131, name: 'FX 1 Drive', shortName: 'Drive',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [4], skipInitDefault: true,
  },
  {
    key: 'fx1_postgain', byte: 132, name: 'FX 1 Post Gain', shortName: 'Post Gain',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [4], skipInitDefault: true,
  },
  {
    key: 'fx1_chorusmix', byte: 133, name: 'FX 1 Chorus Mix', shortName: 'Chorus Mix',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 1, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx1_feedback', byte: 134, name: 'FX 1 Feedback', shortName: 'Feedback',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [2, 3], skipInitDefault: true,
  },
  {
    key: 'fx1_sh', byte: 134, name: 'FX 1 Sample & Hold', shortName: 'S&H',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 1, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx1_center', byte: 135, name: 'FX 1 Center', shortName: 'Center',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [3], skipInitDefault: true,
  },
  {
    key: 'fx1_cutoff', byte: 135, name: 'FX 1 Cutoff', shortName: 'Cutoff',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 127,
    fxSlot: 1, fxTypes: [4], skipInitDefault: true,
  },
  {
    key: 'fx1_overdrive', byte: 135, name: 'FX 1 Overdrive', shortName: 'Overdrive',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 1, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx1_spacing', byte: 136, name: 'FX 1 Spacing', shortName: 'Spacing',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 1, fxTypes: [3], skipInitDefault: true,
  },
  {
    key: 'fx1_polarity', byte: 138, name: 'FX 1 Polarity', shortName: 'Polarity',
    container: 'ctrl-fx1-params', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: POLARITY_MODES,
    fxSlot: 1, fxTypes: [2, 3], skipInitDefault: true,
    hint: 'Feedback polarity (Positive or Negative)',
  },
  {
    key: 'fx1_curve', byte: 139, name: 'FX 1 Drive Curve', shortName: 'Curve',
    container: 'ctrl-fx1-params', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => DRIVE_CURVES[v] || String(v),
    fxSlot: 1, fxTypes: [4], skipInitDefault: true,
  },

  // ---- EFFECT 2 SUB-PARAMETERS (ctrl-fx2-params, bytes 146..156; shown by FX 2 Type) ----
  {
    key: 'fx2_speed', byte: 146, name: 'FX 2 Speed', shortName: 'Speed',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 53,
    fxSlot: 2, fxTypes: [1, 2, 3, 5], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_size', byte: 146, name: 'FX 2 Reverb Size', shortName: 'Size',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 53,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_depth', byte: 147, name: 'FX 2 Depth', shortName: 'Depth',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [1, 2, 3, 5], skipInitDefault: true,
  },
  {
    key: 'fx2_drive', byte: 147, name: 'FX 2 Drive', shortName: 'Drive',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [4], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_shape', byte: 147, name: 'FX 2 Reverb Shape', shortName: 'Shape',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_postgain', byte: 148, name: 'FX 2 Post Gain', shortName: 'Post Gain',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [4], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_decay', byte: 148, name: 'FX 2 Reverb Decay', shortName: 'Decay',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 100,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_chorusmix', byte: 149, name: 'FX 2 Chorus Mix', shortName: 'Chorus Mix',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 2, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx2_dly_len', byte: 149, name: 'FX 2 Delay Length', shortName: 'Length',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [6], skipInitDefault: true,
  },
  {
    key: 'fx2_clk_len', byte: 156, special: 'clkLen', name: 'FX 2 Clocked Length', shortName: 'Length (Clk)',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 29, defaultVal: 15,
    formatValue: (v) => CLOCKED_DELAY_LENGTHS[v] || String(v),
    fxSlot: 2, fxTypes: [7], skipInitDefault: true,
    hint: 'Tempo-synced delay note division (Blofeld sends 127 when unset -> 1/96)',
  },
  {
    key: 'fx2_feedback', byte: 150, name: 'FX 2 Feedback', shortName: 'Feedback',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [2, 3, 6, 7], skipInitDefault: true,
  },
  {
    key: 'fx2_sh', byte: 150, name: 'FX 2 Sample & Hold', shortName: 'S&H',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 2, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx2_center', byte: 151, name: 'FX 2 Center', shortName: 'Center',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [3], skipInitDefault: true,
  },
  {
    key: 'fx2_cutoff', byte: 151, name: 'FX 2 Cutoff', shortName: 'Cutoff',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 100,
    fxSlot: 2, fxTypes: [4, 6, 7], skipInitDefault: true,
  },
  {
    key: 'fx2_overdrive', byte: 151, name: 'FX 2 Overdrive', shortName: 'Overdrive',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 2, fxTypes: [5], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_lp', byte: 151, name: 'FX 2 Reverb Lowpass', shortName: 'Lowpass',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 100,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_spacing', byte: 152, name: 'FX 2 Spacing', shortName: 'Spacing',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64,
    fxSlot: 2, fxTypes: [3], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_hp', byte: 152, name: 'FX 2 Reverb Highpass', shortName: 'Highpass',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 0,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_rev_diff', byte: 153, name: 'FX 2 Reverb Diffusion', shortName: 'Diffusion',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 100,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_dly_spread', byte: 155, name: 'FX 2 Delay Spread', shortName: 'Spread',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64,
    fxSlot: 2, fxTypes: [6, 7], skipInitDefault: true,
    hint: 'Stereo L/R delay spread (−64 .. +63)',
  },
  {
    key: 'fx2_polarity', byte: 154, name: 'FX 2 Polarity', shortName: 'Polarity',
    container: 'ctrl-fx2-params', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: POLARITY_MODES,
    fxSlot: 2, fxTypes: [2, 3, 6, 7], skipInitDefault: true,
    hint: 'Feedback polarity (Positive or Negative)',
  },
  {
    key: 'fx2_rev_damp', byte: 154, name: 'FX 2 Reverb Damping', shortName: 'Damping',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 127, defaultVal: 110,
    fxSlot: 2, fxTypes: [8], skipInitDefault: true,
  },
  {
    key: 'fx2_curve', byte: 155, name: 'FX 2 Drive Curve', shortName: 'Curve',
    container: 'ctrl-fx2-params', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => DRIVE_CURVES[v] || String(v),
    fxSlot: 2, fxTypes: [4], skipInitDefault: true,
  },

  // ================= DEEP DIVE TAB 1: OSCILLATORS & MIXER =================
  // Osc 1 Extras (ctrl-dd-osc1, 9 params)
  {
    key: 'osc1semitone', byte: 2, name: 'Osc 1 Semitone', shortName: 'Semitone',
    container: 'ctrl-dd-osc1', control: 'slider', min: 52, max: 76, defaultVal: 64, bipolar: true,
    formatValue: formatSemitone, skipInitDefault: true,
  },
  {
    key: 'osc1detune', byte: 3, name: 'Osc 1 Detune', shortName: 'Detune',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'osc1bendrange', byte: 4, name: 'Osc 1 Bend Range', shortName: 'Bend Range',
    container: 'ctrl-dd-osc1', control: 'slider', min: 40, max: 88, defaultVal: 66, bipolar: true,
    formatValue: formatSemitone, skipInitDefault: true,
  },
  {
    key: 'osc1keytrack', byte: 5, name: 'Osc 1 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 127, defaultVal: 96, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },
  {
    key: 'osc1fmsource', byte: 6, name: 'Osc 1 FM Source', shortName: 'FM Source',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: formatFmSource, skipInitDefault: true,
  },
  {
    key: 'osc1fmamount', byte: 7, name: 'Osc 1 FM Amount', shortName: 'FM Amount',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc1brilliance', byte: 16, name: 'Osc 1 Brilliance', shortName: 'Brilliance',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc1limitwt', byte: 14, special: 'invBool', name: 'Osc 1 Limit Wavetable', shortName: 'Limit WT',
    container: 'ctrl-dd-osc1', control: 'toggle', min: 0, max: 1, defaultVal: 1,
    skipInitDefault: true, hint: 'Band-limit wavetable playback to reduce aliasing (byte 0 = On, 1 = Off)',
  },
  {
    key: 'osc1samplebank', byte: 15, name: 'Osc 1 Sample Bank (SL)', shortName: 'Sample Bank',
    container: 'ctrl-dd-osc1', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => SAMPLE_BANKS[v] || String(v), skipInitDefault: true,
  },

  // Osc 2 Extras (ctrl-dd-osc2, 10 params)
  {
    key: 'osc2bendrange', byte: 20, name: 'Osc 2 Bend Range', shortName: 'Bend Range',
    container: 'ctrl-dd-osc2', control: 'slider', min: 40, max: 88, defaultVal: 66, bipolar: true,
    formatValue: formatSemitone, skipInitDefault: true,
  },
  {
    key: 'osc2keytrack', byte: 21, name: 'Osc 2 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 127, defaultVal: 96, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },
  {
    key: 'osc2fmsource', byte: 22, name: 'Osc 2 FM Source', shortName: 'FM Source',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: formatFmSource, skipInitDefault: true,
  },
  {
    key: 'osc2fmamount', byte: 23, name: 'Osc 2 FM Amount', shortName: 'FM Amount',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc2pwmsource', byte: 26, name: 'Osc 2 WT/PW Mod Source', shortName: 'WT/PW Src',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'osc2pwmamount', byte: 27, name: 'Osc 2 WT/PW Mod Amount', shortName: 'WT/PW Amt',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'osc2brilliance', byte: 32, name: 'Osc 2 Brilliance', shortName: 'Brilliance',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc2limitwt', byte: 30, special: 'invBool', name: 'Osc 2 Limit Wavetable', shortName: 'Limit WT',
    container: 'ctrl-dd-osc2', control: 'toggle', min: 0, max: 1, defaultVal: 1,
    skipInitDefault: true, hint: 'Band-limit wavetable playback (byte 0 = On, 1 = Off)',
  },
  {
    key: 'osc2samplebank', byte: 31, name: 'Osc 2 Sample Bank (SL)', shortName: 'Sample Bank',
    container: 'ctrl-dd-osc2', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => SAMPLE_BANKS[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'osc2synctoosc3', byte: 49, name: 'Osc 2 Sync to Osc 3', shortName: 'Sync → Osc 3',
    container: 'ctrl-dd-osc2', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    skipInitDefault: true, hint: 'Hard-sync Oscillator 2 to Oscillator 3',
  },

  // Oscillator 3 Full (ctrl-dd-osc3, 12 params)
  {
    key: 'osc3shape', byte: 40, name: 'Osc 3 Shape', shortName: 'Shape',
    container: 'ctrl-dd-osc3', control: 'segmented', min: 0, max: 4, defaultVal: 0,
    options: OSC3_SHAPES, skipInitDefault: true,
  },
  {
    key: 'osc3octave', byte: 33, special: 'octave', name: 'Osc 3 Octave', shortName: 'Octave',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 8, defaultVal: 3,
    formatValue: (v) => OSCILLATOR_OCTAVES[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'osc3semitone', byte: 34, name: 'Osc 3 Semitone', shortName: 'Semitone',
    container: 'ctrl-dd-osc3', control: 'slider', min: 52, max: 76, defaultVal: 64, bipolar: true,
    formatValue: formatSemitone, skipInitDefault: true,
  },
  {
    key: 'osc3detune', byte: 35, name: 'Osc 3 Detune', shortName: 'Detune',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'osc3pulsewidth', byte: 41, name: 'Osc 3 Pulsewidth', shortName: 'Pulsewidth',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'osc3pwmsource', byte: 42, name: 'Osc 3 PWM Source', shortName: 'PWM Source',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'osc3pwmamount', byte: 43, name: 'Osc 3 PWM Amount', shortName: 'PWM Amount',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'osc3fmsource', byte: 38, name: 'Osc 3 FM Source', shortName: 'FM Source',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: formatFmSource, skipInitDefault: true,
  },
  {
    key: 'osc3fmamount', byte: 39, name: 'Osc 3 FM Amount', shortName: 'FM Amount',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc3bendrange', byte: 36, name: 'Osc 3 Bend Range', shortName: 'Bend Range',
    container: 'ctrl-dd-osc3', control: 'slider', min: 40, max: 88, defaultVal: 66, bipolar: true,
    formatValue: formatSemitone, skipInitDefault: true,
  },
  {
    key: 'osc3keytrack', byte: 37, name: 'Osc 3 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 96, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },
  {
    key: 'osc3brilliance', byte: 48, name: 'Osc 3 Brilliance', shortName: 'Brilliance',
    container: 'ctrl-dd-osc3', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },

  // Mixer Balances, Ring Mod, Glide Mode, Allocation & Category (ctrl-dd-mix, 11 params)
  {
    key: 'osc1balance', byte: 62, name: 'Osc 1 Filter Balance', shortName: 'Osc 1 Bal (F1/F2)',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0, bipolar: true,
    formatValue: formatFilterBalance, skipInitDefault: true,
  },
  {
    key: 'osc2balance', byte: 64, name: 'Osc 2 Filter Balance', shortName: 'Osc 2 Bal (F1/F2)',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0, bipolar: true,
    formatValue: formatFilterBalance, skipInitDefault: true,
  },
  {
    key: 'osc3level', byte: 65, name: 'Osc 3 Level', shortName: 'Osc 3 Level',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'osc3balance', byte: 66, name: 'Osc 3 Filter Balance', shortName: 'Osc 3 Bal (F1/F2)',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0, bipolar: true,
    formatValue: formatFilterBalance, skipInitDefault: true,
  },
  {
    key: 'noisebalance', byte: 68, name: 'Noise Filter Balance', shortName: 'Noise Bal (F1/F2)',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0, bipolar: true,
    formatValue: formatFilterBalance, skipInitDefault: true,
  },
  {
    key: 'noisecolour', byte: 69, name: 'Noise Colour', shortName: 'Noise Colour',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'ringmodlevel', byte: 71, name: 'Ring Mod Level', shortName: 'RingMod Level',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true, hint: 'Ring modulation of Osc 1 × Osc 2',
  },
  {
    key: 'ringmodbalance', byte: 72, name: 'Ring Mod Filter Balance', shortName: 'RingMod Bal (F1/F2)',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 127, defaultVal: 0, bipolar: true,
    formatValue: formatFilterBalance, skipInitDefault: true,
  },
  {
    key: 'oscglidemode', byte: 56, name: 'Glide Mode', shortName: 'Glide Mode',
    container: 'ctrl-dd-mix', control: 'segmented', min: 0, max: 3, defaultVal: 0,
    options: GLIDE_MODES, skipInitDefault: true,
  },
  {
    key: 'oscallocation', byte: 58, special: 'alloc', name: 'Voice Allocation', shortName: 'Allocation',
    container: 'ctrl-dd-mix', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: ALLOC_MODES, skipInitDefault: true,
  },
  {
    key: 'category', byte: 379, name: 'Patch Category', shortName: 'Category',
    container: 'ctrl-dd-mix', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => CATEGORIES[v] || String(v), skipInitDefault: true,
  },

  // ================= DEEP DIVE TAB 2: FILTERS & AMP =================
  // Filter 1 Extras (ctrl-dd-filter1, 8 params)
  {
    key: 'filter1drivecurve', byte: 82, name: 'Filter 1 Drive Curve', shortName: 'Drive Curve',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => DRIVE_CURVES[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'filter1keytrack', byte: 86, name: 'Filter 1 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },
  {
    key: 'filter1envvelocity', byte: 88, name: 'Filter 1 Env Velocity', shortName: 'Env Velocity',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'filter1fmsource', byte: 91, name: 'Filter 1 FM Source', shortName: 'FM Source',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: formatFmSource, skipInitDefault: true,
  },
  {
    key: 'filter1fmamount', byte: 92, name: 'Filter 1 FM Amount', shortName: 'FM Amount',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'filter1pan', byte: 93, name: 'Filter 1 Pan', shortName: 'Pan',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatPan, skipInitDefault: true,
  },
  {
    key: 'filter1pansource', byte: 94, name: 'Filter 1 Pan Mod Source', shortName: 'Pan Mod Src',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'filter1panamount', byte: 95, name: 'Filter 1 Pan Mod Amount', shortName: 'Pan Mod Amt',
    container: 'ctrl-dd-filter1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },

  // Filter 2 Complete (ctrl-dd-filter2, 15 params)
  {
    key: 'filter2type', byte: 97, name: 'Filter 2 Type', shortName: 'Filter 2 Type',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: (v) => FILTER_TYPES[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'filter2cutoff', byte: 98, name: 'Filter 2 Cutoff', shortName: 'Cutoff',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 127,
    skipInitDefault: true,
  },
  {
    key: 'filter2resonance', byte: 100, name: 'Filter 2 Resonance', shortName: 'Resonance',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'filter2drive', byte: 101, name: 'Filter 2 Drive', shortName: 'Drive',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'filter2drivecurve', byte: 102, name: 'Filter 2 Drive Curve', shortName: 'Drive Curve',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 12, defaultVal: 0,
    formatValue: (v) => DRIVE_CURVES[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'filter2keytrack', byte: 106, name: 'Filter 2 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },
  {
    key: 'filter2envamount', byte: 107, name: 'Filter 2 Env Amount', shortName: 'Env Amt',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'filter2envvelocity', byte: 108, name: 'Filter 2 Env Velocity', shortName: 'Env Velocity',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'filter2modsource', byte: 109, name: 'Filter 2 Mod Source', shortName: 'Mod Source',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'filter2modamount', byte: 110, name: 'Filter 2 Mod Amount', shortName: 'Mod Amount',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'filter2fmsource', byte: 111, name: 'Filter 2 FM Source', shortName: 'FM Source',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 11, defaultVal: 0,
    formatValue: formatFmSource, skipInitDefault: true,
  },
  {
    key: 'filter2fmamount', byte: 112, name: 'Filter 2 FM Amount', shortName: 'FM Amount',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'filter2pan', byte: 113, name: 'Filter 2 Pan', shortName: 'Pan',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatPan, skipInitDefault: true,
  },
  {
    key: 'filter2pansource', byte: 114, name: 'Filter 2 Pan Mod Source', shortName: 'Pan Mod Src',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'filter2panamount', byte: 115, name: 'Filter 2 Pan Mod Amount', shortName: 'Pan Mod Amt',
    container: 'ctrl-dd-filter2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },

  // Routing & Amp Extras (ctrl-dd-routing, 4 params)
  {
    key: 'filterrouting', byte: 117, name: 'Filter Routing', shortName: 'Filter Routing',
    container: 'ctrl-dd-routing', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: FILTER_ROUTINGS, skipInitDefault: true,
  },
  {
    key: 'amplifiervelocity', byte: 122, name: 'Amplifier Velocity', shortName: 'Amp Velocity',
    container: 'ctrl-dd-routing', control: 'slider', min: 0, max: 127, defaultVal: 114, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'amplifiermodsource', byte: 123, name: 'Amplifier Mod Source', shortName: 'Amp Mod Src',
    container: 'ctrl-dd-routing', control: 'slider', min: 0, max: 30, defaultVal: 0,
    formatValue: formatModSource, skipInitDefault: true,
  },
  {
    key: 'amplifiermodamount', byte: 124, name: 'Amplifier Mod Amount', shortName: 'Amp Mod Amt',
    container: 'ctrl-dd-routing', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },

  // ================= DEEP DIVE TAB 3: LFOS (1–3) =================
  // LFO 1 Advanced (ctrl-dd-lfo1, 5 params)
  {
    key: 'lfo1sync', byte: 163, name: 'LFO 1 Sync (Key Retrig)', shortName: 'Key Sync',
    container: 'ctrl-dd-lfo1', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo1startphase', byte: 165, name: 'LFO 1 Start Phase', shortName: 'Start Phase',
    container: 'ctrl-dd-lfo1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    formatValue: formatStartPhase, skipInitDefault: true,
  },
  {
    key: 'lfo1delay', byte: 166, name: 'LFO 1 Delay', shortName: 'Delay',
    container: 'ctrl-dd-lfo1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo1fade', byte: 167, name: 'LFO 1 Fade', shortName: 'Fade',
    container: 'ctrl-dd-lfo1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'lfo1keytrack', byte: 170, name: 'LFO 1 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-lfo1', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },

  // LFO 2 Complete (ctrl-dd-lfo2, 8 params / 7 rows)
  {
    key: 'lfo2shape', byte: 172, name: 'LFO 2 Shape', shortName: 'Shape',
    container: 'ctrl-dd-lfo2', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: LFO_SHAPES, skipInitDefault: true,
  },
  {
    key: 'lfo2clocked', byte: 176, name: 'LFO 2 Clocked', shortName: 'Clocked',
    container: 'ctrl-dd-lfo2', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    inlineWithSlider: true, skipInitDefault: true,
    hint: 'Sync LFO 2 speed to tempo divisions',
  },
  {
    key: 'lfo2speed', byte: 173, name: 'LFO 2 Speed', shortName: 'Speed',
    container: 'ctrl-dd-lfo2', control: 'slider', min: 0, max: 127, defaultVal: 40,
    inlineToggleId: 'lfo2clocked', skipInitDefault: true,
  },
  {
    key: 'lfo2sync', byte: 175, name: 'LFO 2 Sync (Key Retrig)', shortName: 'Key Sync',
    container: 'ctrl-dd-lfo2', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo2startphase', byte: 177, name: 'LFO 2 Start Phase', shortName: 'Start Phase',
    container: 'ctrl-dd-lfo2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    formatValue: formatStartPhase, skipInitDefault: true,
  },
  {
    key: 'lfo2delay', byte: 178, name: 'LFO 2 Delay', shortName: 'Delay',
    container: 'ctrl-dd-lfo2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo2fade', byte: 179, name: 'LFO 2 Fade', shortName: 'Fade',
    container: 'ctrl-dd-lfo2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'lfo2keytrack', byte: 182, name: 'LFO 2 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-lfo2', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },

  // LFO 3 Complete (ctrl-dd-lfo3, 8 params / 7 rows)
  {
    key: 'lfo3shape', byte: 184, name: 'LFO 3 Shape', shortName: 'Shape',
    container: 'ctrl-dd-lfo3', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: LFO_SHAPES, skipInitDefault: true,
  },
  {
    key: 'lfo3clocked', byte: 188, name: 'LFO 3 Clocked', shortName: 'Clocked',
    container: 'ctrl-dd-lfo3', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    inlineWithSlider: true, skipInitDefault: true,
    hint: 'Sync LFO 3 speed to tempo divisions',
  },
  {
    key: 'lfo3speed', byte: 185, name: 'LFO 3 Speed', shortName: 'Speed',
    container: 'ctrl-dd-lfo3', control: 'slider', min: 0, max: 127, defaultVal: 30,
    inlineToggleId: 'lfo3clocked', skipInitDefault: true,
  },
  {
    key: 'lfo3sync', byte: 187, name: 'LFO 3 Sync (Key Retrig)', shortName: 'Key Sync',
    container: 'ctrl-dd-lfo3', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo3startphase', byte: 189, name: 'LFO 3 Start Phase', shortName: 'Start Phase',
    container: 'ctrl-dd-lfo3', control: 'slider', min: 0, max: 127, defaultVal: 0,
    formatValue: formatStartPhase, skipInitDefault: true,
  },
  {
    key: 'lfo3delay', byte: 190, name: 'LFO 3 Delay', shortName: 'Delay',
    container: 'ctrl-dd-lfo3', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'lfo3fade', byte: 191, name: 'LFO 3 Fade', shortName: 'Fade',
    container: 'ctrl-dd-lfo3', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatSigned64, skipInitDefault: true,
  },
  {
    key: 'lfo3keytrack', byte: 194, name: 'LFO 3 Keytrack', shortName: 'Keytrack',
    container: 'ctrl-dd-lfo3', control: 'slider', min: 0, max: 127, defaultVal: 64, bipolar: true,
    formatValue: formatKeytrack, skipInitDefault: true,
  },

  // ================= DEEP DIVE TAB 4: ENVELOPES (1–4) =================
  // Env 1 Advanced (ctrl-dd-env1, 5 params)
  {
    key: 'envelope1mode', byte: 196, special: 'envMode', name: 'Filter Env Mode', shortName: 'Mode',
    container: 'ctrl-dd-env1', control: 'segmented', min: 0, max: 4, defaultVal: 0,
    options: ENVELOPE_TYPES, skipInitDefault: true,
  },
  {
    key: 'envelope1trigger', byte: 196, special: 'envTrig', name: 'Filter Env Trigger', shortName: 'Trigger',
    container: 'ctrl-dd-env1', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: ENV_TRIGGER_MODES, skipInitDefault: true,
  },
  {
    key: 'envelope1attacklevel', byte: 200, name: 'Filter Env Attack Level', shortName: 'Attack Level',
    container: 'ctrl-dd-env1', control: 'slider', min: 0, max: 127, defaultVal: 127,
    skipInitDefault: true,
  },
  {
    key: 'envelope1decay2', byte: 203, name: 'Filter Env Decay 2', shortName: 'Decay 2',
    container: 'ctrl-dd-env1', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'envelope1sustain2', byte: 204, name: 'Filter Env Sustain 2', shortName: 'Sustain 2',
    container: 'ctrl-dd-env1', control: 'slider', min: 0, max: 127, defaultVal: 127,
    skipInitDefault: true,
  },

  // Env 2 Advanced (ctrl-dd-env2, 5 params)
  {
    key: 'envelope2mode', byte: 208, special: 'envMode', name: 'Amp Env Mode', shortName: 'Mode',
    container: 'ctrl-dd-env2', control: 'segmented', min: 0, max: 4, defaultVal: 0,
    options: ENVELOPE_TYPES, skipInitDefault: true,
  },
  {
    key: 'envelope2trigger', byte: 208, special: 'envTrig', name: 'Amp Env Trigger', shortName: 'Trigger',
    container: 'ctrl-dd-env2', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: ENV_TRIGGER_MODES, skipInitDefault: true,
  },
  {
    key: 'envelope2attacklevel', byte: 212, name: 'Amp Env Attack Level', shortName: 'Attack Level',
    container: 'ctrl-dd-env2', control: 'slider', min: 0, max: 127, defaultVal: 127,
    skipInitDefault: true,
  },
  {
    key: 'envelope2decay2', byte: 215, name: 'Amp Env Decay 2', shortName: 'Decay 2',
    container: 'ctrl-dd-env2', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'envelope2sustain2', byte: 216, name: 'Amp Env Sustain 2', shortName: 'Sustain 2',
    container: 'ctrl-dd-env2', control: 'slider', min: 0, max: 127, defaultVal: 127,
    skipInitDefault: true,
  },

  // Env 3 Complete (ctrl-dd-env3, 9 params)
  {
    key: 'envelope3mode', byte: 220, special: 'envMode', name: 'Env 3 Mode', shortName: 'Mode',
    container: 'ctrl-dd-env3', control: 'segmented', min: 0, max: 4, defaultVal: 0,
    options: ENVELOPE_TYPES, skipInitDefault: true,
  },
  {
    key: 'envelope3trigger', byte: 220, special: 'envTrig', name: 'Env 3 Trigger', shortName: 'Trigger',
    container: 'ctrl-dd-env3', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: ENV_TRIGGER_MODES, skipInitDefault: true,
  },
  {
    key: 'envelope3attack', byte: 223, name: 'Env 3 Attack', shortName: 'Attack',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'envelope3attacklevel', byte: 224, name: 'Env 3 Attack Level', shortName: 'Attack Level',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope3decay', byte: 225, name: 'Env 3 Decay', shortName: 'Decay',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope3sustain', byte: 226, name: 'Env 3 Sustain', shortName: 'Sustain',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope3decay2', byte: 227, name: 'Env 3 Decay 2', shortName: 'Decay 2',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope3sustain2', byte: 228, name: 'Env 3 Sustain 2', shortName: 'Sustain 2',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope3release', byte: 229, name: 'Env 3 Release', shortName: 'Release',
    container: 'ctrl-dd-env3', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },

  // Env 4 Complete (ctrl-dd-env4, 9 params)
  {
    key: 'envelope4mode', byte: 232, special: 'envMode', name: 'Env 4 Mode', shortName: 'Mode',
    container: 'ctrl-dd-env4', control: 'segmented', min: 0, max: 4, defaultVal: 0,
    options: ENVELOPE_TYPES, skipInitDefault: true,
  },
  {
    key: 'envelope4trigger', byte: 232, special: 'envTrig', name: 'Env 4 Trigger', shortName: 'Trigger',
    container: 'ctrl-dd-env4', control: 'segmented', min: 0, max: 1, defaultVal: 0,
    options: ENV_TRIGGER_MODES, skipInitDefault: true,
  },
  {
    key: 'envelope4attack', byte: 235, name: 'Env 4 Attack', shortName: 'Attack',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'envelope4attacklevel', byte: 236, name: 'Env 4 Attack Level', shortName: 'Attack Level',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope4decay', byte: 237, name: 'Env 4 Decay', shortName: 'Decay',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope4sustain', byte: 238, name: 'Env 4 Sustain', shortName: 'Sustain',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope4decay2', byte: 239, name: 'Env 4 Decay 2', shortName: 'Decay 2',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope4sustain2', byte: 240, name: 'Env 4 Sustain 2', shortName: 'Sustain 2',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },
  {
    key: 'envelope4release', byte: 241, name: 'Env 4 Release', shortName: 'Release',
    container: 'ctrl-dd-env4', control: 'slider', min: 0, max: 127, defaultVal: 64,
    skipInitDefault: true,
  },

  // ================= DEEP DIVE TAB 6: ARPEGGIATOR GLOBAL (12 params) =================
  {
    key: 'arpeggiatormode', byte: 311, name: 'Arpeggiator Mode', shortName: 'Mode',
    container: 'ctrl-dd-arp', control: 'segmented', min: 0, max: 3, defaultVal: 0,
    options: ARP_MODES, skipInitDefault: true,
  },
  {
    key: 'arpeggiatorpattern', byte: 312, name: 'Arpeggiator Pattern', shortName: 'Pattern',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 16, defaultVal: 0,
    formatValue: formatArpPattern, skipInitDefault: true,
  },
  {
    key: 'arpeggiatorclock', byte: 314, name: 'Arpeggiator Clock', shortName: 'Clock',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 42, defaultVal: 8,
    formatValue: (v) => ARP_SPEEDS[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'arpeggiatorlength', byte: 315, name: 'Arpeggiator Note Length', shortName: 'Length',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 43, defaultVal: 5,
    formatValue: (v) => ARP_LENGTHS[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'arpeggiatoroctave', byte: 316, name: 'Arpeggiator Octave Range', shortName: 'Octaves',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 9, defaultVal: 0,
    formatValue: (v) => `${v + 1} Oct`, skipInitDefault: true,
  },
  {
    key: 'arpeggiatordirection', byte: 317, name: 'Arpeggiator Direction', shortName: 'Direction',
    container: 'ctrl-dd-arp', control: 'segmented', min: 0, max: 3, defaultVal: 0,
    options: ARP_DIRECTIONS, skipInitDefault: true,
  },
  {
    key: 'arpeggiatorsortorder', byte: 318, name: 'Arpeggiator Sort Order', shortName: 'Sort Order',
    container: 'ctrl-dd-arp', control: 'segmented', min: 0, max: 5, defaultVal: 0,
    options: ARP_SORT_ORDERS, skipInitDefault: true,
  },
  {
    key: 'arpeggiatorvelocitymode', byte: 319, name: 'Arpeggiator Velocity Mode', shortName: 'Velocity',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 6, defaultVal: 1,
    formatValue: (v) => ARP_VEL_MODES[v] || String(v), skipInitDefault: true,
  },
  {
    key: 'arpeggiatortimingfactor', byte: 320, name: 'Arpeggiator Timing Factor', shortName: 'Timing / Swing',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 127, defaultVal: 12,
    skipInitDefault: true,
  },
  {
    key: 'arpeggiatorpatternreset', byte: 322, name: 'Arpeggiator Pattern Reset', shortName: 'Pattern Reset',
    container: 'ctrl-dd-arp', control: 'toggle', min: 0, max: 1, defaultVal: 0,
    skipInitDefault: true,
  },
  {
    key: 'arpeggiatorpatternlength', byte: 323, name: 'Arpeggiator Pattern Length', shortName: 'Pattern Steps',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 15, defaultVal: 15,
    formatValue: (v) => `${v + 1} steps`, skipInitDefault: true,
  },
  {
    key: 'arpeggiatortempo', byte: 326, name: 'Arpeggiator Tempo', shortName: 'Tempo',
    container: 'ctrl-dd-arp', control: 'slider', min: 0, max: 127, defaultVal: 55,
    formatValue: formatArpTempo, skipInitDefault: true,
  },
];

export const FX_SUB_PARAMS = PARAMETERS.filter((p) => p.fxSlot);

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));
export const PARAMS_BY_BYTE = new Map();
for (const p of PARAMETERS) {
  if (!PARAMS_BY_BYTE.has(p.byte)) PARAMS_BY_BYTE.set(p.byte, []);
  PARAMS_BY_BYTE.get(p.byte).push(p);
}

export function clampParam(param, val) {
  const n = Number.isFinite(Number(val)) ? Math.round(Number(val)) : param.defaultVal;
  return Math.max(param.min, Math.min(param.max, n));
}

export function formatSlotCode(bank, patchNum) {
  const b = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const n = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return `${BANK_LETTERS[b]}${String(n + 1).padStart(3, '0')}`;
}

export function normalizeHardwareName(str) {
  const raw = String(str ?? '');
  let out = '';
  for (let i = 0; i < 16; i++) {
    const ch = i < raw.length ? raw.charCodeAt(i) : 0x20;
    out += String.fromCharCode(ch >= 0x20 && ch <= 0x7e ? ch : 0x20);
  }
  return out;
}

export function writeNameToBytes(bytes, nameStr) {
  const padded = normalizeHardwareName(nameStr);
  for (let i = 0; i < 16; i++) {
    bytes[363 + i] = padded.charCodeAt(i);
  }
}

export function readNameFromBytes(bytes) {
  let s = '';
  for (let i = 0; i < 16; i++) {
    const c = (bytes[363 + i] ?? 0x20) & 0x7f;
    s += String.fromCharCode(c >= 0x20 && c <= 0x7e ? c : 0x20);
  }
  return s.trim();
}

export function getParamValue(patch, param) {
  const bytes = patch?.bytes;
  if (!bytes) return param.defaultVal;
  const raw = bytes[param.byte] ?? 0;
  if (param.special === 'octave') {
    return Math.max(0, Math.min(8, Math.round((raw - 16) / 12)));
  }
  if (param.special === 'alloc') {
    return raw & 0x01;
  }
  if (param.special === 'unisono') {
    return Math.max(0, Math.min(5, (raw >> 4) & 0x07));
  }
  if (param.special === 'clkLen') {
    return raw > 29 ? 0 : raw;
  }
  if (param.special === 'invBool') {
    return raw ? 0 : 1;
  }
  if (param.special === 'envMode') {
    return Math.max(0, Math.min(4, raw & 0x07));
  }
  if (param.special === 'envTrig') {
    return (raw >> 5) & 0x01;
  }
  return clampParam(param, raw);
}

export function setParamValue(patch, param, val) {
  if (!patch?.bytes) return 0;
  const clamped = clampParam(param, val);
  if (param.special === 'octave') {
    patch.bytes[param.byte] = (16 + clamped * 12) & 0x7f;
  } else if (param.special === 'alloc') {
    const cur = patch.bytes[param.byte] ?? 0;
    patch.bytes[param.byte] = (cur & 0x70) | (clamped & 0x01);
  } else if (param.special === 'unisono') {
    const cur = patch.bytes[param.byte] ?? 0;
    patch.bytes[param.byte] = ((clamped & 0x07) << 4) | (cur & 0x01);
  } else if (param.special === 'invBool') {
    patch.bytes[param.byte] = clamped ? 0 : 1;
  } else if (param.special === 'envMode') {
    const cur = patch.bytes[param.byte] ?? 0;
    patch.bytes[param.byte] = (cur & 0x20) | (clamped & 0x07);
  } else if (param.special === 'envTrig') {
    const cur = patch.bytes[param.byte] ?? 0;
    patch.bytes[param.byte] = ((clamped & 0x01) << 5) | (cur & 0x07);
  } else {
    patch.bytes[param.byte] = clamped & 0x7f;
  }
  return clamped;
}

// ---- Mod Matrix (16 slots, bytes 261..308) ----
export const MOD_MATRIX_SLOTS = 16;
export function getModSlot(patch, slotIndex) {
  const base = 261 + slotIndex * 3;
  const b = patch?.bytes || [];
  return {
    source: Math.min(30, b[base] ?? 0),
    destination: Math.min(55, b[base + 1] ?? 0),
    amount: Math.min(127, b[base + 2] ?? 64),
  };
}
export function setModSlotField(patch, slotIndex, field, value) {
  const base = 261 + slotIndex * 3;
  if (field === 'source') {
    const v = Math.max(0, Math.min(30, Math.round(Number(value) || 0)));
    patch.bytes[base] = v;
    return { byteIndex: base, value: v };
  }
  if (field === 'destination') {
    const v = Math.max(0, Math.min(55, Math.round(Number(value) || 0)));
    patch.bytes[base + 1] = v;
    return { byteIndex: base + 1, value: v };
  }
  const v = Math.max(0, Math.min(127, Math.round(Number(value) || 64)));
  patch.bytes[base + 2] = v;
  return { byteIndex: base + 2, value: v };
}

// ---- Modifiers (4 slots, bytes 245..260) ----
export const MODIFIER_COUNT = 4;
export function getModifier(patch, modIndex) {
  const base = 245 + modIndex * 4;
  const b = patch?.bytes || [];
  return {
    sourceA: Math.min(30, b[base] ?? 0),
    sourceB: Math.min(30, b[base + 1] ?? 0),
    operation: Math.min(7, b[base + 2] ?? 0),
    constant: Math.min(127, b[base + 3] ?? 64),
  };
}
export function setModifierField(patch, modIndex, field, value) {
  const base = 245 + modIndex * 4;
  if (field === 'sourceA') {
    const v = Math.max(0, Math.min(30, Math.round(Number(value) || 0)));
    patch.bytes[base] = v;
    return { byteIndex: base, value: v };
  }
  if (field === 'sourceB') {
    const v = Math.max(0, Math.min(30, Math.round(Number(value) || 0)));
    patch.bytes[base + 1] = v;
    return { byteIndex: base + 1, value: v };
  }
  if (field === 'operation') {
    const v = Math.max(0, Math.min(7, Math.round(Number(value) || 0)));
    patch.bytes[base + 2] = v;
    return { byteIndex: base + 2, value: v };
  }
  const v = Math.max(0, Math.min(127, Math.round(Number(value) || 64)));
  patch.bytes[base + 3] = v;
  return { byteIndex: base + 3, value: v };
}

// ---- Arpeggiator 16-Step User Pattern (bytes 327..342 & 343..358) ----
export const ARP_STEP_COUNT = 16;
export function getArpStep(patch, stepIndex) {
  const b = patch?.bytes || [];
  const b1 = b[327 + stepIndex] ?? 4;
  const b2 = b[343 + stepIndex] ?? 68;
  return {
    step: (b1 >> 4) & 0x07,
    glide: (b1 >> 3) & 0x01,
    accent: b1 & 0x07,
    length: (b2 >> 4) & 0x07,
    timing: b2 & 0x07,
  };
}
export function setArpStepField(patch, stepIndex, field, value) {
  const cur = getArpStep(patch, stepIndex);
  const v = Math.round(Number(value) || 0);
  if (field === 'step' || field === 'glide' || field === 'accent') {
    const next = {
      ...cur,
      [field]: field === 'glide' ? (v ? 1 : 0) : Math.max(0, Math.min(7, v)),
    };
    const byteIndex = 327 + stepIndex;
    patch.bytes[byteIndex] = ((next.step & 0x07) << 4) | ((next.glide & 0x01) << 3) | (next.accent & 0x07);
    return { byteIndex, value: next[field] };
  }
  const next = {
    ...cur,
    [field]: Math.max(0, Math.min(7, v)),
  };
  const byteIndex = 343 + stepIndex;
  patch.bytes[byteIndex] = ((next.length & 0x07) << 4) | (next.timing & 0x07);
  return { byteIndex, value: next[field] };
}

const FACTORY_INIT_BYTES = [
  [1, 64], [2, 64], [3, 64], [4, 66], [5, 96],
  [17, 64], [18, 64], [19, 64], [20, 66], [21, 96], [25, 127], [27, 64],
  [33, 52], [34, 64], [35, 64], [36, 66], [37, 96], [40, 0], [41, 64], [43, 64],
  [59, 32],
  [69, 64],
  [86, 64], [88, 64], [93, 64], [95, 64],
  [98, 127], [106, 64], [107, 64], [108, 64], [110, 64], [113, 64], [115, 64],
  [122, 114], [124, 64],
  // FX 1 & FX 2 sub-parameter defaults so switching FX types immediately sounds right
  [130, 20], [131, 64], [132, 64], [134, 127], [135, 127], [136, 127],
  [137, 127], [138, 127], [139, 127], [140, 29], [141, 127], [142, 127], [143, 127],
  [146, 53], [147, 64], [148, 100], [150, 64], [151, 100], [153, 100],
  [154, 110], [156, 15], [157, 64], [158, 127], [159, 127],
  // LFO 1-3 fades, keytracks & speeds
  [167, 64], [170, 64], [173, 40], [179, 64], [182, 64], [185, 30], [191, 64], [194, 64],
  // Env 1 & Env 2 attack levels and sustain2
  [200, 127], [204, 127], [212, 127], [216, 127],
  // Modifiers 1-4 neutral constants
  [248, 64], [252, 64], [256, 64], [260, 64],
  // Arpeggiator neutral defaults (mode byte 311 stays 0 = Off)
  [314, 8], [315, 5], [319, 1], [320, 12], [323, 15], [326, 55],
];

function applyFactoryInitBase(bytes) {
  for (const [idx, val] of FACTORY_INIT_BYTES) {
    bytes[idx] = val;
  }
  // Env 3 & Env 4 neutral levels/times
  for (let i = 224; i <= 229; i++) bytes[i] = 64;
  for (let i = 236; i <= 241; i++) bytes[i] = 64;
  // All 16 Mod Matrix slots null (source=0, dest=0, amount=64)
  for (let i = 263; i <= 308; i += 3) bytes[i] = 64;
  // Arp 16-step pattern neutral steps/timings
  for (let i = 327; i <= 342; i++) bytes[i] = 4;
  for (let i = 343; i <= 358; i++) bytes[i] = 68;
}

export function createInitPatch(preset = 'saw') {
  const bytes = new Array(DATA_LENGTH).fill(0);
  applyFactoryInitBase(bytes);

  const patch = { bytes, name: 'Init Saw' };

  // Seed all core defaults without clobbering shared-byte factory FX sub-param bytes
  for (const p of PARAMETERS) {
    if (!p.skipInitDefault) setParamValue(patch, p, p.defaultVal);
  }

  if (preset === 'wavetable') {
    patch.name = 'Init Wavetable';
    bytes[379] = 7; // Lead
    setParamValue(patch, PARAM_BY_KEY.get('osc1shape'), 7); // Resonant
    setParamValue(patch, PARAM_BY_KEY.get('osc1pulsewidth'), 42);
    setParamValue(patch, PARAM_BY_KEY.get('osc1pwmamount'), 82); // +18 LFO1 -> WT scan
    setParamValue(patch, PARAM_BY_KEY.get('osc2shape'), 12); // Pul-Sweep
    setParamValue(patch, PARAM_BY_KEY.get('osc2pulsewidth'), 64);
    setParamValue(patch, PARAM_BY_KEY.get('osc2detune'), 71);
    setParamValue(patch, PARAM_BY_KEY.get('osc2level'), 85);
    setParamValue(patch, PARAM_BY_KEY.get('filter1type'), 11); // PPG LP
    setParamValue(patch, PARAM_BY_KEY.get('filter1cutoff'), 92);
    setParamValue(patch, PARAM_BY_KEY.get('filter1resonance'), 34);
    setParamValue(patch, PARAM_BY_KEY.get('filter1modamount'), 78);
    setParamValue(patch, PARAM_BY_KEY.get('effect1type'), 1); // Chorus
    setParamValue(patch, PARAM_BY_KEY.get('effect1mix'), 38);
    setParamValue(patch, PARAM_BY_KEY.get('effect2type'), 6); // Delay
    setParamValue(patch, PARAM_BY_KEY.get('effect2mix'), 28);
  } else if (preset === 'pad') {
    patch.name = 'Init Pad';
    bytes[379] = 9; // Pad
    setParamValue(patch, PARAM_BY_KEY.get('osc1shape'), 22); // SquareSaw
    setParamValue(patch, PARAM_BY_KEY.get('osc1pulsewidth'), 48);
    setParamValue(patch, PARAM_BY_KEY.get('osc2shape'), 1); // Pulse
    setParamValue(patch, PARAM_BY_KEY.get('osc2octave'), 3); // 16'
    setParamValue(patch, PARAM_BY_KEY.get('osc2detune'), 74);
    setParamValue(patch, PARAM_BY_KEY.get('osc2level'), 96);
    setParamValue(patch, PARAM_BY_KEY.get('filter1type'), 1); // LP 24dB
    setParamValue(patch, PARAM_BY_KEY.get('filter1cutoff'), 68);
    setParamValue(patch, PARAM_BY_KEY.get('filter1resonance'), 24);
    setParamValue(patch, PARAM_BY_KEY.get('filter1envamount'), 78);
    setParamValue(patch, PARAM_BY_KEY.get('envelope1attack'), 42);
    setParamValue(patch, PARAM_BY_KEY.get('envelope1decay'), 74);
    setParamValue(patch, PARAM_BY_KEY.get('envelope1sustain'), 72);
    setParamValue(patch, PARAM_BY_KEY.get('envelope1release'), 78);
    setParamValue(patch, PARAM_BY_KEY.get('envelope2attack'), 48);
    setParamValue(patch, PARAM_BY_KEY.get('envelope2decay'), 68);
    setParamValue(patch, PARAM_BY_KEY.get('envelope2sustain'), 112);
    setParamValue(patch, PARAM_BY_KEY.get('envelope2release'), 76);
    setParamValue(patch, PARAM_BY_KEY.get('effect1type'), 1); // Chorus
    setParamValue(patch, PARAM_BY_KEY.get('effect1mix'), 58);
    setParamValue(patch, PARAM_BY_KEY.get('effect2type'), 8); // Reverb
    setParamValue(patch, PARAM_BY_KEY.get('effect2mix'), 44);
  } else {
    patch.name = 'Init Saw';
    bytes[379] = 0; // Init
  }

  writeNameToBytes(patch.bytes, patch.name);
  return patch;
}

export function clonePatch(patch) {
  const bytes = new Array(DATA_LENGTH).fill(0);
  if (Array.isArray(patch?.bytes)) {
    for (let i = 0; i < DATA_LENGTH; i++) {
      bytes[i] = (Number(patch.bytes[i]) || 0) & 0x7f;
    }
  }
  const name = typeof patch?.name === 'string' ? patch.name.slice(0, 40) : readNameFromBytes(bytes);
  return { bytes, name };
}

export function encodeByteSysEx(patch, byteIndex, devId = BROADCAST_DEV_ID) {
  const idx = byteIndex & 0x3fff;
  const hh = (idx >> 7) & 0x7f;
  const pp = idx & 0x7f;
  const val = (patch.bytes[idx] ?? 0) & 0x7f;
  return new Uint8Array([
    0xf0, WALDORF_MFR_ID, BLOFELD_MODEL_ID, devId & 0x7f, CMD_SNDP, 0x00, hh, pp, val, 0xf7,
  ]);
}

export function encodeParamSysEx(patch, param, devId = BROADCAST_DEV_ID) {
  return encodeByteSysEx(patch, param.byte, devId);
}

export function decodeParamSysEx(bytes) {
  if (!bytes || bytes.length !== 10) return null;
  if (
    bytes[0] !== 0xf0 ||
    bytes[1] !== WALDORF_MFR_ID ||
    bytes[2] !== BLOFELD_MODEL_ID ||
    bytes[4] !== CMD_SNDP ||
    bytes[5] !== 0x00 ||
    bytes[9] !== 0xf7
  ) {
    return null;
  }
  const index = ((bytes[6] & 0x7f) << 7) | (bytes[7] & 0x7f);
  const rawVal = bytes[8] & 0x7f;
  return { devId: bytes[3] & 0x7f, index, rawVal };
}

export function computeChecksum(dataBytes) {
  let sum = 0;
  for (let i = 0; i < dataBytes.length; i++) {
    sum += dataBytes[i] & 0x7f;
  }
  return sum & 0x7f;
}

export function encodePatchSysEx(patch, bank = 0, patchNum = 0, { toEditBuffer = false, devId = BROADCAST_DEV_ID } = {}) {
  const out = new Uint8Array(SYSEX_LENGTH);
  out[0] = 0xf0;
  out[1] = WALDORF_MFR_ID;
  out[2] = BLOFELD_MODEL_ID;
  out[3] = devId & 0x7f;
  out[4] = CMD_SNDD;
  out[5] = toEditBuffer ? EDIT_BUFFER_BANK : Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  out[6] = toEditBuffer ? EDIT_BUFFER_NUM : Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));

  const payload = clonePatch(patch).bytes;
  writeNameToBytes(payload, patch.name || readNameFromBytes(payload) || 'Init');

  for (let i = 0; i < DATA_LENGTH; i++) {
    out[7 + i] = payload[i] & 0x7f;
  }
  out[390] = computeChecksum(out.subarray(7, 7 + DATA_LENGTH));
  out[391] = 0xf7;
  return out;
}

export function decodePatchSysEx(bytes) {
  if (!bytes || bytes.length !== SYSEX_LENGTH) return null;
  if (
    bytes[0] !== 0xf0 ||
    bytes[1] !== WALDORF_MFR_ID ||
    bytes[2] !== BLOFELD_MODEL_ID ||
    bytes[4] !== CMD_SNDD ||
    bytes[391] !== 0xf7
  ) {
    return null;
  }

  const bb = bytes[5] & 0x7f;
  const nn = bytes[6] & 0x7f;
  const isEditBuffer = bb === EDIT_BUFFER_BANK;
  const patchBytes = new Array(DATA_LENGTH);
  for (let i = 0; i < DATA_LENGTH; i++) {
    patchBytes[i] = bytes[7 + i] & 0x7f;
  }
  const rxChecksum = bytes[390] & 0x7f;
  const expectedChecksum = computeChecksum(patchBytes);
  const checksumOk = rxChecksum === 0x7f || rxChecksum === expectedChecksum;
  const name = readNameFromBytes(patchBytes);

  return {
    devId: bytes[3] & 0x7f,
    bank: isEditBuffer ? 0 : Math.min(NUM_BANKS - 1, bb),
    patchNum: Math.min(PATCHES_PER_BANK - 1, nn),
    isEditBuffer,
    checksumOk,
    patch: { bytes: patchBytes, name },
  };
}

export function encodeRequestPatch(bank, patchNum, devId = BROADCAST_DEV_ID) {
  return new Uint8Array([
    0xf0,
    WALDORF_MFR_ID,
    BLOFELD_MODEL_ID,
    devId & 0x7f,
    CMD_SNDR,
    Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0)),
    Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0)),
    0x00,
    0xf7,
  ]);
}

export function encodeRequestEditBuffer(devId = BROADCAST_DEV_ID) {
  return new Uint8Array([
    0xf0,
    WALDORF_MFR_ID,
    BLOFELD_MODEL_ID,
    devId & 0x7f,
    CMD_SNDR,
    EDIT_BUFFER_BANK,
    EDIT_BUFFER_NUM,
    0x00,
    0xf7,
  ]);
}

export function encodeBankAndProgramChange(channel, bank, patchNum) {
  const ch = ((Number(channel) || 1) - 1) & 0x0f;
  const bb = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const nn = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return [
    new Uint8Array([0xb0 | ch, 32, bb]),
    new Uint8Array([0xc0 | ch, nn]),
  ];
}

export function toHex(bytes, limit = Infinity) {
  const arr = Array.from(bytes);
  const shown = arr.slice(0, limit).map((b) => b.toString(16).toUpperCase().padStart(2, '0'));
  if (arr.length > limit) shown.push('…');
  return shown.join(' ');
}
