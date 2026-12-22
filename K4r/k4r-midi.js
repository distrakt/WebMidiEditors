/**
 * Kawai K4 / K4r — MIDI SysEx Protocol, Parameter Table & Codec
 *
 * Implements Kawai K4/K4r Single Patch SysEx:
 *  - 00H One Single Data Request (9 bytes)
 *  - 10H Single Parameter Send (10 bytes, live edit)
 *  - 20H One Single Data Dump (140 bytes, Internal/External slot A-1..D-16)
 *  - 21H Block Single Data Dump (8,393 bytes, 64 Singles for .syx bank import)
 *  - 22H All Patch Data Dump (extracts the first 64 Singles for .syx import)
 *  - 23H Single Edit Buffer Dump (140 bytes, live temporary buffer)
 *  - 40H..43H Write Complete / Write Error ACK messages (7 bytes)
 *
 * Covers 100% of the 131-byte K4/K4r Single patch structure (s0..s130):
 *  - 142 editable parameters across Common, Sources 1–4, DCAs 1–4, and DCFs 1–2
 *  - Complete 256-waveform table (96 Cyclic + 160 PCM Drum/Multi/Block/Rev/Loop)
 *  - Lossless raw byte storage with in-place bitfield updates & s130 checksum.
 */

export const KAWAI_MFR_ID = 0x40;
export const K4_GROUP_ID = 0x00;
export const K4_MACHINE_ID = 0x04;

export const FUNC_ONE_REQ = 0x00;
export const FUNC_PARAM_SEND = 0x10;
export const FUNC_ONE_DUMP = 0x20;
export const FUNC_BLOCK_DUMP = 0x21;
export const FUNC_ALL_DUMP = 0x22;
export const FUNC_EDIT_DUMP = 0x23;
export const FUNC_INT_EXT_PC = 0x30;
export const FUNC_WRITE_OK = 0x40;
export const FUNC_WRITE_ERR = 0x41;
export const FUNC_WRITE_PROTECT = 0x42;
export const FUNC_WRITE_NOCARD = 0x43;

export const MEM_INTERNAL = 0x00;
export const MEM_EXTERNAL = 0x02;

export const DATA_LENGTH = 131; // s0..s130 (s130 = checksum)
export const SYSEX_LENGTH = 140; // 8-byte header + 131 data bytes + F7

export const BANK_LETTERS = ['A', 'B', 'C', 'D'];
export const NUM_BANKS = 4;
export const PATCHES_PER_BANK = 16;
export const TOTAL_SINGLES = NUM_BANKS * PATCHES_PER_BANK; // 64 (0..63)

