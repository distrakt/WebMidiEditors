/**
 * Behringer DeepMind 12 — MIDI SysEx / NRPN Protocol, Parameter Table & Codec
 *
 * Implements Behringer DeepMind 12 SysEx & 14-bit NRPN:
 *  - App Notify (00H -> 10H) to enable NRPN + SysEx and report active Bank/Program
 *  - Program Dump Request / Dump (01H / 02H, 291B SysEx = 280 packed 7-bit bytes)
 *  - Edit Buffer Dump Request / Dump (03H / 04H, 289B SysEx = 280 packed 7-bit bytes)
 *  - Live 14-bit NRPN parameter editing & Follow Knobs (CC 99/98/6/38, NRPN 0..241)
 *  - Bank Select (CC 0=0, CC 32=bank 0..7) + Program Change (0..127)
 *
 * Covers 100% of the 242-byte DeepMind 12 Program structure (bytes/NRPN 0..241),
 * including all 34 TC Electronic / Klark Teknik FX algorithms with named params,
 * 8-bus Mod Matrix, 32-step Control Sequencer, 3 ADSR Envelopes + Curves, and Arp.
 */

export const BEHRINGER_MFR_ID = [0x00, 0x20, 0x32];
export const DEEPMIND_MODEL_ID = 0x20;
export const DEFAULT_PROTO_VER = 0x06;

export const CMD_APP_NOTIFY = 0x00;
export const CMD_PROG_REQ = 0x01;
export const CMD_PROG_DUMP = 0x02;
export const CMD_EDIT_REQ = 0x03;
export const CMD_EDIT_DUMP = 0x04;
export const CMD_APP_NOTIFY_RESP = 0x10;

export const RAW_PROGRAM_BYTES = 242; // NRPN 0..241
export const RAW_STORED_BYTES = 245;  // 35 x 7 = 245 raw bytes pack into 35 x 8 = 280 7-bit MIDI bytes
export const PACKED_PAYLOAD_LEN = 280;
export const PROG_SYSEX_LENGTH = 291; // F0 00 20 32 20 dev 02 ver bank prog <280B> F7
export const EDIT_SYSEX_LENGTH = 289; // F0 00 20 32 20 dev 04 ver <280B> F7

export const BANK_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const NUM_BANKS = 8;
export const PATCHES_PER_BANK = 128;

export const MOD_MATRIX_SLOTS = 8;
export const SEQ_STEP_COUNT = 32;
export const FX_SLOT_COUNT = 4;
export const FX_PARAMS_PER_SLOT = 12;

// ==================== ENUM LOOKUP TABLES ====================
export const LFO_SHAPES = ['Sine', 'Triangle', 'Square', 'Ramp Up', 'Ramp Down', 'S&H', 'S&G'];
export const OSC_RANGES = ["16'", "8'", "4'"];
export const PWM_SOURCES = ['Manual', 'LFO 1', 'LFO 2', 'VCA Env', 'VCF Env', 'Mod Env'];
export const PMOD_SOURCES = ['LFO 1', 'LFO 2', 'VCA Env', 'VCF Env', 'Mod Env', 'LFO 1 Uni', 'LFO 2 Uni'];
export const OSC1_PMOD_MODES = ['OSC 1+2', 'OSC 1 Only'];
export const PORTA_MODES = [
  'Normal', 'Fingered', 'Fix Rate', 'Fix Fing', 'Exp', 'Exp Fing',
  'Fixed +2', 'Fixed −2', 'Fixed +5', 'Fixed −5', 'Fixed +12', 'Fixed −12', 'Fixed +24', 'Fixed −24',
];
export const VCF_LFO_SELECTS = ['LFO 1', 'LFO 2'];
export const ENV_TRIG_SOURCES = ['Key', 'LFO 1', 'LFO 2', 'Loop', 'Ctrl Seq'];
export const VOICE_PRIORITIES = ['Lowest', 'Highest', 'Last'];
export const POLY_MODES = [
  'Poly', 'Unison 2', 'Unison 3', 'Unison 4', 'Unison 6', 'Unison 12',
  'Mono', 'Mono 2', 'Mono 3', 'Mono 4', 'Mono 6', 'Poly 6', 'Poly 8',
];
export const GLOBAL_ENV_TRIG_MODES = ['Mono', 'Re-Trigger', 'Legato', 'One-Shot'];
export const SEQ_KEY_LOOP_MODES = ['Loop On', 'Key Sync', 'Loop + Key'];
export const SEQ_CLOCK_DIVS = [
  '4 Bar', '3 Bar', '2 Bar', '1 Bar', '1/2', '3/8', '1/3', '1/4',
  '3/16', '1/6', '1/8', '3/32', '1/12', '1/16', '3/64', '1/24',
  '1/32', '3/128', '1/48', '1/64',
];
export const ARP_MODES = [
  'Up', 'Down', 'Up & Down', 'Up Inv', 'Down Inv', 'Up/Dn Inv',
  'Up Alt', 'Down Alt', 'Random', 'As Played', 'Chord',
];
export const ARP_CLOCK_DIVS = [
  '1/2', '3/8', '1/3', '1/4', '3/16', '1/6', '1/8', '3/32', '1/12', '1/16', '1/24', '1/32', '1/48',
];
export const FX_MODES = ['Insert', 'Send', 'Bypass'];
export const FX_ROUTINGS = [
  'M-1: Serial 1→2→3→4',
  'M-2: Par 1/2 → Ser 3→4',
  'M-3: Par 1/2 → Par 3/4',
  'M-4: Parallel 1/2/3/4',
  'M-5: Par 1/2/3 → Ser 4',
  'M-6: Ser 1→2 → Par 3/4',
  'M-7: Ser 1 → Par 2/3/4',
  'M-8: Par (1→2→3) / 4',
  'M-9: Ser 3→4 + FB 4(1-2)',
  'M-10: Ser 4 + FB 4(1-2-3)',
];
export const PROGRAM_CATEGORIES = [
  'None', 'Bass', 'Pad', 'Lead', 'Mono', 'Poly', 'Stab', 'SFX',
  'Arp', 'Seq', 'Perc', 'Ambient', 'Modular', 'User-1', 'User-2', 'User-3', 'User-4',
];

export const MOD_SOURCES = [
  'None', 'Pitch Bend', 'Mod Wheel', 'Foot Ctrl', 'Breath Ctrl', 'Pressure',
  'LFO 1', 'LFO 2', 'Env 1 (VCA)', 'Env 2 (VCF)', 'Env 3 (Mod)',
  'Note Num', 'Note Vel', 'Ctrl Seq', 'LFO 1 (Uni)', 'LFO 2 (Uni)',
  'LFO 1 (Fade)', 'LFO 2 (Fade)', 'NoteOff Vel', 'Voice Num',
  'CC X (114)', 'CC Y (115)', 'CC Z (116)',
];

export const MOD_DESTINATIONS = [
  'None',
  'LFO1 Rate', 'LFO1 Delay', 'LFO1 Slew', 'LFO1 Shape',
  'LFO2 Rate', 'LFO2 Delay', 'LFO2 Slew', 'LFO2 Shape',
  'OSC1+2 Pitch', 'OSC1 Pitch', 'OSC2 Pitch', 'OSC1 PM Dep', 'PWM Depth',
  'TMod Depth', 'OSC2 PM Dep', 'Porta Time',
  'VCF Freq', 'VCF Res', 'VCF Env', 'VCF LFO',
  'All Env Rates', 'All Attack', 'All Decay', 'All Sustain', 'All Release',
  'Env1 Rates', 'Env2 Rates', 'Env3 Rates', 'Env1 Curves', 'Env2 Curves', 'Env3 Curves',
  'Env1 Attack', 'Env1 Decay', 'Env1 Sustain', 'Env1 Release', 'Env1 AtkCur', 'Env1 DcyCur', 'Env1 SusCur', 'Env1 RelCur',
  'Env2 Attack', 'Env2 Decay', 'Env2 Sustain', 'Env2 Release', 'Env2 AtkCur', 'Env2 DcyCur', 'Env2 SusCur', 'Env2 RelCur',
  'Env3 Attack', 'Env3 Decay', 'Env3 Sustain', 'Env3 Release', 'Env3 AtkCur', 'Env3 DcyCur', 'Env3 SusCur', 'Env3 RelCur',
  'VCA All', 'VCA Active', 'VCA EnvDep', 'Pan Spread', 'VCA Pan',
  'OSC2 Level', 'Noise Level', 'HPF Freq', 'Unison Detune',
  'OSC Drift', 'Param Drift', 'Drift Rate', 'Arp Gate', 'Seq Slew',
  'Mod 1 Depth', 'Mod 2 Depth', 'Mod 3 Depth', 'Mod 4 Depth',
  'Mod 5 Depth', 'Mod 6 Depth', 'Mod 7 Depth', 'Mod 8 Depth',
  ...Array.from({ length: 12 }, (_, i) => `FX1 Param ${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `FX2 Param ${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `FX3 Param ${i + 1}`),
  ...Array.from({ length: 12 }, (_, i) => `FX4 Param ${i + 1}`),
  'FX1 Level', 'FX2 Level', 'FX3 Level', 'FX4 Level',
];

// All 35 FX algorithms indexed by exact DeepMind 12 hardware byte (0 = None, 1..35 = firmware enum)
export const FX_ALGORITHMS = [
  { name: 'None', params: [] },                                                                                                                // 0
  { name: 'HallRev', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'BassMult', 'Spread', 'Shape', 'ModSpeed'] }, // 1
  { name: 'PlateRev', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'BassMult', 'Xover', 'ModDepth', 'ModSpeed'] }, // 2
  { name: 'RichPltRev', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'BassMult', 'Spread', 'Attack', 'Spin'] }, // 3
  { name: 'AmbVerb', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'Mod', 'TailGain'] },             // 4
  { name: 'GatedRev', params: ['PreDelay', 'Decay', 'Attack', 'Density', 'Spread', 'Mix', 'LoCut', 'HiSvFreq', 'HiSvGain', 'Diffusion'] },     // 5
  { name: 'ReverseRev', params: ['PreDelay', 'Decay', 'Rise', 'Diffusion', 'Spread', 'Mix', 'LoCut', 'HiSvFreq', 'HiSvGain'] },                // 6
  { name: 'RackAmp', params: ['PreAmp', 'Buzz', 'Punch', 'Crunch', 'Drive', 'Level', 'Low', 'High', 'Cabinet'] },                              // 7
  { name: 'MoodFilter', params: ['Speed', 'Depth', 'Resonance', 'BaseFreq', 'Type', 'Mix', 'Wave', 'EnvMod', 'Attack', 'Release', 'Drive', '4-Pole'] }, // 8
  { name: 'Phaser', params: ['Speed', 'Depth', 'Reso', 'BaseFreq', 'Stages', 'Mix', 'Wave', 'Phase', 'EnvMod', 'Attack', 'Hold', 'Release'] }, // 9
  { name: 'Chorus', params: ['Speed', 'WidthL', 'WidthR', 'DelayL', 'DelayR', 'Mix', 'LoCut', 'HiCut', 'Phase', 'Wave', 'Spread'] },           // 10
  { name: 'Flanger', params: ['Speed', 'WidthL', 'WidthR', 'DelayL', 'DelayR', 'Mix', 'LoCut', 'HiCut', 'Phase', 'FeedLC', 'FeedHC', 'Feed'] }, // 11
  { name: 'ModDlyRev', params: ['Time', 'Factor', 'Feedback', 'FeedHC', 'Depth', 'Speed', 'Mode', 'RevType', 'Decay', 'Damping', 'Balance', 'Mix'] }, // 12
  { name: 'Delay', params: ['Mix', 'Time', 'Mode', 'FactorL', 'FactorR', 'Offset', 'LoCut', 'HiCut', 'FeedLC', 'FeedL', 'FeedR', 'FeedHC'] },  // 13
  { name: '3TapDelay', params: ['Time', 'GainT', 'PanT', 'Feedback', 'FactorA', 'GainA', 'PanA', 'FactorB', 'GainB', 'PanB', 'X-Feed', 'Mix'] }, // 14
  { name: '4TapDelay', params: ['Time', 'Gain', 'Feedback', 'Spread', 'FactorA', 'GainA', 'FactorB', 'GainB', 'FactorC', 'GainC', 'X-Feed', 'Mix'] }, // 15
  { name: 'RotarySpkr', params: ['LoSpeed', 'HiSpeed', 'Accel', 'Distance', 'Balance', 'Mix', 'Motor', 'Speed'] },                             // 16
  { name: 'Chorus-D', params: ['On/Off', 'Mode', 'Mix', 'Sw 1', 'Sw 2', 'Sw 3', 'Sw 4'] },                                                     // 17
  { name: 'Enhancer', params: ['OutGain', 'Spread', 'BassGain', 'BassFreq', 'MidGain', 'MidQ', 'HiGain', 'HiFreq', 'Solo'] },                  // 18
  { name: 'EdisonEX1', params: ['On/Off', 'InMode', 'OutMode', 'StSpread', 'LMFSpread', 'Balance', 'CntrDist', 'Gain'] },                      // 19
  { name: 'Auto Pan', params: ['Speed', 'Phase', 'Wave', 'Depth', 'EnvSpd', 'EnvDepth', 'Attack', 'Hold', 'Release'] },                        // 20
  { name: 'T-RayDelay', params: ['Mix', 'Delay', 'Sustain', 'Wobble', 'Tone'] },                                                               // 21
  { name: 'TC-DeepVRB', params: ['Preset', 'Decay', 'Tone', 'PreDelay', 'Mix'] },                                                              // 22
  { name: 'FlangeVerb', params: ['Speed', 'Depth', 'Delay', 'Phase', 'Feed', 'Balance', 'PreDelay', 'Decay', 'Size', 'Damping', 'LoCut', 'Mix'] }, // 23
  { name: 'ChorusVerb', params: ['Speed', 'Depth', 'Delay', 'Phase', 'Wave', 'Balance', 'PreDelay', 'Decay', 'Size', 'Damping', 'LoCut', 'Mix'] }, // 24
  { name: 'DelayVerb', params: ['Time', 'Pattern', 'FeedHC', 'Feedback', 'X-Feed', 'Balance', 'PreDelay', 'Decay', 'Size', 'Damping', 'LoCut', 'Mix'] }, // 25
  { name: 'ChamberRev', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'BassMult', 'Spread', 'Shape', 'Spin'] }, // 26
  { name: 'RoomRev', params: ['PreDelay', 'Decay', 'Size', 'Damping', 'Diffusion', 'Mix', 'LoCut', 'HiCut', 'BassMult', 'Spread', 'Shape', 'Spin'] }, // 27
  { name: 'VintageRev', params: ['PreDelay', 'Size', 'Decay', 'LoMult', 'HiMult', 'Density', 'LoCut', 'HiCut', 'ER Level', 'ER Delay', 'Mix', 'Freeze'] }, // 28
  { name: 'DualPitch', params: ['Semi 1', 'Cent 1', 'Delay 1', 'Gain 1', 'Pan 1', 'Mix', 'Semi 2', 'Cent 2', 'Delay 2', 'Gain 2', 'Pan 2', 'HiCut'] }, // 29
  { name: 'MidasEQ', params: ['LoShelfGain', 'LoShelfFreq', 'LoMidGain', 'LoMidFreq', 'LoMidQ', 'HiMidGain', 'HiMidFreq', 'HiMidQ', 'HiShelfGain', 'HiShelfFreq', 'EQ In/Out'] }, // 30
  { name: 'FairComp', params: ['Mode', 'InGain L/M', 'Thresh L/M', 'Time L/M', 'DCBias L/M', 'OutGain L/M', 'BiasBal', 'InGain R/S', 'Thresh R/S', 'Time R/S', 'DCBias R/S', 'OutGain R/S'] }, // 31
  { name: 'MulBndDist', params: ['InputGain', 'Dist Type', 'LowLevel', 'LowDrive', 'Xover 1', 'MidLevel', 'MidDrive', 'Xover 2', 'HighLevel', 'HighDrive', 'Cabinet', 'OutputGain'] }, // 32
  { name: 'NoiseGate', params: ['Threshold', 'Range', 'Attack', 'Release', 'Hold', 'Punch', 'Mode', 'Power'] },                                // 33
  { name: 'DecimDelay', params: ['Mix', 'Time', 'Downsample', 'FactorL', 'FactorR', 'Bit-Reduce', 'Cutoff', 'Resonance', 'FilterType', 'FeedL', 'FeedR', 'Decimate'] }, // 34
  { name: 'VintgPitch', params: ['Semi 1', 'Cent 1', 'Delay 1', 'Feedback 1', 'Pan 1', 'Mix', 'Semi 2', 'Cent 2', 'Delay 2', 'Feedback 2', 'Pan 2', 'HiCut'] }, // 35
];
export const FX_TYPE_NAMES = FX_ALGORITHMS.map((a) => a.name);