export const SOURCE_MODES = ['Normal', 'Twin', 'Double'];
export const POLY_MODES = ['Poly 1', 'Poly 2', 'Solo 1', 'Solo 2'];
export const LFO_SHAPES = ['Tri', 'Saw', 'Sqr', 'Rnd'];
export const WHEEL_ASSIGNS = ['Vib', 'LFO', 'DCF'];
export const OUT_SELECTS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export const WAVE_NAMES = [
  // 1–96 CYCLIC WAVE LIST
  'SIN 1ST', 'SIN 2ND', 'SIN 3RD', 'SIN 4TH', 'SIN 5TH',
  'SIN 6TH', 'SIN 7TH', 'SIN 8TH', 'SIN 9TH', 'SAW 1',
  'SAW 2', 'SAW 3', 'SAW 4', 'SAW 5', 'SAW 6',
  'SAW 7', 'SAW 8', 'PULSE', 'TRIANGLE', 'SQUARE',
  'RECTANGULAR 1', 'RECTANGULAR 2', 'RECTANGULAR 3', 'RECTANGULAR 4', 'RECTANGULAR 5',
  'RECTANGULAR 6', 'PURE HORN L', 'PUNCH BRASS 1', 'OBOE 1', 'OBOE 2',
  'CLASSIC GRAND', 'EP 1', 'EP 2', 'EP 3', 'E.ORGAN 1',
  'E.ORGAN 2', 'POSITIF', 'E.ORGAN 3', 'E.ORGAN 4', 'E.ORGAN 5',
  'E.ORGAN 6', 'E.ORGAN 7', 'E.ORGAN 8', 'E.ORGAN 9', 'CLASSIC GUITAR',
  'STEEL STRINGS', 'HARP', 'WOOD BASS', 'SYN BASS 3', 'DIGI BASS',
  'FINGER BASS', 'MARIMBA', 'SYN VOICE', 'GLASS HARP 1', 'CELLO',
  'XYLO', 'EP 4', 'SYN CLAVI 1', 'EP 5', 'E.ORGAN 10',
  'E.ORGAN 11', 'E.ORGAN 12', 'BIG PIPE', 'GLASS HARP 2', 'RANDOM',
  'EP 6', 'SYN BASS 4', 'SYN BASS 1', 'SYN BASS 2', 'QUENA',
  'OBOE 3', 'PURE HORN H', 'FAT BRASS', 'PUNCH BRASS 2', 'EP 7',
  'EP 8', 'SYN CLAVI 2', 'HARPSICHORD M', 'HARPSICHORD L', 'HARPSICHORD H',
  'E.ORGAN 13', 'KOTO', 'SITAR L', 'SITAR H', 'PICK BASS',
  'SYN BASS 5', 'SYN BASS 6', 'VIBRAPHONE ATTACK', 'VIBRAPHONE 1', 'HORN VIBE',
  'STEEL DRUM 1', 'STEEL DRUM 2', 'VIBRAPHONE 2', 'MARIMBA ATTACK', 'HARMONICA',
  'SYNTH',
  // 97–139 PCM DRUM & PERCUS GROUP
  'KICK', 'GATED KICK', 'SNARE TITE', 'SNARE DEEP', 'SNARE HI',
  'RIM SNARE', 'RIM SHOT', 'TOM', 'TOM VR', 'E.TOM',
  'HH CLOSED', 'HH OPEN', 'HH OPEN VR', 'HH FOOT', 'CRASH',
  'CRASH VR', 'CRASH VR 2', 'RIDE EDGE', 'RIDE EDGE VR', 'RIDE CUP',
  'RIDE CUP VR', 'CLAPS', 'COWBELL', 'CONGA', 'CONGA SLAP',
  'TAMBOURINE', 'TAMBOURINE VR', 'CLAVES', 'TIMBALE', 'SHAKER',
  'SHAKER VR', 'TIMPANI', 'TIMPANI VR', 'SLEIBELL', 'BELL',
  'METAL HIT', 'CLICK', 'POLE', 'GLOCKEN', 'MARIMBA (PCM)',
  'PIANO ATTACK', 'WATER DROP', 'CHAR',
  // 140–192 PCM MULTI GROUP
  'PIANO NRML', 'PIANO VR', 'CELLO NRML', 'CELLO VR1', 'CELLO VR2',
  'CELLO 1 SHOT', 'STRINGS NRML', 'STRINGS VR', 'SLAP BASS L NRML', 'SLAP BASS L VR',
  'SLAP BASS L 1 SHOT', 'SLAP BASS H NRML', 'SLAP BASS H VR', 'SLAP BASS H 1 SHOT', 'PICK BASS NRML',
  'PICK BASS VR', 'PICK BASS 1 SHOT', 'WOOD BASS ATTACK', 'WOOD BASS NRML', 'WOOD BASS VR',
  'FRETLESS NRML', 'FRETLESS VR', 'SYN.BASS NRML', 'SYN.BASS VR', 'E.G MUTE NRML',
  'E.G MUTE VR', 'E.G MUTE 1 SHOT', 'DIST MUTE NRML', 'DIST MUTE VR', 'DIST MUTE 1 SHOT',
  'DIST LEAD NRML', 'DIST LEAD VR', 'E.GUITAR NRML', 'GUT GUITAR NRML', 'GUT GUITAR VR',
  'GUT GUITAR 1 SHOT', 'FLUTE NRML', 'FLUTE 1 SHOT', 'BOTTLE BLOW NRML', 'BOTTLE BLOW VR',
  'SAX NRML', 'SAX VR 1', 'SAX VR 2', 'SAX 1 SHOT', 'TRUMPET NRML',
  'TRUMPET VR 1', 'TRUMPET VR 2', 'TRUMPET 1 SHOT', 'TROMBONE NRML', 'TROMBONE VR',
  'TROMBONE 1 SHOT', 'VOICE', 'NOISE',
  // 193–233 PCM BLOCK GROUP
  'PIANO 1', 'PIANO 2', 'PIANO 3', 'PIANO 4', 'PIANO 5',
  'CELLO 1', 'CELLO 2', 'CELLO 3', 'CELLO 4 1 SHOT', 'CELLO 5 1 SHOT',
  'CELLO 6 1 SHOT', 'STRINGS 1', 'STRINGS 2', 'SLAP BASS L', 'SLAP BASS L 1 SHOT',
  'SLAP BASS H', 'SLAP BASS H 1 SHOT', 'PICK BASS 1', 'PICK BASS 2 1 SHOT', 'PICK BASS 3 1 SHOT',
  'E.G MUTE', 'E.G MUTE 1 SHOT', 'DIST LEAD 1', 'DIST LEAD 2', 'DIST LEAD 3',
  'GUT GUITAR 1', 'GUT GUITAR 2', 'GUT GUITAR 3 1 SHOT', 'GUT GUITAR 4 1 SHOT', 'FLUTE 1',
  'FLUTE 2', 'SAX 1', 'SAX 2', 'SAX 3', 'SAX 4 1 SHOT',
  'SAX 5 1 SHOT', 'SAX 6 1 SHOT', 'TRUMPET', 'TRUMPET 1 SHOT', 'VOICE 1',
  'VOICE 2',
  // 234–256 PCM REVERSE & LOOP
  'REVERSE 1', 'REVERSE 2', 'REVERSE 3', 'REVERSE 4', 'REVERSE 5',
  'REVERSE 6', 'REVERSE 7', 'REVERSE 8', 'REVERSE 9', 'REVERSE 10',
  'REVERSE 11', 'LOOP 1', 'LOOP 2', 'LOOP 3', 'LOOP 4',
  'LOOP 5', 'LOOP 6', 'LOOP 7', 'LOOP 8', 'LOOP 9',
  'LOOP 10', 'LOOP 11', 'LOOP 12',
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function formatSlotCode(bank, patchNum) {
  const b = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const p = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return `${BANK_LETTERS[b]}-${p + 1}`;
}

export function flatIndexToBankPatch(flatIdx) {
  const idx = Math.max(0, Math.min(TOTAL_SINGLES - 1, Number(flatIdx) || 0));
  return {
    bank: Math.floor(idx / PATCHES_PER_BANK),
    patchNum: idx % PATCHES_PER_BANK,
  };
}

export function bankPatchToFlatIndex(bank, patchNum) {
  const b = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const p = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return b * PATCHES_PER_BANK + p;
}

export function formatSigned50(v) {
  const d = (Number(v) || 0) - 50;
  return d > 0 ? `+${d}` : String(d);
}

export function formatCoarse(v) {
  const d = (Number(v) || 0) - 24;
  return d > 0 ? `+${d} st` : `${d} st`;
}

export function formatFixedKey(v) {
  const n = Math.max(0, Math.min(115, Number(v) || 0));
  const note = NOTE_NAMES[n % 12];
  const oct = Math.floor(n / 12) - 1; // 0 = C-1 .. 115 = G8
  return `${note}${oct}`;
}

export function formatWave(v) {
  const idx = Math.max(0, Math.min(255, Number(v) || 0));
  const name = WAVE_NAMES[idx] || `Wave ${idx + 1}`;
  return `${idx + 1} ${name}`;
}

export function formatOneBased(v) {
  return String((Number(v) || 0) + 1);
}

export function formatSemitones(v) {
  return `${Number(v) || 0} st`;
}

export function computeChecksum(bytes) {
  let sum = 0xa5;
  for (let i = 0; i < 130; i++) {
    sum += bytes[i] & 0x7f;
  }
  return sum & 0x7f;
}

export function normalizeHardwareName(name) {
  const clean = String(name ?? '')
    .replace(/[^\x20-\x7e]/g, ' ')
    .slice(0, 10);
  return clean.padEnd(10, ' ');
}

export function readNameFromBytes(bytes) {
  let out = '';
  for (let i = 0; i < 10; i++) {
    const ch = bytes[i] & 0x7f;
    out += ch >= 0x20 && ch <= 0x7e ? String.fromCharCode(ch) : ' ';
  }
  return out.trim();
}

export function writeNameToBytes(bytes, name) {
  const padded = normalizeHardwareName(name);
  for (let i = 0; i < 10; i++) {
    bytes[i] = padded.charCodeAt(i) & 0x7f;
  }
  bytes[130] = computeChecksum(bytes);
}

// ==================== PARAMETER DEFINITIONS (142 PARAMS = 100% OF SINGLE) ====================
function buildSourceParams(n) {
  const num = n + 1;
  const isHero = n < 2;
  const heroContainer = isHero ? `ctrl-s${num}` : `ctrl-dd-s${num}`;
  const dcaContainer = isHero ? `ctrl-dca${num}` : `ctrl-dd-dca${num}`;
  const extraContainer = `ctrl-dd-s${num}-extra`;

  return [
    {
      key: `s${num}wave`,
      name: `S${num} Wave`,
      shortName: 'Wave',
      byte: 38 + n,
      paramNo: 36,
      subIdx: n,
      min: 0,
      max: 255,
      control: 'slider',
      container: heroContainer,
      packing: 'wave',
      hiByte: 34 + n,
      loByte: 38 + n,
      formatValue: formatWave,
      hint: `Source ${num} waveform (1–96 Cyclic, 97–139 Drum, 140–192 Multi, 193–233 Block, 234–256 Rev/Loop)`,
    },
    {
      key: `s${num}coarse`,
      name: `S${num} Coarse`,
      shortName: 'Coarse',
      byte: 42 + n,
      mask: 0x3f,
      shift: 0,
      paramNo: 37,
      subIdx: n,
      min: 0,
      max: 48,
      bipolar: true,
      control: 'slider',
      container: heroContainer,
      formatValue: formatCoarse,
      hint: `Source ${num} pitch transpose (−24 .. +24 semitones; ignored when Key Track is Off)`,
    },
    {
      key: `s${num}fine`,
      name: `S${num} Fine`,
      shortName: 'Fine',
      byte: 50 + n,
      paramNo: 40,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: heroContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} fine detune (−50 .. +50)`,
    },
    {
      key: `s${num}mute`,
      name: `S${num} Active`,
      shortName: `S${num}`,
      byte: 14,
      mask: 1 << n,
      shift: n,
      invBool: true, // Real K4/K4r hardware: raw 0 = Active, raw 1 = Muted
      paramNo: null, // No 10H param# in K4; sent via 23H Edit Buffer Dump
      subIdx: 0,
      min: 0,
      max: 1,
      control: 'header-toggle',
      container: `hdr-s${num}-mute`,
      onLabel: 'On',
      offLabel: 'Muted',
      hint: `Source ${num} mute switch (s14 bit ${n}: 0 = On/active, 1 = Muted; sends 23H Edit Buffer)`,
    },
    {
      key: `s${num}level`,
      name: `S${num} Level`,
      shortName: 'DCA Level',
      byte: 58 + n,
      paramNo: 44,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: heroContainer,
      hint: `Source ${num} DCA output level (0–100)`,
    },
    // DCA Envelope (Hero for S1/S2, Deep Dive Tab 1 for S3/S4)
    {
      key: `s${num}attack`,
      name: `S${num} Attack`,
      shortName: 'Attack',
      byte: 62 + n,
      paramNo: 45,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: dcaContainer,
      hint: `Source ${num} DCA envelope attack time (0–100)`,
    },
    {
      key: `s${num}decay`,
      name: `S${num} Decay`,
      shortName: 'Decay',
      byte: 66 + n,
      paramNo: 46,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: dcaContainer,
      hint: `Source ${num} DCA envelope decay time (0–100)`,
    },
    {
      key: `s${num}sustain`,
      name: `S${num} Sustain`,
      shortName: 'Sustain',
      byte: 70 + n,
      paramNo: 47,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: dcaContainer,
      hint: `Source ${num} DCA envelope sustain level (0–100)`,
    },
    {
      key: `s${num}release`,
      name: `S${num} Release`,
      shortName: 'Release',
      byte: 74 + n,
      paramNo: 48,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: dcaContainer,
      hint: `Source ${num} DCA envelope release time (0–100)`,
    },
    {
      key: `s${num}lvlvel`,
      name: `S${num} Vel → Level`,
      shortName: 'Vel → Level',
      byte: 78 + n,
      paramNo: 49,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: dcaContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} velocity modulation of DCA level (−50 .. +50)`,
    },
    // Per-Source Extras (Deep Dive Tab 3)
    {
      key: `s${num}delay`,
      name: `S${num} Delay`,
      shortName: 'Start Delay',
      byte: 30 + n,
      paramNo: 34,
      subIdx: n,
      min: 0,
      max: 100,
      control: 'slider',
      container: extraContainer,
      hint: `Source ${num} note-on trigger delay (0–100)`,
    },
    {
      key: `s${num}keytrack`,
      name: `S${num} Fixed Key Sw`,
      shortName: 'Fixed Key',
      byte: 42 + n,
      mask: 0x40,
      shift: 6,
      invBool: true, // Hardware s42 bit 6 (param 38): 1 = Key Track ON (Fixed OFF), 0 = Fixed Key ON
      paramNo: 38,
      subIdx: n,
      min: 0,
      max: 1,
      control: 'toggle',
      container: extraContainer,
      inlineWithSlider: `s${num}fix`,
      hint: `Lock Source ${num} to the Fixed Key note (Off = normal keyboard tracking; On = fixed pitch)`,
    },
    {
      key: `s${num}fix`,
      name: `S${num} Fixed Key`,
      shortName: 'Fixed Key',
      byte: 46 + n,
      paramNo: 39,
      subIdx: n,
      min: 0,
      max: 115,
      control: 'slider',
      container: extraContainer,
      inlineToggleId: `s${num}keytrack`,
      formatValue: formatFixedKey,
      hint: `Source ${num} fixed pitch note (C-1 .. G8, active when Key Track is Fixed)`,
    },
    {
      key: `s${num}kscurve`,
      name: `S${num} KS Curve`,
      shortName: 'KS Curve',
      byte: 34 + n,
      mask: 0x70,
      shift: 4,
      paramNo: 35,
      subIdx: n,
      min: 0,
      max: 7,
      control: 'slider',
      container: extraContainer,
      formatValue: formatOneBased,
      hint: `Source ${num} key scaling response curve (1–8)`,
    },
    {
      key: `s${num}velcurve`,
      name: `S${num} Vel Curve`,
      shortName: 'Vel Curve',
      byte: 54 + n,
      mask: 0x1c,
      shift: 2,
      paramNo: 43,
      subIdx: n,
      min: 0,
      max: 7,
      control: 'slider',
      container: extraContainer,
      formatValue: formatOneBased,
      hint: `Source ${num} velocity response curve (1–8)`,
    },
    {
      key: `s${num}vibsw`,
      name: `S${num} Vib/A.Bend`,
      shortName: 'Vib / A.Bend Sw',
      byte: 54 + n,
      mask: 0x02,
      shift: 1,
      paramNo: 42,
      subIdx: n,
      min: 0,
      max: 1,
      control: 'toggle',
      container: extraContainer,
      hint: `Enable Vibrato & Auto-Bend pitch modulation on Source ${num}`,
    },
    {
      key: `s${num}prsfreq`,
      name: `S${num} Pres → Freq`,
      shortName: 'Pres → Freq Sw',
      byte: 54 + n,
      mask: 0x01,
      shift: 0,
      paramNo: 41,
      subIdx: n,
      min: 0,
      max: 1,
      control: 'toggle',
      container: extraContainer,
      hint: `Enable Aftertouch (Pressure) pitch bend on Source ${num}`,
    },
    {
      key: `s${num}lvlprs`,
      name: `S${num} Pres → Level`,
      shortName: 'Pres → Level',
      byte: 82 + n,
      paramNo: 50,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} aftertouch modulation of DCA level (−50 .. +50)`,
    },
    {
      key: `s${num}lvlks`,
      name: `S${num} KS → Level`,
      shortName: 'KS → Level',
      byte: 86 + n,
      paramNo: 51,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} key scaling of DCA level (−50 .. +50)`,
    },
    {
      key: `s${num}tmvelon`,
      name: `S${num} OnVel → Time`,
      shortName: 'On Vel → Time',
      byte: 90 + n,
      paramNo: 52,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} note-on velocity modulation of DCA attack/decay time (−50 .. +50)`,
    },
    {
      key: `s${num}tmveloff`,
      name: `S${num} OffVel → Time`,
      shortName: 'Off Vel → Time',
      byte: 94 + n,
      paramNo: 53,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} release velocity modulation of DCA release time (−50 .. +50)`,
    },
    {
      key: `s${num}tmks`,
      name: `S${num} KS → Time`,
      shortName: 'KS → Time',
      byte: 98 + n,
      paramNo: 54,
      subIdx: n,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `Source ${num} key scaling of DCA envelope time (−50 .. +50)`,
    },
  ];
}