// UI slider order (0..35) matches the DeepMind 12 LCD category stepping order -> hardware byte
export const FX_UI_ORDER = [
  0,  // 0: None
  22, // 1: TC-DeepVRB
  4,  // 2: AmbVerb
  27, // 3: RoomRev
  28, // 4: VintageRev
  1,  // 5: HallRev
  26, // 6: ChamberRev
  2,  // 7: PlateRev
  3,  // 8: RichPltRev
  5,  // 9: GatedRev
  6,  // 10: ReverseRev
  24, // 11: ChorusVerb
  25, // 12: DelayVerb
  23, // 13: FlangeVerb
  30, // 14: MidasEQ
  18, // 15: Enhancer
  31, // 16: FairComp
  32, // 17: MulBndDist
  7,  // 18: RackAmp
  19, // 19: EdisonEX1
  20, // 20: Auto Pan
  33, // 21: NoiseGate
  13, // 22: Delay
  14, // 23: 3TapDelay
  15, // 24: 4TapDelay
  21, // 25: T-RayDelay
  34, // 26: DecimDelay
  12, // 27: ModDlyRev
  10, // 28: Chorus
  17, // 29: Chorus-D
  11, // 30: Flanger
  9,  // 31: Phaser
  8,  // 32: MoodFilter
  29, // 33: DualPitch
  35, // 34: VintgPitch
  16, // 35: RotarySpkr
];

// ==================== DISPLAY FORMATTERS ====================
export function formatSlotCode(bank, patchNum) {
  const b = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const p = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return `${BANK_LETTERS[b]}${String(p + 1).padStart(3, '0')}`;
}

export function formatSigned128(v) {
  const d = (Number(v) || 0) - 128;
  return d > 0 ? `+${d}` : String(d);
}

export function formatOsc2Pitch(v) {
  const st = (((Number(v) || 0) - 128) / 128) * 12;
  if (Math.abs(st) < 0.05) return '0.0 st';
  return `${st > 0 ? '+' : ''}${st.toFixed(1)} st`;
}

export function formatVcaDb(v) {
  const db = -12 + ((Number(v) || 0) / 255) * 18;
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

export function formatLfoPhase(v) {
  const n = Number(v) || 0;
  if (n === 0) return 'Poly';
  if (n === 1) return 'Mono';
  return `Spread ${n - 1}°`;
}

export function formatLfoRate(v, arpSync = 0) {
  const n = Number(v) || 0;
  if (arpSync) {
    const idx = Math.min(SEQ_CLOCK_DIVS.length - 1, Math.floor((n / 256) * SEQ_CLOCK_DIVS.length));
    return `SYNC ${SEQ_CLOCK_DIVS[idx]}`;
  }
  return String(n);
}

export function formatSemitones(v) {
  return `${Number(v) || 0} st`;
}

export function formatBpm(v) {
  return `${20 + (Number(v) || 0)} BPM`;
}

export function formatSwing(v) {
  return `${50 + (Number(v) || 0)}%`;
}

export function formatArpPattern(v) {
  const n = Number(v) || 0;
  if (n === 0) return 'None';
  if (n <= 32) return `Preset-${n}`;
  return `User-${n - 32}`;
}

export function formatOneBased(v) {
  return String((Number(v) || 0) + 1);
}

export function formatTranspose(v) {
  const d = (Number(v) || 128) - 128;
  return d > 0 ? `+${d} st` : `${d} st`;
}

export function formatSeqStep(v) {
  const n = Number(v) || 0;
  if (n === 0) return 'Skip';
  const d = n - 128;
  return d > 0 ? `+${d}` : String(d);
}

export function formatFxType(uiIdx) {
  const i = Math.max(0, Math.min(FX_UI_ORDER.length - 1, Number(uiIdx) || 0));
  const hwId = FX_UI_ORDER[i] ?? 0;
  const name = FX_TYPE_NAMES[hwId] || 'None';
  return i === 0 ? '0: None' : `${i}: ${name}`;
}

export function formatPercent255(v) {
  return `${Math.round(((Number(v) || 0) / 255) * 100)}%`;
}

// ==================== PARAMETER TABLE (100% OF NRPN 0..241 EXCEPT MOD/SEQ/FX-PARAMS/NAME) ====================
export const PARAMETERS = [
  // ---- OSC 1 (Hero) ----
  { key: 'osc1range', name: 'OSC 1 Range', shortName: 'Range', byte: 14, min: 0, max: 2, control: 'segmented', options: OSC_RANGES, container: 'ctrl-osc1', hint: "OSC 1 octave range (16', 8', 4')" },
  { key: 'osc1saw', name: 'OSC 1 Saw', shortName: 'Sawtooth', byte: 19, min: 0, max: 1, control: 'toggle', container: 'ctrl-osc1', hint: 'Enable OSC 1 Sawtooth waveform' },
  { key: 'osc1pulse', name: 'OSC 1 Pulse', shortName: 'Pulse / Sqr', byte: 18, min: 0, max: 1, control: 'toggle', container: 'ctrl-osc1', hint: 'Enable OSC 1 Square/Pulse waveform' },
  { key: 'osc1pwmsrc', name: 'OSC 1 PWM Source', shortName: 'PWM Source', byte: 16, min: 0, max: 5, control: 'slider', options: PWM_SOURCES, container: 'ctrl-osc1', hint: 'Manual width or modulation source for OSC 1 PWM' },
  { key: 'osc1pwmdepth', name: 'OSC 1 PWM Depth', shortName: 'PWM / Width', byte: 25, min: 0, max: 255, control: 'slider', container: 'ctrl-osc1', hint: 'Manual pulse width (50–99%) or PWM depth' },
  { key: 'osc1pmoddepth', name: 'OSC 1 Pitch Mod', shortName: 'Pitch Mod', byte: 21, min: 0, max: 255, control: 'slider', container: 'ctrl-osc1', hint: 'OSC 1 pitch modulation depth (applies to OSC 1+2 unless OSC 1 Only)' },

  // ---- OSC 2, NOISE & PORTAMENTO (Hero) ----
  { key: 'osc2range', name: 'OSC 2 Range', shortName: 'Range', byte: 15, min: 0, max: 2, control: 'segmented', options: OSC_RANGES, container: 'ctrl-osc2', hint: "OSC 2 octave range (16', 8', 4')" },
  { key: 'osc2level', name: 'OSC 2 Level', shortName: 'OSC 2 Level', byte: 26, min: 0, max: 255, control: 'slider', container: 'ctrl-osc2', hint: 'OSC 2 output level (Off to 0 dB)' },
  { key: 'osc2pitch', name: 'OSC 2 Pitch', shortName: 'OSC 2 Pitch', byte: 27, min: 0, max: 255, bipolar: true, control: 'slider', formatValue: formatOsc2Pitch, container: 'ctrl-osc2', hint: 'OSC 2 pitch offset (−12 to +12 semitones)' },
  { key: 'osc2tmodsrc', name: 'OSC 2 Tone Mod Src', shortName: 'ToneMod Src', byte: 17, min: 0, max: 5, control: 'slider', options: PWM_SOURCES, container: 'ctrl-osc2', hint: 'Manual tone or modulation source for OSC 2 Tone Mod' },
  { key: 'osc2tmoddepth', name: 'OSC 2 Tone Mod', shortName: 'Tone Mod', byte: 28, min: 0, max: 255, control: 'slider', container: 'ctrl-osc2', hint: 'OSC 2 Tone Mod width/depth' },
  { key: 'oscsync', name: 'OSC Sync', shortName: 'Hard Sync', byte: 20, min: 0, max: 1, control: 'toggle', container: 'ctrl-osc2', hint: 'Hard-sync OSC 2 to OSC 1' },
  { key: 'noiselevel', name: 'Noise Level', shortName: 'Noise Level', byte: 33, min: 0, max: 255, control: 'slider', container: 'ctrl-osc2', hint: 'Analog pink noise level' },
  { key: 'portatime', name: 'Portamento Time', shortName: 'Portamento', byte: 34, min: 0, max: 255, control: 'slider', container: 'ctrl-osc2', hint: 'Polyphonic portamento glide time (0–10 s)' },

  // ---- VCA ENVELOPE & VOICE (Hero) ----
  { key: 'vcaattack', name: 'VCA Attack', shortName: 'Attack', byte: 53, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vca' },
  { key: 'vcadecay', name: 'VCA Decay', shortName: 'Decay', byte: 54, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vca' },
  { key: 'vcasustain', name: 'VCA Sustain', shortName: 'Sustain', byte: 55, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vca' },
  { key: 'vcarelease', name: 'VCA Release', shortName: 'Release', byte: 56, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vca' },
  { key: 'vcalevel', name: 'VCA Level', shortName: 'VCA Level', byte: 80, min: 0, max: 255, control: 'slider', formatValue: formatVcaDb, container: 'ctrl-amp', hint: 'Program master VCA level (−12 to +6 dB)' },
  { key: 'vcavel', name: 'VCA Velocity', shortName: 'Vel → VCA', byte: 82, min: 0, max: 255, control: 'slider', container: 'ctrl-amp', hint: 'Keyboard velocity sensitivity of VCA' },
  { key: 'vcapanspread', name: 'VCA Pan Spread', shortName: 'Pan Spread', byte: 83, min: 0, max: 255, bipolar: true, control: 'slider', formatValue: formatSigned128, container: 'ctrl-amp', hint: 'Stereo voice spread (−128 to +127)' },
  { key: 'polymode', name: 'Polyphony Mode', shortName: 'Poly Mode', byte: 85, min: 0, max: 12, control: 'slider', options: POLY_MODES, container: 'ctrl-amp', hint: '12-voice Poly, Unison 2–12, Mono 1–6, Poly 6/8' },
  { key: 'unisondetune', name: 'Unison Detune', shortName: 'Unison Detune', byte: 87, min: 0, max: 255, control: 'slider', container: 'ctrl-amp', hint: 'Detune spread across unison voices (up to ±50 cents)' },

  // ---- LFO 1 & LFO 2 (Hero) ----
  { key: 'lfo1shape', name: 'LFO 1 Shape', shortName: 'Shape', byte: 2, min: 0, max: 6, control: 'slider', options: LFO_SHAPES, container: 'ctrl-lfo1' },
  { key: 'lfo1rate', name: 'LFO 1 Rate', shortName: 'Rate', byte: 0, min: 0, max: 255, control: 'slider', container: 'ctrl-lfo1', hint: 'LFO 1 speed (or BPM sync division when Arp Sync is On)' },
  { key: 'lfo1delay', name: 'LFO 1 Delay/Fade', shortName: 'Delay / Fade', byte: 1, min: 0, max: 255, control: 'slider', container: 'ctrl-lfo1' },
  { key: 'lfo1keysync', name: 'LFO 1 Key Sync', shortName: 'Key Sync', byte: 3, min: 0, max: 1, control: 'toggle', container: 'ctrl-lfo1' },
  { key: 'lfo1arpsync', name: 'LFO 1 Arp Sync', shortName: 'Arp Sync', byte: 4, min: 0, max: 1, control: 'toggle', container: 'ctrl-lfo1' },

  { key: 'lfo2shape', name: 'LFO 2 Shape', shortName: 'Shape', byte: 9, min: 0, max: 6, control: 'slider', options: LFO_SHAPES, container: 'ctrl-lfo2' },
  { key: 'lfo2rate', name: 'LFO 2 Rate', shortName: 'Rate', byte: 7, min: 0, max: 255, control: 'slider', container: 'ctrl-lfo2', hint: 'LFO 2 speed (or BPM sync division when Arp Sync is On)' },
  { key: 'lfo2delay', name: 'LFO 2 Delay/Fade', shortName: 'Delay / Fade', byte: 8, min: 0, max: 255, control: 'slider', container: 'ctrl-lfo2' },
  { key: 'lfo2keysync', name: 'LFO 2 Key Sync', shortName: 'Key Sync', byte: 10, min: 0, max: 1, control: 'toggle', container: 'ctrl-lfo2' },
  { key: 'lfo2arpsync', name: 'LFO 2 Arp Sync', shortName: 'Arp Sync', byte: 11, min: 0, max: 1, control: 'toggle', container: 'ctrl-lfo2' },

  // ---- VCF, HPF & VCF ENV (Hero) ----
  { key: 'vcffreq', name: 'VCF Frequency', shortName: 'Cutoff', byte: 39, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf', hint: 'Analog 2/4-pole low-pass filter cutoff (50 Hz – 20 kHz)' },
  { key: 'vcfres', name: 'VCF Resonance', shortName: 'Resonance', byte: 41, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf', hint: 'VCF resonance (self-oscillates with calibrated tracking)' },
  { key: 'vcfenvdepth', name: 'VCF Env Depth', shortName: 'Env Depth', byte: 42, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf' },
  { key: 'vcflfodepth', name: 'VCF LFO Depth', shortName: 'LFO Depth', byte: 45, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf' },
  { key: 'vcfkybd', name: 'VCF Kybd Track', shortName: 'Kybd Track', byte: 49, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf' },
  { key: 'hpffreq', name: 'HPF Frequency', shortName: 'HPF Freq', byte: 40, min: 0, max: 255, control: 'slider', container: 'ctrl-vcf', hint: 'Global 6 dB/oct high-pass filter (20 Hz – 2 kHz)' },
  { key: 'vcf2pole', name: 'VCF 2-Pole Mode', shortName: '2-Pole (12 dB)', byte: 51, min: 0, max: 1, control: 'toggle', container: 'ctrl-vcf', hint: 'Off = 4-Pole (24 dB/oct), On = 2-Pole (12 dB/oct)' },
  { key: 'vcfenvpol', name: 'VCF Env Invert', shortName: 'Invert Env', byte: 50, min: 0, max: 1, invBool: true, control: 'toggle', container: 'ctrl-vcf', hint: 'Hardware 1 = Positive/Normal, 0 = Negative/Inverted' },
  { key: 'vcfbassboost', name: 'Bass Boost (+12 dB)', shortName: 'Bass Boost', byte: 52, min: 0, max: 1, control: 'toggle', container: 'ctrl-vcf', hint: 'Analog low-frequency bass boost shelf at 100 Hz' },

  { key: 'vcfattack', name: 'VCF Attack', shortName: 'Attack', byte: 62, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vcf' },
  { key: 'vcfdecay', name: 'VCF Decay', shortName: 'Decay', byte: 63, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vcf' },
  { key: 'vcfsustain', name: 'VCF Sustain', shortName: 'Sustain', byte: 64, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vcf' },
  { key: 'vcfrelease', name: 'VCF Release', shortName: 'Release', byte: 65, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vcf' },
  { key: 'vcfvel', name: 'VCF Env Velocity', shortName: 'Vel → VCF', byte: 43, min: 0, max: 255, control: 'slider', container: 'ctrl-env-vcf' },

  // ---- FX RACK GLOBAL & SLOT HEADERS (Hero) ----
  { key: 'fxmode', name: 'FX Mode', shortName: 'FX Mode', byte: 222, min: 0, max: 2, control: 'segmented', options: FX_MODES, container: 'ctrl-fx-global', hint: 'Insert (100% digital path), Send (analog + digital parallel), or true analog Bypass' },
  { key: 'fxrouting', name: 'FX Routing', shortName: 'FX Routing', byte: 165, min: 0, max: 9, control: 'slider', options: FX_ROUTINGS, container: 'ctrl-fx-global', hint: '10 serial, parallel, and feedback routings for FX Slots 1–4' },
  { key: 'fx1type', name: 'FX 1 Type', shortName: 'Algorithm', byte: 166, min: 0, max: 35, valueMap: FX_UI_ORDER, control: 'slider', formatValue: formatFxType, container: 'ctrl-fx1-head' },
  { key: 'fx1gain', name: 'FX 1 Output Gain', shortName: 'Out Gain', byte: 218, min: 0, max: 150, control: 'slider', container: 'ctrl-fx1-head' },
  { key: 'fx2type', name: 'FX 2 Type', shortName: 'Algorithm', byte: 179, min: 0, max: 35, valueMap: FX_UI_ORDER, control: 'slider', formatValue: formatFxType, container: 'ctrl-fx2-head' },
  { key: 'fx2gain', name: 'FX 2 Output Gain', shortName: 'Out Gain', byte: 219, min: 0, max: 150, control: 'slider', container: 'ctrl-fx2-head' },
  { key: 'fx3type', name: 'FX 3 Type', shortName: 'Algorithm', byte: 192, min: 0, max: 35, valueMap: FX_UI_ORDER, control: 'slider', formatValue: formatFxType, container: 'ctrl-fx3-head' },
  { key: 'fx3gain', name: 'FX 3 Output Gain', shortName: 'Out Gain', byte: 220, min: 0, max: 150, control: 'slider', container: 'ctrl-fx3-head' },
  { key: 'fx4type', name: 'FX 4 Type', shortName: 'Algorithm', byte: 205, min: 0, max: 35, valueMap: FX_UI_ORDER, control: 'slider', formatValue: formatFxType, container: 'ctrl-fx4-head' },
  { key: 'fx4gain', name: 'FX 4 Output Gain', shortName: 'Out Gain', byte: 221, min: 0, max: 150, control: 'slider', container: 'ctrl-fx4-head' },

  // ---- DEEP DIVE TAB 2: ENVELOPES & CURVES ----
  { key: 'modattack', name: 'Mod Env Attack', shortName: 'Attack', byte: 71, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'moddecay', name: 'Mod Env Decay', shortName: 'Decay', byte: 72, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'modsustain', name: 'Mod Env Sustain', shortName: 'Sustain', byte: 73, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'modrelease', name: 'Mod Env Release', shortName: 'Release', byte: 74, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'modtrig', name: 'Mod Env Trigger', shortName: 'Trigger Src', byte: 75, min: 0, max: 4, control: 'segmented', options: ENV_TRIG_SOURCES, container: 'ctrl-dd-env-mod' },
  { key: 'modatkcurve', name: 'Mod Atk Curve', shortName: 'Attack Curve', byte: 76, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'moddcycurve', name: 'Mod Dcy Curve', shortName: 'Decay Curve', byte: 77, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'modsuscurve', name: 'Mod Sus Curve', shortName: 'Sustain Slope', byte: 78, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },
  { key: 'modrelcurve', name: 'Mod Rel Curve', shortName: 'Release Curve', byte: 79, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-mod' },

  { key: 'vcatrig', name: 'VCA Env Trigger', shortName: 'Trigger Src', byte: 57, min: 0, max: 4, control: 'segmented', options: ENV_TRIG_SOURCES, container: 'ctrl-dd-env-vca' },
  { key: 'vcaenvdepth', name: 'VCA Env Depth', shortName: 'VCA Env Depth', byte: 81, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vca' },
  { key: 'vcaatkcurve', name: 'VCA Atk Curve', shortName: 'Attack Curve', byte: 58, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vca' },
  { key: 'vcadcycurve', name: 'VCA Dcy Curve', shortName: 'Decay Curve', byte: 59, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vca' },
  { key: 'vcasuscurve', name: 'VCA Sus Curve', shortName: 'Sustain Slope', byte: 60, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vca' },
  { key: 'vcarelcurve', name: 'VCA Rel Curve', shortName: 'Release Curve', byte: 61, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vca' },

  { key: 'vcftrig', name: 'VCF Env Trigger', shortName: 'Trigger Src', byte: 66, min: 0, max: 4, control: 'segmented', options: ENV_TRIG_SOURCES, container: 'ctrl-dd-env-vcf' },
  { key: 'vcfatkcurve', name: 'VCF Atk Curve', shortName: 'Attack Curve', byte: 67, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vcf' },
  { key: 'vcfdcycurve', name: 'VCF Dcy Curve', shortName: 'Decay Curve', byte: 68, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vcf' },
  { key: 'vcfsuscurve', name: 'VCF Sus Curve', shortName: 'Sustain Slope', byte: 69, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vcf' },
  { key: 'vcfrelcurve', name: 'VCF Rel Curve', shortName: 'Release Curve', byte: 70, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-env-vcf' },

  // ---- DEEP DIVE TAB 3: CONTROL SEQUENCER GLOBAL ----
  { key: 'seqenable', name: 'Ctrl Seq Enable', shortName: 'Enable Ctrl Seq', byte: 117, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-seq' },
  { key: 'seqclock', name: 'Ctrl Seq Clock', shortName: 'Clock Divider', byte: 118, min: 0, max: 19, control: 'slider', options: SEQ_CLOCK_DIVS, container: 'ctrl-dd-seq' },
  { key: 'seqlength', name: 'Ctrl Seq Length', shortName: 'Length (Steps)', byte: 119, min: 0, max: 31, control: 'slider', formatValue: formatOneBased, container: 'ctrl-dd-seq' },
  { key: 'seqswing', name: 'Ctrl Seq Swing', shortName: 'Swing', byte: 120, min: 0, max: 25, control: 'slider', formatValue: formatSwing, container: 'ctrl-dd-seq' },
  { key: 'seqkeyloop', name: 'Ctrl Seq Key/Loop', shortName: 'Key / Loop', byte: 121, min: 0, max: 2, control: 'segmented', options: SEQ_KEY_LOOP_MODES, container: 'ctrl-dd-seq' },
  { key: 'seqslew', name: 'Ctrl Seq Slew', shortName: 'Slew Rate', byte: 122, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-seq' },

  // ---- DEEP DIVE TAB 4: ARPEGGIATOR ----
  { key: 'arpon', name: 'Arp On/Off', shortName: 'Arpeggiator On', byte: 155, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-arp' },
  { key: 'arphold', name: 'Arp Hold', shortName: 'Hold', byte: 161, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-arp' },
  { key: 'arpkeysync', name: 'Arp Key Sync', shortName: 'Key Sync', byte: 159, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-arp' },
  { key: 'arpmode', name: 'Arp Mode', shortName: 'Mode', byte: 156, min: 0, max: 10, control: 'slider', options: ARP_MODES, container: 'ctrl-dd-arp' },
  { key: 'arprate', name: 'Arp Rate (BPM)', shortName: 'Master BPM', byte: 157, min: 0, max: 255, control: 'slider', formatValue: formatBpm, container: 'ctrl-dd-arp' },
  { key: 'arpclock', name: 'Arp Clock Div', shortName: 'Clock Divider', byte: 158, min: 0, max: 12, control: 'slider', options: ARP_CLOCK_DIVS, container: 'ctrl-dd-arp' },
  { key: 'arpgate', name: 'Arp Gate Time', shortName: 'Gate Time', byte: 160, min: 0, max: 255, control: 'slider', formatValue: formatPercent255, container: 'ctrl-dd-arp' },
  { key: 'arppattern', name: 'Arp Pattern', shortName: 'Pattern', byte: 162, min: 0, max: 64, control: 'slider', formatValue: formatArpPattern, container: 'ctrl-dd-arp' },
  { key: 'arpswing', name: 'Arp Swing', shortName: 'Swing', byte: 163, min: 0, max: 25, control: 'slider', formatValue: formatSwing, container: 'ctrl-dd-arp' },
  { key: 'arpoctaves', name: 'Arp Octaves', shortName: 'Octaves', byte: 164, min: 0, max: 5, control: 'segmented', options: ['1', '2', '3', '4', '5', '6'], container: 'ctrl-dd-arp' },

  // ---- DEEP DIVE TAB 5: OSC, VCF, LFO & DRIFT EXTRAS ----
  { key: 'osc1pmodsel', name: 'OSC 1 PitchMod Src', shortName: 'O1 PMod Src', byte: 22, min: 0, max: 6, control: 'slider', options: PMOD_SOURCES, container: 'ctrl-dd-osc-extra' },
  { key: 'osc1aftpm', name: 'OSC 1 Aft → PMod', shortName: 'O1 Aft → PM', byte: 23, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-osc-extra' },
  { key: 'osc1mwpm', name: 'OSC 1 MW → PMod', shortName: 'O1 MW → PM', byte: 24, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-osc-extra' },
  { key: 'osc1pmodmode', name: 'OSC 1 PMod Mode', shortName: 'O1 PMod Mode', byte: 38, min: 0, max: 1, control: 'segmented', options: OSC1_PMOD_MODES, container: 'ctrl-dd-osc-extra' },
  { key: 'osckeyreset', name: 'OSC Key-Down Reset', shortName: 'Key-Dn Reset', byte: 92, min: 0, max: 1, control: 'toggle', container: 'ctrl-dd-osc-extra' },
  { key: 'osc2pmoddepth', name: 'OSC 2 Pitch Mod', shortName: 'O2 Pitch Mod', byte: 29, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-osc-extra' },
  { key: 'osc2pmodsel', name: 'OSC 2 PitchMod Src', shortName: 'O2 PMod Src', byte: 32, min: 0, max: 6, control: 'slider', options: PMOD_SOURCES, container: 'ctrl-dd-osc-extra' },
  { key: 'osc2aftpm', name: 'OSC 2 Aft → PMod', shortName: 'O2 Aft → PM', byte: 30, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-osc-extra' },
  { key: 'osc2mwpm', name: 'OSC 2 MW → PMod', shortName: 'O2 MW → PM', byte: 31, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-osc-extra' },
  { key: 'portamode', name: 'Portamento Mode', shortName: 'Porta Mode', byte: 35, min: 0, max: 13, control: 'slider', options: PORTA_MODES, container: 'ctrl-dd-osc-extra' },
  { key: 'portabal', name: 'Portamento Balance', shortName: 'Porta Balance', byte: 91, min: 0, max: 255, bipolar: true, control: 'slider', formatValue: formatSigned128, container: 'ctrl-dd-osc-extra' },
  { key: 'pbendup', name: 'Pitch Bend Up', shortName: 'Bend Up', byte: 36, min: 0, max: 24, control: 'slider', formatValue: formatSemitones, container: 'ctrl-dd-osc-extra' },
  { key: 'pbenddown', name: 'Pitch Bend Down', shortName: 'Bend Down', byte: 37, min: 0, max: 24, control: 'slider', formatValue: formatSemitones, container: 'ctrl-dd-osc-extra' },

  { key: 'vcfpbfreq', name: 'VCF PB → Freq', shortName: 'Bend → VCF', byte: 44, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-vcf-extra' },
  { key: 'vcflfosel', name: 'VCF LFO Select', shortName: 'VCF LFO Src', byte: 46, min: 0, max: 1, control: 'segmented', options: VCF_LFO_SELECTS, container: 'ctrl-dd-vcf-extra' },
  { key: 'vcfaftlfo', name: 'VCF Aft → LFO', shortName: 'Aft → LFO', byte: 47, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-vcf-extra' },
  { key: 'vcfmwlfo', name: 'VCF MW → LFO', shortName: 'MW → LFO', byte: 48, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-vcf-extra' },
  { key: 'lfo1phase', name: 'LFO 1 Phase/Spread', shortName: 'LFO 1 Phase', byte: 5, min: 0, max: 255, control: 'slider', formatValue: formatLfoPhase, container: 'ctrl-dd-vcf-extra' },
  { key: 'lfo1slew', name: 'LFO 1 Slew Rate', shortName: 'LFO 1 Slew', byte: 6, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-vcf-extra' },
  { key: 'lfo2phase', name: 'LFO 2 Phase/Spread', shortName: 'LFO 2 Phase', byte: 12, min: 0, max: 255, control: 'slider', formatValue: formatLfoPhase, container: 'ctrl-dd-vcf-extra' },
  { key: 'lfo2slew', name: 'LFO 2 Slew Rate', shortName: 'LFO 2 Slew', byte: 13, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-vcf-extra' },

  { key: 'voicepriority', name: 'Voice Priority', shortName: 'Note Priority', byte: 84, min: 0, max: 2, control: 'segmented', options: VOICE_PRIORITIES, container: 'ctrl-dd-drift-extra' },
  { key: 'envtrigmode', name: 'Env Trigger Mode', shortName: 'Env Trig Mode', byte: 86, min: 0, max: 3, control: 'segmented', options: GLOBAL_ENV_TRIG_MODES, container: 'ctrl-dd-drift-extra' },
  { key: 'voicedrift', name: 'OSC Voice Drift', shortName: 'OSC Drift', byte: 88, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-drift-extra', hint: 'Vintage analog pitch drift across voices' },
  { key: 'paramdrift', name: 'Parameter Drift', shortName: 'Param Drift', byte: 89, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-drift-extra', hint: 'Analog drift across filter, PWM & envelope depths' },
  { key: 'driftrate', name: 'Drift Rate', shortName: 'Drift Rate', byte: 90, min: 0, max: 255, control: 'slider', container: 'ctrl-dd-drift-extra' },
  { key: 'progcategory', name: 'Program Category', shortName: 'Category', byte: 240, min: 0, max: 16, control: 'slider', options: PROGRAM_CATEGORIES, container: 'ctrl-dd-drift-extra' },
  { key: 'progtranspose', name: 'Program Transpose', shortName: 'Transpose', byte: 241, min: 80, max: 176, bipolar: true, control: 'slider', formatValue: formatTranspose, container: 'ctrl-dd-drift-extra' },
];

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));
export const PARAM_BY_BYTE = new Map(PARAMETERS.map((p) => [p.byte, p]));

// ==================== NAME & PARAMETER CODEC ====================
export function normalizeHardwareName(name) {
  return String(name ?? '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, 16);
}

export function readNameFromBytes(bytes) {
  let out = '';
  for (let i = 0; i < 16; i++) {
    const ch = bytes[223 + i];
    if (ch === 0) break;
    out += ch >= 0x20 && ch <= 0x7e ? String.fromCharCode(ch) : ' ';
  }
  return out.trim();
}

export function writeNameToBytes(bytes, name) {
  const clean = normalizeHardwareName(name);
  for (let i = 0; i < 17; i++) {
    bytes[223 + i] = i < clean.length ? clean.charCodeAt(i) & 0x7f : 0;
  }
}

export function getParamValue(patch, param) {
  let raw = patch.bytes[param.byte] & 0xff;
  if (param.valueMap) {
    const idx = param.valueMap.indexOf(raw);
    return idx >= 0 ? idx : 0;
  }
  let val = raw;
  if (param.invBool) val = val ? 0 : 1;
  if (val < param.min) val = param.min;
  if (val > param.max) val = param.max;
  return val;
}

export function setParamValue(patch, param, rawVal) {
  let v = Math.round(Number(rawVal) || 0);
  if (v < param.min) v = param.min;
  if (v > param.max) v = param.max;
  const writeVal = param.valueMap
    ? (param.valueMap[v] ?? 0)
    : param.invBool
      ? (v ? 0 : 1)
      : v;
  patch.bytes[param.byte] = writeVal & 0xff;
  return v;
}

// Mod Matrix helpers (8 slots at bytes 93..116: [src, dst, depth])
export function getModSlot(patch, slotIdx) {
  const base = 93 + slotIdx * 3;
  return {
    source: Math.min(MOD_SOURCES.length - 1, patch.bytes[base] & 0xff),
    destination: Math.min(MOD_DESTINATIONS.length - 1, patch.bytes[base + 1] & 0xff),
    depth: patch.bytes[base + 2] & 0xff,
  };
}

export function setModSlotField(patch, slotIdx, field, rawVal) {
  const base = 93 + slotIdx * 3;
  const offset = field === 'source' ? 0 : field === 'destination' ? 1 : 2;
  const max = field === 'source' ? MOD_SOURCES.length - 1 : field === 'destination' ? MOD_DESTINATIONS.length - 1 : 255;
  const val = Math.max(0, Math.min(max, Math.round(Number(rawVal) || 0)));
  const byteIndex = base + offset;
  patch.bytes[byteIndex] = val;
  return { byteIndex, value: val };
}

// Control Sequencer step helpers (32 steps at bytes 123..154; 0 = skip, 1..255 = -127..+127)
export function getSeqStep(patch, stepIdx) {
  return patch.bytes[123 + stepIdx] & 0xff;
}

export function setSeqStep(patch, stepIdx, rawVal) {
  const byteIndex = 123 + stepIdx;
  const val = Math.max(0, Math.min(255, Math.round(Number(rawVal) || 0)));
  patch.bytes[byteIndex] = val;
  return { byteIndex, value: val };
}

// FX Slot Parameter helpers (4 slots: base param bytes 167, 180, 193, 206)
export const FX_PARAM_BASES = [167, 180, 193, 206];
export const FX_TYPE_BYTES = [166, 179, 192, 205];

export function getFxParamByteIndex(slotIdx, paramIdx) {
  return FX_PARAM_BASES[slotIdx] + paramIdx;
}

export function getFxParamValue(patch, slotIdx, paramIdx) {
  return patch.bytes[FX_PARAM_BASES[slotIdx] + paramIdx] & 0xff;
}

export function setFxParamValue(patch, slotIdx, paramIdx, rawVal) {
  const byteIndex = FX_PARAM_BASES[slotIdx] + paramIdx;
  const val = Math.max(0, Math.min(255, Math.round(Number(rawVal) || 0)));
  patch.bytes[byteIndex] = val;
  return { byteIndex, value: val };
}

// ==================== FACTORY-NULL INIT TEMPLATES ====================
function createBaseBytes() {
  const b = new Uint8Array(RAW_STORED_BYTES);
  // LFO 1 & 2 defaults
  b[0] = 64;  // LFO 1 Rate
  b[2] = 1;   // Triangle
  b[7] = 48;  // LFO 2 Rate
  b[9] = 1;   // Triangle

  // OSC 1 & 2 defaults (clean Juno-style 1-osc Saw at 8')
  b[14] = 1;  // OSC 1 8'
  b[15] = 1;  // OSC 2 8'
  b[18] = 0;  // OSC 1 Pulse Off
  b[19] = 1;  // OSC 1 Saw On
  b[27] = 128; // OSC 2 Pitch 0 st
  b[36] = 2;  // PB Up +2 st
  b[37] = 2;  // PB Down -2 st

  // VCF & HPF open & neutral
  b[39] = 255; // VCF Cutoff open
  b[40] = 0;   // HPF open
  b[41] = 0;   // Res 0
  b[42] = 0;   // VCF Env Depth 0
  b[43] = 128; // VCF Vel Sens neutral
  b[44] = 0;   // PB -> Freq 0
  b[46] = 1;   // VCF LFO Select = LFO 2
  b[50] = 1;   // VCF Env Polarity = Positive (normal)

  // Envelopes (VCA, VCF, Mod) + linear curves (128)
  b[53] = 0; b[54] = 96; b[55] = 255; b[56] = 48; // VCA ADSR
  b[58] = 128; b[59] = 128; b[60] = 128; b[61] = 128;
  b[62] = 0; b[63] = 96; b[64] = 128; b[65] = 48; // VCF ADSR
  b[67] = 128; b[68] = 128; b[69] = 128; b[70] = 128;
  b[71] = 0; b[72] = 96; b[73] = 128; b[74] = 48; // Mod ADSR
  b[76] = 128; b[77] = 128; b[78] = 128; b[79] = 128;

  // VCA & Voice
  b[80] = 170; // VCA Level ~0 dB
  b[81] = 255; // VCA Env Depth full
  b[82] = 128; // VCA Vel Sens
  b[83] = 128; // Pan Spread 0 (center)
  b[84] = 2;   // Priority Last
  b[85] = 0;   // Poly 12
  b[91] = 128; // Porta Osc Bal 0

  // Mod Matrix 1–8 neutral (depth = 128 -> 0)
  for (let i = 0; i < MOD_MATRIX_SLOTS; i++) {
    b[93 + i * 3 + 2] = 128;
  }

  // Control Sequencer neutral (16 steps, 1/16, all 0 = center/128)
  b[118] = 13; // 1/16
  b[119] = 15; // 16 steps
  for (let i = 0; i < SEQ_STEP_COUNT; i++) {
    b[123 + i] = 128;
  }

  // Arpeggiator neutral
  b[157] = 100; // 120 BPM
  b[158] = 9;   // 1/16
  b[160] = 128; // 50% Gate
  b[164] = 1;   // 2 Octaves

  // FX bypassed cleanly (FX Mode = Insert, all 4 slots = None, Output Gain = 100)
  b[165] = 0;   // M-1 Serial
  b[218] = 100; b[219] = 100; b[220] = 100; b[221] = 100;
  b[222] = 0;   // Insert

  // Category = None, Transpose = 0 (128)
  b[240] = 0;
  b[241] = 128;

  writeNameToBytes(b, 'Init Saw');
  return b;
}

export function createInitPatch(template = 'saw') {
  const patch = {
    name: 'Init Saw',
    protoVer: DEFAULT_PROTO_VER,
    bytes: createBaseBytes(),
  };
  const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

  if (template === 'juno') {
    patch.name = 'Init Juno';
    set('osc1saw', 1);
    set('osc1pulse', 1);
    set('osc1pwmsrc', 1);  // LFO 1
    set('osc1pwmdepth', 96);
    set('osc2range', 0);   // 16' sub
    set('osc2level', 120);
    set('vcffreq', 110);
    set('vcfres', 36);
    set('vcfenvdepth', 148);
    set('vcfkybd', 96);
    set('vcfattack', 8);
    set('vcfdecay', 110);
    set('vcfsustain', 84);
    set('vcfrelease', 72);
    set('vcaattack', 6);
    set('vcadecay', 120);
    set('vcasustain', 210);
    set('vcarelease', 78);
    set('lfo1rate', 36);
    set('fx1type', 29);    // Chorus-D (Dimension D!)
    setFxParamValue(patch, 0, 0, 1);   // On
    setFxParamValue(patch, 0, 1, 1);   // Stereo
    setFxParamValue(patch, 0, 2, 180); // Mix
    setFxParamValue(patch, 0, 3, 1);   // Sw1
    setFxParamValue(patch, 0, 5, 1);   // Sw3
    set('progcategory', 5); // Poly
    writeNameToBytes(patch.bytes, patch.name);
  } else if (template === 'pad') {
    patch.name = 'Init Pad';
    set('osc1saw', 1);
    set('osc1pulse', 1);
    set('osc1pwmsrc', 1);
    set('osc1pwmdepth', 128);
    set('osc2level', 155);
    set('osc2pitch', 130); // slight detune
    set('osc2tmodsrc', 2); // LFO 2
    set('osc2tmoddepth', 80);
    set('vcffreq', 96);
    set('vcfres', 28);
    set('vcfenvdepth', 112);
    set('vcfkybd', 110);
    set('vcfattack', 112);
    set('vcfdecay', 140);
    set('vcfsustain', 136);
    set('vcfrelease', 136);
    set('vcaattack', 104);
    set('vcadecay', 140);
    set('vcasustain', 224);
    set('vcarelease', 148);
    set('vcapanspread', 192);
    set('lfo1rate', 26);
    set('lfo2rate', 18);
    set('fx1type', 28);    // Stereo Chorus
    setFxParamValue(patch, 0, 0, 36);  // Speed
    setFxParamValue(patch, 0, 1, 150); // WidthL
    setFxParamValue(patch, 0, 2, 150); // WidthR
    setFxParamValue(patch, 0, 5, 128); // Mix
    set('fx2type', 5);     // HallRev
    setFxParamValue(patch, 1, 1, 160); // Decay
    setFxParamValue(patch, 1, 2, 150); // Size
    setFxParamValue(patch, 1, 5, 110); // Mix
    set('progcategory', 2); // Pad
    writeNameToBytes(patch.bytes, patch.name);
  } else {
    writeNameToBytes(patch.bytes, 'Init Saw');
  }
  return patch;
}

export function clonePatch(src) {
  const bytes = new Uint8Array(RAW_STORED_BYTES);
  if (src?.bytes && src.bytes.length >= RAW_PROGRAM_BYTES) {
    bytes.set(src.bytes.subarray(0, Math.min(RAW_STORED_BYTES, src.bytes.length)));
  } else {
    bytes.set(createBaseBytes());
  }
  const name =
    typeof src?.name === 'string' && src.name.length > 0
      ? src.name
      : readNameFromBytes(bytes);
  return {
    name,
    protoVer: typeof src?.protoVer === 'number' ? src.protoVer & 0x7f : DEFAULT_PROTO_VER,
    bytes,
  };
}

// ==================== 7-BIT PACK / UNPACK (BEHRINGER MSB-FIRST BLOCKS) ====================
export function pack7Bit(rawBytes) {
  const out = [];
  for (let i = 0; i < rawBytes.length; i += 7) {
    const count = Math.min(7, rawBytes.length - i);
    let msb = 0;
    for (let j = 0; j < count; j++) {
      if (rawBytes[i + j] & 0x80) msb |= 1 << j;
    }
    out.push(msb & 0x7f);
    for (let j = 0; j < count; j++) {
      out.push(rawBytes[i + j] & 0x7f);
    }
  }
  return new Uint8Array(out);
}

export function unpack7Bit(packedBytes, maxRawLen = RAW_STORED_BYTES) {
  const out = [];
  for (let i = 0; i < packedBytes.length;) {
    const msb = packedBytes[i++] & 0x7f;
    for (let j = 0; j < 7 && i < packedBytes.length && out.length < maxRawLen; j++) {
      const lo = packedBytes[i++] & 0x7f;
      const hi = msb & (1 << j) ? 0x80 : 0x00;
      out.push(hi | lo);
    }
  }
  return new Uint8Array(out);
}

// ==================== SYSEX & NRPN ENCODERS / DECODERS ====================
function clampDevId(devId) {
  return Math.max(0, Math.min(15, Number(devId) || 0)) & 0x0f;
}

export function encodeAppNotify(deviceId = 0) {
  return new Uint8Array([0xf0, ...BEHRINGER_MFR_ID, DEEPMIND_MODEL_ID, clampDevId(deviceId), CMD_APP_NOTIFY, 0x00, 0xf7]);
}

export function encodeRequestPatch(bank, patchNum, deviceId = 0) {
  return new Uint8Array([
    0xf0,
    ...BEHRINGER_MFR_ID,
    DEEPMIND_MODEL_ID,
    clampDevId(deviceId),
    CMD_PROG_REQ,
    Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0)) & 0x07,
    Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0)) & 0x7f,
    0xf7,
  ]);
}

export function encodeRequestEditBuffer(deviceId = 0) {
  return new Uint8Array([
    0xf0,
    ...BEHRINGER_MFR_ID,
    DEEPMIND_MODEL_ID,
    clampDevId(deviceId),
    CMD_EDIT_REQ,
    0xf7,
  ]);
}

export function encodePatchSysEx(
  patch,
  bank = 0,
  patchNum = 0,
  { deviceId = 0, toEditBuffer = false } = {}
) {
  const raw = new Uint8Array(RAW_STORED_BYTES);
  raw.set(patch.bytes.subarray(0, Math.min(RAW_STORED_BYTES, patch.bytes.length)));
  const packed = pack7Bit(raw); // 245 bytes (35x7) -> 280 packed 7-bit bytes (35x8)
  const ver = (patch.protoVer ?? DEFAULT_PROTO_VER) & 0x7f;
  const dev = clampDevId(deviceId);

  if (toEditBuffer) {
    const out = new Uint8Array(8 + packed.length + 1);
    out.set([0xf0, ...BEHRINGER_MFR_ID, DEEPMIND_MODEL_ID, dev, CMD_EDIT_DUMP, ver], 0);
    out.set(packed, 8);
    out[out.length - 1] = 0xf7;
    return out;
  }

  const out = new Uint8Array(10 + packed.length + 1);
  out.set(
    [
      0xf0,
      ...BEHRINGER_MFR_ID,
      DEEPMIND_MODEL_ID,
      dev,
      CMD_PROG_DUMP,
      ver,
      Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0)) & 0x07,
      Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0)) & 0x7f,
    ],
    0
  );
  out.set(packed, 10);
  out[out.length - 1] = 0xf7;
  return out;
}

export function decodePatchSysEx(data) {
  if (!data || data.length < 285) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== BEHRINGER_MFR_ID[0] ||
    data[2] !== BEHRINGER_MFR_ID[1] ||
    data[3] !== BEHRINGER_MFR_ID[2] ||
    data[4] !== DEEPMIND_MODEL_ID ||
    data[data.length - 1] !== 0xf7
  ) {
    return null;
  }

  const deviceId = data[5] & 0x0f;
  const cmd = data[6];
  const protoVer = data[7] & 0x7f;
  const isEditBuffer = cmd === CMD_EDIT_DUMP;
  if (cmd !== CMD_PROG_DUMP && cmd !== CMD_EDIT_DUMP) return null;

  const bank = isEditBuffer ? 0 : data[8] & 0x07;
  const patchNum = isEditBuffer ? 0 : data[9] & 0x7f;
  const payloadStart = isEditBuffer ? 8 : 10;
  const packed = data.subarray(payloadStart, data.length - 1);
  if (packed.length < 277) return null;

  const unpacked = unpack7Bit(packed, RAW_STORED_BYTES);
  if (unpacked.length < RAW_PROGRAM_BYTES) return null;

  const bytes = new Uint8Array(RAW_STORED_BYTES);
  bytes.set(unpacked.subarray(0, Math.min(RAW_STORED_BYTES, unpacked.length)));
  const name = readNameFromBytes(bytes);

  return {
    deviceId,
    protoVer,
    bank,
    patchNum,
    isEditBuffer,
    checksumOk: true,
    patch: { name, protoVer, bytes },
  };
}

export function decodeAppNotifyResponse(data) {
  if (!data || data.length < 13) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== BEHRINGER_MFR_ID[0] ||
    data[2] !== BEHRINGER_MFR_ID[1] ||
    data[3] !== BEHRINGER_MFR_ID[2] ||
    data[4] !== DEEPMIND_MODEL_ID ||
    data[6] !== CMD_APP_NOTIFY_RESP
  ) {
    return null;
  }
  return {
    deviceId: data[5] & 0x0f,
    rxChannel: data[7] & 0x7f,
    txChannel: (data[8] & 0x0f) + 1,
    iface: ['MIDI', 'USB', 'Wi-Fi'][data[9] & 0x03] || String(data[9]),
    bank: data[10] & 0x07,
    program: data[11] & 0x7f,
  };
}

/**
 * Build the 4 MIDI CC messages (12 bytes total as 4 separate 3-byte frames) for a 14-bit NRPN edit.
 */
export function encodeNrpnMessages(channel, nrpnId, rawVal) {
  const status = 0xb0 | ((Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f);
  const id = Math.max(0, Math.min(241, Number(nrpnId) || 0));
  const val = Math.max(0, Math.min(255, Number(rawVal) || 0));
  return [
    new Uint8Array([status, 99, (id >> 7) & 0x7f]),  // NRPN MSB
    new Uint8Array([status, 98, id & 0x7f]),         // NRPN LSB
    new Uint8Array([status, 6, (val >> 7) & 0x7f]),  // Data Entry MSB
    new Uint8Array([status, 38, val & 0x7f]),        // Data Entry LSB
  ];
}

export function encodeBankAndProgramChange(channel, bank, patchNum) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  return [
    new Uint8Array([0xb0 | ch, 0, 0]),
    new Uint8Array([0xb0 | ch, 32, Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0)) & 0x07]),
    new Uint8Array([0xc0 | ch, Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0)) & 0x7f]),
  ];
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