function buildFilterParams(f) {
  const num = f + 1;
  const isHero = f === 0;
  const mainContainer = isHero ? 'ctrl-dcf1' : 'ctrl-dd-dcf2';
  const envContainer = isHero ? 'ctrl-dcf1-env' : 'ctrl-dd-dcf2-env';
  const extraContainer = isHero ? 'ctrl-dd-dcf1-extra' : 'ctrl-dd-dcf2';
  const extraTimeContainer = isHero ? 'ctrl-dd-dcf1-extra' : 'ctrl-dd-dcf2-env';

  return [
    {
      key: `f${num}cutoff`,
      name: `DCF ${num} Cutoff`,
      shortName: 'Cutoff',
      byte: 102 + f,
      paramNo: 55,
      subIdx: f,
      min: 0,
      max: 100,
      control: 'slider',
      container: mainContainer,
      hint: `Digital Filter ${num} low-pass cutoff frequency (0–100)`,
    },
    {
      key: `f${num}res`,
      name: `DCF ${num} Resonance`,
      shortName: 'Resonance',
      byte: 104 + f,
      mask: 0x07,
      shift: 0,
      paramNo: 56,
      subIdx: f,
      min: 0,
      max: 7,
      control: 'slider',
      container: mainContainer,
      formatValue: formatOneBased,
      hint: `Digital Filter ${num} resonance emphasis (1–8)`,
    },
    {
      key: `f${num}envdep`,
      name: `DCF ${num} Env Depth`,
      shortName: 'Env Depth',
      byte: 112 + f,
      paramNo: 61,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: mainContainer,
      formatValue: formatSigned50,
      hint: `Digital Filter ${num} envelope modulation depth (−50 .. +50)`,
    },
    {
      key: `f${num}cutvel`,
      name: `DCF ${num} Vel → Cutoff`,
      shortName: 'Vel → Cutoff',
      byte: 106 + f,
      paramNo: 58,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: mainContainer,
      formatValue: formatSigned50,
      hint: `Digital Filter ${num} velocity modulation of cutoff (−50 .. +50)`,
    },
    {
      key: `f${num}lfosw`,
      name: `DCF ${num} LFO Sw`,
      shortName: `LFO → DCF ${num}`,
      byte: 104 + f,
      mask: 0x08,
      shift: 3,
      paramNo: 57,
      subIdx: f,
      min: 0,
      max: 1,
      control: 'toggle',
      container: mainContainer,
      hint: `Route LFO modulation to Digital Filter ${num} cutoff`,
    },
    // Filter Envelope
    {
      key: `f${num}attack`,
      name: `DCF ${num} Attack`,
      shortName: 'Attack',
      byte: 116 + f,
      paramNo: 63,
      subIdx: f,
      min: 0,
      max: 100,
      control: 'slider',
      container: envContainer,
      hint: `DCF ${num} envelope attack time (0–100)`,
    },
    {
      key: `f${num}decay`,
      name: `DCF ${num} Decay`,
      shortName: 'Decay',
      byte: 118 + f,
      paramNo: 64,
      subIdx: f,
      min: 0,
      max: 100,
      control: 'slider',
      container: envContainer,
      hint: `DCF ${num} envelope decay time (0–100)`,
    },
    {
      key: `f${num}sustain`,
      name: `DCF ${num} Sustain`,
      shortName: 'Sustain',
      byte: 120 + f,
      paramNo: 65,
      subIdx: f,
      min: 0,
      max: 100,
      control: 'slider',
      container: envContainer,
      hint: `DCF ${num} envelope sustain level (0–100)`,
    },
    {
      key: `f${num}release`,
      name: `DCF ${num} Release`,
      shortName: 'Release',
      byte: 122 + f,
      paramNo: 66,
      subIdx: f,
      min: 0,
      max: 100,
      control: 'slider',
      container: envContainer,
      hint: `DCF ${num} envelope release time (0–100)`,
    },
    {
      key: `f${num}envvel`,
      name: `DCF ${num} Vel → Env`,
      shortName: 'Vel → Env',
      byte: 114 + f,
      paramNo: 62,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: envContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} velocity scaling of filter envelope depth (−50 .. +50)`,
    },
    // Filter Mod Extras
    {
      key: `f${num}cutprs`,
      name: `DCF ${num} Pres → Cut`,
      shortName: 'Pres → Cutoff',
      byte: 108 + f,
      paramNo: 59,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} aftertouch modulation of cutoff (−50 .. +50)`,
    },
    {
      key: `f${num}cutks`,
      name: `DCF ${num} KS → Cut`,
      shortName: 'KS → Cutoff',
      byte: 110 + f,
      paramNo: 60,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} key scaling of cutoff (−50 .. +50)`,
    },
    {
      key: `f${num}tmvelon`,
      name: `DCF ${num} OnVel → Time`,
      shortName: 'On Vel → Time',
      byte: 124 + f,
      paramNo: 67,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraTimeContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} note-on velocity modulation of filter envelope time (−50 .. +50)`,
    },
    {
      key: `f${num}tmveloff`,
      name: `DCF ${num} OffVel → Time`,
      shortName: 'Off Vel → Time',
      byte: 126 + f,
      paramNo: 68,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraTimeContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} release velocity modulation of filter release time (−50 .. +50)`,
    },
    {
      key: `f${num}tmks`,
      name: `DCF ${num} KS → Time`,
      shortName: 'KS → Time',
      byte: 128 + f,
      paramNo: 69,
      subIdx: f,
      min: 0,
      max: 100,
      bipolar: true,
      control: 'slider',
      container: extraTimeContainer,
      formatValue: formatSigned50,
      hint: `DCF ${num} key scaling of filter envelope time (−50 .. +50)`,
    },
  ];
}

export const PARAMETERS = [
  // ---- COMMON VOICE, AM & OUTPUT (Hero) ----
  {
    key: 'sourcemode',
    name: 'Source Mode',
    shortName: 'Source Mode',
    byte: 13,
    mask: 0x03,
    shift: 0,
    paramNo: 13,
    subIdx: 0,
    min: 0,
    max: 2,
    control: 'segmented',
    options: SOURCE_MODES,
    container: 'ctrl-voice',
    hint: 'Normal (2 Src / 16v -> DCF1), Twin (2 Src / 8v -> DCF1+DCF2), Double (4 Src / 8v -> DCF1+DCF2)',
  },
  {
    key: 'polymode',
    name: 'Poly Mode',
    shortName: 'Poly Mode',
    byte: 13,
    mask: 0x0c,
    shift: 2,
    paramNo: 14,
    subIdx: 0,
    min: 0,
    max: 3,
    control: 'segmented',
    options: POLY_MODES,
    container: 'ctrl-voice',
    hint: 'Poly 1/2 (polyphonic voice assignment) or Solo 1/2 (monophonic)',
  },
  {
    key: 'volume',
    name: 'Patch Volume',
    shortName: 'Volume',
    byte: 10,
    paramNo: 10,
    subIdx: 0,
    min: 0,
    max: 100,
    control: 'slider',
    container: 'ctrl-voice',
    hint: 'Single patch master output level (0–100)',
  },
  {
    key: 'ams1s2',
    name: 'AM S1 → S2',
    shortName: 'AM S1 → S2',
    byte: 13,
    mask: 0x10,
    shift: 4,
    paramNo: 15,
    subIdx: 0,
    min: 0,
    max: 1,
    control: 'toggle',
    container: 'ctrl-voice',
    hint: 'Amplitude (ring) modulation of Source 2 by Source 1',
  },
  {
    key: 'outselect',
    name: 'Out Select',
    shortName: 'Submix Out',
    byte: 12,
    paramNo: 12,
    subIdx: 0,
    min: 0,
    max: 7,
    control: 'slider',
    container: 'ctrl-voice',
    options: OUT_SELECTS,
    hint: 'Submix output bus A–H (routes to K4r individual/submix outputs or K4 effect bus)',
  },
  {
    key: 'effect',
    name: 'Effect / Submix #',
    shortName: 'Submix / FX #',
    byte: 11,
    paramNo: 11,
    subIdx: 0,
    min: 0,
    max: 31,
    control: 'slider',
    container: 'ctrl-voice',
    formatValue: formatOneBased,
    hint: 'Submix patch 1–32 on K4r (Effect patch 1–32 on keyboard K4)',
  },

  // ---- VIBRATO & PITCH (Hero) ----
  {
    key: 'vibshape',
    name: 'Vibrato Shape',
    shortName: 'Vib Shape',
    byte: 14,
    mask: 0x30,
    shift: 4,
    paramNo: 17,
    subIdx: 0,
    min: 0,
    max: 3,
    control: 'segmented',
    options: LFO_SHAPES,
    container: 'ctrl-vib',
    hint: 'Pitch vibrato waveform (Triangle, Saw, Square, Random)',
  },
  {
    key: 'vibspeed',
    name: 'Vibrato Speed',
    shortName: 'Vib Speed',
    byte: 16,
    paramNo: 20,
    subIdx: 0,
    min: 0,
    max: 100,
    control: 'slider',
    container: 'ctrl-vib',
    hint: 'Pitch vibrato rate (0–100)',
  },
  {
    key: 'vibdep',
    name: 'Vibrato Depth',
    shortName: 'Vib Depth',
    byte: 23,
    paramNo: 27,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-vib',
    formatValue: formatSigned50,
    hint: 'Direct pitch vibrato depth (−50 .. +50)',
  },
  {
    key: 'pitchbend',
    name: 'Pitch Bend Range',
    shortName: 'Bend Range',
    byte: 15,
    mask: 0x0f,
    shift: 0,
    paramNo: 18,
    subIdx: 0,
    min: 0,
    max: 12,
    control: 'slider',
    container: 'ctrl-vib',
    formatValue: formatSemitones,
    hint: 'Pitch bend wheel range (0–12 semitones)',
  },

  // ---- LFO & MOD WHEEL (Hero) ----
  {
    key: 'lfoshape',
    name: 'LFO Shape',
    shortName: 'LFO Shape',
    byte: 24,
    mask: 0x03,
    shift: 0,
    paramNo: 28,
    subIdx: 0,
    min: 0,
    max: 3,
    control: 'segmented',
    options: LFO_SHAPES,
    container: 'ctrl-lfo',
    hint: 'Filter/DCF LFO waveform (Triangle, Saw, Square, Random)',
  },
  {
    key: 'lfospeed',
    name: 'LFO Speed',
    shortName: 'LFO Speed',
    byte: 25,
    paramNo: 29,
    subIdx: 0,
    min: 0,
    max: 100,
    control: 'slider',
    container: 'ctrl-lfo',
    hint: 'Filter/DCF LFO rate (0–100)',
  },
  {
    key: 'lfodep',
    name: 'LFO Depth',
    shortName: 'LFO Depth',
    byte: 27,
    paramNo: 31,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-lfo',
    formatValue: formatSigned50,
    hint: 'LFO modulation depth to DCF 1 / DCF 2 (−50 .. +50)',
  },
  {
    key: 'lfodelay',
    name: 'LFO Delay',
    shortName: 'LFO Delay',
    byte: 26,
    paramNo: 30,
    subIdx: 0,
    min: 0,
    max: 100,
    control: 'slider',
    container: 'ctrl-lfo',
    hint: 'Delay time before LFO fades in after note-on (0–100)',
  },
  {
    key: 'wheelassign',
    name: 'Wheel Assign',
    shortName: 'Wheel Target',
    byte: 15,
    mask: 0x30,
    shift: 4,
    paramNo: 19,
    subIdx: 0,
    min: 0,
    max: 2,
    control: 'segmented',
    options: WHEEL_ASSIGNS,
    container: 'ctrl-lfo',
    hint: 'Mod wheel destination (Vibrato depth, LFO depth, or DCF cutoff)',
  },
  {
    key: 'wheeldep',
    name: 'Wheel Depth',
    shortName: 'Wheel Depth',
    byte: 17,
    paramNo: 21,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-lfo',
    formatValue: formatSigned50,
    hint: 'Mod wheel modulation depth (−50 .. +50)',
  },

  // ---- SOURCES 1–4 & DCAs 1–4 ----
  ...buildSourceParams(0),
  ...buildSourceParams(1),
  ...buildSourceParams(2),
  ...buildSourceParams(3),

  // ---- AM S3->S4 (Deep Dive Sources 3 & 4) ----
  {
    key: 'ams3s4',
    name: 'AM S3 → S4',
    shortName: 'AM S3 → S4',
    byte: 13,
    mask: 0x20,
    shift: 5,
    paramNo: 16,
    subIdx: 0,
    min: 0,
    max: 1,
    control: 'toggle',
    container: 'ctrl-dd-s4',
    hint: 'Amplitude (ring) modulation of Source 4 by Source 3 (Double mode)',
  },

  // ---- DCFs 1 & 2 ----
  ...buildFilterParams(0),
  ...buildFilterParams(1),

  // ---- AUTO-BEND & PRESSURE EXTRAS (Deep Dive Tab 4) ----
  {
    key: 'abtime',
    name: 'Auto-Bend Time',
    shortName: 'Time',
    byte: 18,
    paramNo: 22,
    subIdx: 0,
    min: 0,
    max: 100,
    control: 'slider',
    container: 'ctrl-dd-autobend',
    hint: 'Pitch auto-bend sweep duration at note-on (0–100)',
  },
  {
    key: 'abdepth',
    name: 'Auto-Bend Depth',
    shortName: 'Depth',
    byte: 19,
    paramNo: 23,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-autobend',
    formatValue: formatSigned50,
    hint: 'Pitch auto-bend start offset (−50 .. +50)',
  },
  {
    key: 'abkstime',
    name: 'Auto-Bend KS → Time',
    shortName: 'KS → Time',
    byte: 20,
    paramNo: 24,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-autobend',
    formatValue: formatSigned50,
    hint: 'Key scaling of auto-bend time (−50 .. +50)',
  },
  {
    key: 'abveldep',
    name: 'Auto-Bend Vel → Dep',
    shortName: 'Vel → Depth',
    byte: 21,
    paramNo: 25,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-autobend',
    formatValue: formatSigned50,
    hint: 'Velocity scaling of auto-bend depth (−50 .. +50)',
  },
  {
    key: 'vibprs',
    name: 'Pres → Vib Depth',
    shortName: 'Pres → Vib',
    byte: 22,
    paramNo: 26,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-pres',
    formatValue: formatSigned50,
    hint: 'Aftertouch modulation of vibrato depth (−50 .. +50)',
  },
  {
    key: 'lfoprs',
    name: 'Pres → LFO Depth',
    shortName: 'Pres → LFO',
    byte: 28,
    paramNo: 32,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-pres',
    formatValue: formatSigned50,
    hint: 'Aftertouch modulation of LFO depth (−50 .. +50)',
  },
  {
    key: 'presfreq',
    name: 'Pres → Pitch',
    shortName: 'Pres → Pitch',
    byte: 29,
    paramNo: 33,
    subIdx: 0,
    min: 0,
    max: 100,
    bipolar: true,
    control: 'slider',
    container: 'ctrl-dd-pres',
    formatValue: formatSigned50,
    hint: 'Aftertouch pitch bend depth for sources with Pres->Freq enabled (−50 .. +50)',
  },
];

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));

// ==================== PARAMETER VALUE CODEC ====================
export function getParamValue(patch, param) {
  const bytes = patch.bytes;
  if (param.packing === 'wave') {
    const hi = bytes[param.hiByte] & 0x01;
    const lo = bytes[param.loByte] & 0x7f;
    return (hi << 7) | lo;
  }
  const raw = bytes[param.byte] & 0x7f;
  let val = param.mask !== undefined ? (raw & param.mask) >> (param.shift || 0) : raw;
  if (param.invBool) val = val ? 0 : 1;
  if (val < param.min) val = param.min;
  if (val > param.max) val = param.max;
  return val;
}

export function setParamValue(patch, param, rawVal) {
  const bytes = patch.bytes;
  let v = Math.round(Number(rawVal) || 0);
  if (v < param.min) v = param.min;
  if (v > param.max) v = param.max;
  const writeVal = param.invBool ? (v ? 0 : 1) : v;

  if (param.packing === 'wave') {
    bytes[param.hiByte] = (bytes[param.hiByte] & ~0x01) | ((writeVal >> 7) & 0x01);
    bytes[param.loByte] = writeVal & 0x7f;
  } else if (param.mask !== undefined) {
    const shift = param.shift || 0;
    bytes[param.byte] = (bytes[param.byte] & ~param.mask) | ((writeVal << shift) & param.mask);
  } else {
    bytes[param.byte] = writeVal & 0x7f;
  }
  bytes[130] = computeChecksum(bytes);
  return v;
}

// ==================== FACTORY-NULL INIT TEMPLATES ====================
function createBaseBytes() {
  const b = new Uint8Array(DATA_LENGTH);
  // Neutral common defaults
  b[10] = 90; // volume
  b[11] = 0;  // effect/submix #1
  b[12] = 0;  // out A
  b[13] = 0;  // sourceMode=Normal(0), polyMode=Poly1(0), amS1S2=0, amS3S4=0
  b[14] = 0x0e; // Real K4r: 0=active, 1=muted -> S1 active (bit 0=0), S2/S3/S4 muted (bits 1..3=1), vibShape=Tri(0)
  b[15] = 2;  // pitchBend=2 st, wheelAssign=Vib(0)
  b[16] = 48; // vibSpeed
  b[17] = 66; // wheelDep (+16)
  b[18] = 0;  // abTime
  b[19] = 50; // abDepth (0)
  b[20] = 50; // abKsTime (0)
  b[21] = 50; // abVelDep (0)
  b[22] = 50; // vibPrs (0)
  b[23] = 50; // vibDep (0)
  b[24] = 0;  // lfoShape=Tri(0)
  b[25] = 44; // lfoSpeed
  b[26] = 0;  // lfoDelay
  b[27] = 50; // lfoDep (0)
  b[28] = 50; // lfoPrs (0)
  b[29] = 50; // presFreq (0)

  // Sources S1..S4 neutral defaults (wave 10 = SAW 1 -> index 9)
  for (let n = 0; n < 4; n++) {
    b[30 + n] = 0;          // delay
    b[34 + n] = 0;          // ksCurve=0 (1), waveHi=0
    b[38 + n] = 9;          // waveLo=9 -> Wave 10 SAW 1
    b[42 + n] = 0x40 | 24;  // keyTrack=On (bit 6), coarse=24 (0 st)
    b[46 + n] = 60;         // fix=C4
    b[50 + n] = 50;         // fine=50 (0)
    b[54 + n] = 0x02;       // velCurve=0 (1), vibSw=On (bit 1), prsFreq=Off (bit 0)

    // DCA S1..S4
    b[58 + n] = n === 0 ? 95 : 0; // level
    b[62 + n] = 0;          // attack
    b[66 + n] = 40;         // decay
    b[70 + n] = 100;        // sustain
    b[74 + n] = 28;         // release
    b[78 + n] = 50;         // lvlVel (0)
    b[82 + n] = 50;         // lvlPrs (0)
    b[86 + n] = 50;         // lvlKs (0)
    b[90 + n] = 50;         // tmVelOn (0)
    b[94 + n] = 50;         // tmVelOff (0)
    b[98 + n] = 50;         // tmKs (0)
  }

  // DCFs F1..F2 open & neutral
  for (let f = 0; f < 2; f++) {
    b[102 + f] = 100; // cutoff open
    b[104 + f] = 0;   // resonance=0 (1), lfoSw=Off
    b[106 + f] = 50;  // cutVel (0)
    b[108 + f] = 50;  // cutPrs (0)
    b[110 + f] = 50;  // cutKs (0)
    b[112 + f] = 50;  // envDep (0)
    b[114 + f] = 50;  // envVel (0)
    b[116 + f] = 0;   // attack
    b[118 + f] = 40;  // decay
    b[120 + f] = 100; // sustain
    b[122 + f] = 30;  // release
    b[124 + f] = 50;  // tmVelOn (0)
    b[126 + f] = 50;  // tmVelOff (0)
    b[128 + f] = 50;  // tmKs (0)
  }

  writeNameToBytes(b, 'Init Saw');
  return b;
}

export function createInitPatch(template = 'saw') {
  const patch = {
    name: 'Init Saw',
    bytes: createBaseBytes(),
  };
  const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

  if (template === 'brass') {
    patch.name = 'Init Brass';
    set('s1wave', 72);   // 73 FAT BRASS
    set('s1mute', 1);
    set('s1level', 92);
    set('s1attack', 10);
    set('s1decay', 42);
    set('s1sustain', 84);
    set('s1release', 28);
    set('s1lvlvel', 66); // +16
    set('s2wave', 27);   // 28 PUNCH BRASS 1
    set('s2mute', 1);
    set('s2fine', 56);   // +6
    set('s2level', 86);
    set('s2attack', 14);
    set('s2decay', 44);
    set('s2sustain', 82);
    set('s2release', 30);
    set('s2lvlvel', 66); // +16
    set('f1cutoff', 44);
    set('f1res', 2);     // 3
    set('f1envdep', 82); // +32
    set('f1cutvel', 66); // +16
    set('f1attack', 12);
    set('f1decay', 44);
    set('f1sustain', 42);
    set('f1release', 30);
    set('f1envvel', 64); // +14
    writeNameToBytes(patch.bytes, patch.name);
  } else if (template === 'pad') {
    patch.name = 'Init Pad';
    set('s1wave', 145);  // 146 STRINGS NRML
    set('s1mute', 1);
    set('s1fine', 45);   // -5
    set('s1level', 88);
    set('s1attack', 46);
    set('s1decay', 52);
    set('s1sustain', 92);
    set('s1release', 56);
    set('s2wave', 52);   // 53 SYN VOICE
    set('s2mute', 1);
    set('s2fine', 55);   // +5
    set('s2level', 78);
    set('s2attack', 54);
    set('s2decay', 54);
    set('s2sustain', 88);
    set('s2release', 60);
    set('f1cutoff', 58);
    set('f1res', 1);     // 2
    set('f1envdep', 72); // +22
    set('f1lfosw', 1);
    set('f1attack', 48);
    set('f1decay', 60);
    set('f1sustain', 64);
    set('f1release', 58);
    set('lfospeed', 28);
    set('lfodep', 60);   // +10
    set('lfodelay', 22);
    writeNameToBytes(patch.bytes, patch.name);
  } else {
    writeNameToBytes(patch.bytes, 'Init Saw');
  }
  return patch;
}

export function clonePatch(src) {
  const bytes = new Uint8Array(DATA_LENGTH);
  if (src?.bytes && src.bytes.length >= DATA_LENGTH) {
    for (let i = 0; i < DATA_LENGTH; i++) {
      bytes[i] = src.bytes[i] & 0x7f;
    }
  } else {
    bytes.set(createBaseBytes());
  }
  bytes[130] = computeChecksum(bytes);
  const name =
    typeof src?.name === 'string' && src.name.length > 0
      ? src.name
      : readNameFromBytes(bytes);
  return { name, bytes };
}

// ==================== SYSEX ENCODERS & DECODERS ====================
function chNibble(channel) {
  return (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
}

/**
 * 10-byte Single Parameter Send (10H) for live editing.
 * Returns null for parameters that have no 10H parameter number (e.g. s14 source mutes).
 */
export function encodeParamSysEx(patch, param, channel = 1) {
  if (!param || param.paramNo === null || param.paramNo === undefined) return null;
  const uiVal = getParamValue(patch, param);
  const val = param.invBool ? (uiVal ? 0 : 1) : uiVal;
  const sub2 = (((param.subIdx || 0) & 0x03) << 1) | ((val >> 7) & 0x01);
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    chNibble(channel),
    FUNC_PARAM_SEND,
    K4_GROUP_ID,
    K4_MACHINE_ID,
    param.paramNo & 0x7f,
    sub2 & 0x7f,
    val & 0x7f,
    0xf7,
  ]);
}

/**
 * 140-byte Single Patch Dump (20H for Internal/External slot, 23H for live Edit Buffer).
 */
export function encodePatchSysEx(
  patch,
  bank = 0,
  patchNum = 0,
  { channel = 1, toEditBuffer = false, external = false } = {}
) {
  const out = new Uint8Array(SYSEX_LENGTH);
  const payload = new Uint8Array(DATA_LENGTH);
  for (let i = 0; i < 130; i++) {
    payload[i] = patch.bytes[i] & 0x7f;
  }
  payload[130] = computeChecksum(payload);

  out[0] = 0xf0;
  out[1] = KAWAI_MFR_ID;
  out[2] = chNibble(channel);
  out[3] = toEditBuffer ? FUNC_EDIT_DUMP : FUNC_ONE_DUMP;
  out[4] = K4_GROUP_ID;
  out[5] = K4_MACHINE_ID;
  out[6] = toEditBuffer ? 0x00 : external ? MEM_EXTERNAL : MEM_INTERNAL;
  out[7] = toEditBuffer ? 0x00 : bankPatchToFlatIndex(bank, patchNum) & 0x3f;
  out.set(payload, 8);
  out[SYSEX_LENGTH - 1] = 0xf7;
  return out;
}

/**
 * 9-byte One Single Data Request (00H) for Internal (or External) slot A-1..D-16.
 */
export function encodeRequestPatch(bank, patchNum, { channel = 1, external = false } = {}) {
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    chNibble(channel),
    FUNC_ONE_REQ,
    K4_GROUP_ID,
    K4_MACHINE_ID,
    external ? MEM_EXTERNAL : MEM_INTERNAL,
    bankPatchToFlatIndex(bank, patchNum) & 0x3f,
    0xf7,
  ]);
}

/**
 * 2-byte Program Change selecting Single A-1..D-16 (0..63).
 */
export function encodeProgramChange(channel, bank, patchNum) {
  return new Uint8Array([0xc0 | chNibble(channel), bankPatchToFlatIndex(bank, patchNum) & 0x3f]);
}

/**
 * Decode a single 140-byte 20H (One Single Dump) or 23H (Single Edit Buffer Dump).
 */
export function decodePatchSysEx(data) {
  if (!data || data.length !== SYSEX_LENGTH) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== K4_GROUP_ID ||
    data[5] !== K4_MACHINE_ID ||
    data[SYSEX_LENGTH - 1] !== 0xf7
  ) {
    return null;
  }

  const func = data[3];
  const sub1 = data[6];
  const sub2 = data[7];
  const isEditBuffer = func === FUNC_EDIT_DUMP;
  if (func !== FUNC_ONE_DUMP && func !== FUNC_EDIT_DUMP) return null;

  if (isEditBuffer) {
    // 23H Single Edit Buffer: sub1=0x00 (single/multi), sub2=0x00 (single)
    if (sub1 !== 0x00 || sub2 !== 0x00) return null;
  } else {
    // 20H One Single Dump: sub1=0x00 (int) or 0x02 (ext), sub2=0..63 (single)
    if (sub1 !== MEM_INTERNAL && sub1 !== MEM_EXTERNAL) return null;
    if (sub2 > 63) return null;
  }

  const bytes = new Uint8Array(DATA_LENGTH);
  for (let i = 0; i < DATA_LENGTH; i++) {
    bytes[i] = data[8 + i] & 0x7f;
  }
  const expectedSum = computeChecksum(bytes);
  const checksumOk = bytes[130] === expectedSum;
  bytes[130] = expectedSum;

  const addr = isEditBuffer ? { bank: 0, patchNum: 0 } : flatIndexToBankPatch(sub2);
  const name = readNameFromBytes(bytes);

  return {
    channel: (data[2] & 0x0f) + 1,
    bank: addr.bank,
    patchNum: addr.patchNum,
    isEditBuffer,
    external: !isEditBuffer && sub1 === MEM_EXTERNAL,
    checksumOk,
    patch: { name, bytes },
  };
}

/**
 * Decode a 21H Block Single Dump (8,393 bytes = 64 Singles) or 22H All Data Dump
 * (extracts the leading 64 Singles). Returns an array of decoded single records, or null.
 */
export function decodeBlockSinglesSysEx(data) {
  if (!data || data.length < 9 + TOTAL_SINGLES * DATA_LENGTH) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== K4_GROUP_ID ||
    data[5] !== K4_MACHINE_ID ||
    data[data.length - 1] !== 0xf7
  ) {
    return null;
  }
  const func = data[3];
  const sub1 = data[6];
  const sub2 = data[7];
  if (func !== FUNC_BLOCK_DUMP && func !== FUNC_ALL_DUMP) return null;
  if (sub1 !== MEM_INTERNAL && sub1 !== MEM_EXTERNAL) return null;
  if (sub2 !== 0x00) return null; // 0x00 = singles (0x40 = multis)

  const out = [];
  for (let idx = 0; idx < TOTAL_SINGLES; idx++) {
    const offset = 8 + idx * DATA_LENGTH;
    const bytes = new Uint8Array(DATA_LENGTH);
    for (let i = 0; i < DATA_LENGTH; i++) {
      bytes[i] = data[offset + i] & 0x7f;
    }
    const expectedSum = computeChecksum(bytes);
    const checksumOk = bytes[130] === expectedSum;
    bytes[130] = expectedSum;
    const addr = flatIndexToBankPatch(idx);
    out.push({
      channel: (data[2] & 0x0f) + 1,
      bank: addr.bank,
      patchNum: addr.patchNum,
      isEditBuffer: false,
      external: sub1 === MEM_EXTERNAL,
      checksumOk,
      patch: { name: readNameFromBytes(bytes), bytes },
    });
  }
  return out;
}

/**
 * Decode 7-byte K4/K4r Write Complete / Write Error status replies (40H..43H).
 */
export function decodeWriteStatusSysEx(data) {
  if (!data || data.length !== 7) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== K4_GROUP_ID ||
    data[5] !== K4_MACHINE_ID ||
    data[6] !== 0xf7
  ) {
    return null;
  }
  const func = data[3];
  if (func === FUNC_WRITE_OK) return { kind: 'ok', message: 'Write Complete (40H)' };
  if (func === FUNC_WRITE_ERR) return { kind: 'error', message: 'Write Error (41H)' };
  if (func === FUNC_WRITE_PROTECT) return { kind: 'protect', message: 'Write Error — Internal Memory Protect is ON (42H)' };
  if (func === FUNC_WRITE_NOCARD) return { kind: 'nocard', message: 'Write Error — No RAM Card inserted (43H)' };
  return null;
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => (b & 0xff).toString(16).toUpperCase().padStart(2, '0')).join(' ');
}
