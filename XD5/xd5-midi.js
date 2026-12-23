/**
 * Kawai XD-5 16-Bit Digital Percussion Synthesizer — MIDI SysEx Protocol & Single Parameter Table
 *
 * Protocol (Official Kawai XD-5 Wave List & MIDI Data Format):
 *   Header:  F0 40 <ch 00..0F> <func> 00 06 <sub1> <sub2> ... F7
 *   - 00H One Patch Request (9 bytes):   sub1=00H (Int)/02H (Ext), sub2=0..63 (Single A-1..D-16)
 *   - 10H Parameter Send (10 bytes):     sub1=paramNo (0..44), sub2=00000ssd, data=val&0x7F
 *   - 20H One Single Dump (104 bytes):   8B hdr + 95B (s0..s94) + F7
 *   - 21H Block Single Dump (6,089B):    8B hdr + 64 * 95B + F7 (import supported)
 *   - 22H All Data Dump (13,481B):       8B hdr + 64*95B Singles + 16*453B Kits + 16*9B Outputs + F7 (import supported)
 *   - 40H..43H Write Status Replies:     Complete / Error / Write Protect / No Card
 *   Checksum s94 = (0xA5 + sum(s0..s93)) & 0x7F.
 *   Note: XD-5 has no 23H Edit Buffer Dump, so slot D-16 (index 63) is reserved as Live Scratch.
 */

export const KAWAI_MFR_ID = 0x40;
export const GROUP_SYNTH = 0x00;
export const MACHINE_XD5 = 0x06;

export const FN_REQ_ONE = 0x00;
export const FN_REQ_BLOCK = 0x01;
export const FN_REQ_ALL = 0x02;
export const FN_PARAM_SEND = 0x10;
export const FN_DUMP_ONE = 0x20;
export const FN_DUMP_BLOCK = 0x21;
export const FN_DUMP_ALL = 0x22;
export const FN_PROG_CHG = 0x30;
export const FN_WRITE_COMPLETE = 0x40;
export const FN_WRITE_ERROR = 0x41;
export const FN_WRITE_PROTECT = 0x42;
export const FN_WRITE_NOCARD = 0x43;

export const BANK_LETTERS = ['A', 'B', 'C', 'D'];
export const NUM_BANKS = 4;
export const PATCHES_PER_BANK = 16;
export const TOTAL_SINGLES = 64; // A-1..D-16 (0..63)
export const SCRATCH_SLOT = 63; // D-16 reserved as live Scratch slot
export const MAX_USER_SLOT = 62; // D-15
export const RAW_SINGLE_BYTES = 95; // s0..s94 (s94 = checksum)
export const SYSEX_HEADER_LEN = 8;
export const SYSEX_LENGTH = SYSEX_HEADER_LEN + RAW_SINGLE_BYTES + 1; // 104 bytes

export const SOURCE_MODES = ['One', 'Twin', 'Double'];
export const POLY_MODES = ['Poly 1', 'Poly 2', 'Solo'];
export const SUBMIX_CHANNELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
export const OUTPUT_PATCH_LABELS = Array.from({ length: 16 }, (_, i) => `Out ${i + 1}`);
export const VEL_CURVE_LABELS = ['Curve 1', 'Curve 2', 'Curve 3', 'Curve 4', 'Curve 5', 'Curve 6', 'Curve 7', 'Curve 8'];

// Official Kawai XD-5 256 ROM Waveforms (index 0..255 -> hardware wave #001..#256)
export const WAVE_NAMES = [
  // 001..041: DC
  'SINE', 'SINE 13', 'BRASS', 'SQUARE 1', 'RANDOM', 'E. PNO 1', 'E. BASS 1', 'AC. BASS 1',
  'E. PNO 2', 'E. PNO 3', 'E. PNO 4', 'DBL. REED', 'SAWTOOTH', 'E. PNO 5', 'E. PNO 6', 'HARMONICS 1',
  'E. BASS 2', 'E. BASS 3', 'BELL 1', 'E. PNO 7', 'CHIME 1', 'HARMONICS 2', 'CHIME 2', 'ORGAN MELLOW',
  'ORGAN BRIGHT', 'HARMONICS 5', 'HIGH HARM 1', 'HIGH HARM 2', 'HARMONICS 4', 'HARMONICS 5', 'HIGH HARM 3', 'HIGH HARM 4',
  'FRETLESS BASS', 'SQUARE 2', 'OCTAVE SQUARE', 'PULSE', 'AC. BASS 2', 'E. BASS 4', 'AC. BASS 3', 'BELL 2',
  'PIANO',
  // 042..049: KICK
  'SUB WOOFER', 'DRY KICK', 'DRY LITE KICK', 'ULTRA KICK', 'CAN KICK', 'BIG ROOM', 'SURDU', 'BOB KICK',
  // 050..059: SNARE
  'STWCOPEQ SN', 'JAZZ SN', '7 MAPLE SN', 'RADIO SN', 'DEEP SN', 'COMPREGGAE', 'CLANK SN', 'POP SNARE',
  'CAMEO SNARE', 'BOB SNARE',
  // 060..061: RIM
  'X STICK', 'BOB RIM',
  // 062..067: TOM
  'POWER TOM 10', 'POWER TOM 12', 'POWER TOM 16', 'KITCHEN TOM HI', 'KITCHEN TOM LOW', 'PLANT TOM',
  // 068..071: HH
  'HH OPEN', 'HH CLOSED', 'HH FOOT', 'BOB HAT',
  // 072..075: CYM
  'SIDE CYMBAL', 'HEAVY EDGE', 'BELL', 'LIGHT EDGE',
  // 076..105: PERC
  'BOB CLAPS', 'THE SNAP', 'CONGA OPEN', 'CONGA SLAP', 'BOB TOM', 'BONGO', 'TIMBALE HI', 'TIMBALE LO',
  'TABLA', 'TALKING DRUM', 'UDU', 'SLIT DRUM', 'WOOD BLOCK', 'XYLOPHONE', 'CLAVE', 'BOB CLAVE',
  'CASTANET', 'COWBELL', 'AGOGO', 'BOB COWBELL', 'TAMBOURINE', 'TRIANGLE', 'WUHAN GONG', 'MARK CHIME',
  'WHISTLE', 'CUICA', 'CABASA', 'SHAKER LOOP', 'SHAKER 1 SHOT', 'ANALOG MARACA',
  // 106..109: PITCHED
  'BRASS HIT', 'TIMPANI', 'BASS', 'BOTTLE',
  // 110..116: INDUSTRIAL
  'ICE BELL', 'PIPE', 'NEW DOOR', 'CLICK', 'METAL HIT', 'GLASS MAX', 'WHITE NOISE',
  // 117..123: REVERSE KICK
  'R DRY KICK', 'R DRY LITE KICK', 'R ULTRA KICK', 'R CAN KICK', 'R BIG ROOM', 'R SURDU', 'R BOB KICK',
  // 124..133: REVERSE SNARE
  'R STWCOPEQ SN', 'R JAZZ SN', 'R 7 MAPLE SN', 'R RADIO SN', 'R DEEP SN', 'R COMPREGGAE SN', 'R CLANK SN', 'R POP SNARE',
  'R CAMEO SNARE', 'R BOB SNARE',
  // 134..135: REVERSE RIM
  'R X STICK', 'R BOB RIM',
  // 136..141: REVERSE TOM
  'R POWER TOM 10', 'R POWER TOM 12', 'R POWER TOM 16', 'R KITCHEN TOM HI', 'R KITCHEN TOM LOW', 'R PLANT TOM',
  // 142..145: REVERSE HH
  'R HH OPEN', 'R HH CLOSED', 'R HH FOOT', 'R BOB HAT',
  // 146..149: REVERSE CYM
  'R SIDE CYMBAL', 'R HEAVY EDGE', 'R BELL', 'R LIGHT EDGE',
  // 150..176: REVERSE PERC
  'R BOB CLAPS', 'R SNAP', 'R CONGA OPEN', 'R CONGA SLAP', 'R BOB TOM', 'R BONGO', 'R TIMBALE HI', 'R TIMBALE LO',
  'R TALKING DRUM', 'R UDU', 'R SLIT DRUM', 'R WOOD BLOCK', 'R XYLOPHONE', 'R CLAVE', 'R BOB CLAVE', 'R CASTANET',
  'R COWBELL', 'R AGOGO', 'R BOB COWBELL', 'R TAMBOURINE', 'R WUHAN GONG', 'R MARK CHIME', 'R WHISTLE', 'R CUICA',
  'R CABASA', 'R SHAKER 1 SHOT', 'R ANALOG MARACA',
  // 177..179: REVERSE PITCHED
  'R BRASS HIT', 'R TIMPANI', 'R BASS',
  // 180..185: REVERSE IND
  'R ICE BELL', 'R PIPE', 'R NEW DOOR', 'R CLICK', 'R METAL HIT', 'R GLASS MAX',
  // 186..188: REPEAT
  'SLIT DRUM REPEAT', 'WOOD BLOCK REPEAT', 'METAL HIT REPEAT',
  // 189..193: BODY KICK
  'B DRY KICK', 'B DRY LITE KICK', 'B ULTRA KICK', 'B CAN KICK', 'B BIG ROOM KICK',
  // 194..203: BODY SN
  'B STWCOPEQ SN', 'B JAZZ SN', 'B 7 MAPLE SN', 'B RADIO SN', 'B DEEP SN', 'B COMPREGGAE', 'B CLANK SN', 'B POP SNARE',
  'B CAMEO SNARE', 'B BOB SNARE',
  // 204: BODY RIM
  'B X STICK',
  // 205..210: BODY TOM
  'B POWER TOM 10', 'B POWER TOM 12', 'B POWER TOM 16', 'B KITCHEN TOM HI', 'B KITCHEN TOM LOW', 'B PLANT TOM',
  // 211..214: BODY CYM
  'B SIDE CYMBAL', 'B HEAVY EDGE', 'B BELL', 'B LIGHT EDGE',
  // 215..220: BODY PERC
  'B CONGA OPEN', 'B CONGA SLAP', 'B BONGO', 'B TIMBALE LO', 'B WUHAN GONG', 'B TIMPANI',
  // 221..224: BODY IND
  'B ICE BELL', 'B PIPE', 'B NEW DOOR', 'B METAL HIT',
  // 225..230: SHORT-HEAD
  'SH DRY LITE KICK', 'SH RADIO SN', 'SH CLANK SN', 'SH POWER TOM 10', 'SH PLANT TOM', 'SH SIDE CYMBAL',
  // 231..233: REVERSE-HEAD
  'RH DRY KICK', 'RH 7 MAPLE SN', 'RH HH OPEN',
  // 234..248: OMNIBUS
  'OMNI 1', 'OMNI 2', 'OMNI 3', 'OMNI 4', 'OMNI 5', 'OMNI 6', 'OMNI 7', 'OMNI 8',
  'OMNI 9', 'OMNI 10', 'OMNI 11', 'OMNI 12', 'OMNI 13', 'OMNI 14', 'OMNI 15',
  // 249..252: RANDOM
  'RANDOM NOISE 1', 'RANDOM NOISE 2', 'RANDOM NOISE 3', 'RANDOM NOISE 4',
  // 253..256: 11 SPLIT
  'SP1 STANDARD A GROUP', 'SP2 STANDARD B GROUP', 'SP3 LATIN GROUP', 'SP4 HH GROUP',
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function formatSlotCode(bank, patchNum) {
  const b = Math.max(0, Math.min(NUM_BANKS - 1, Number(bank) || 0));
  const p = Math.max(0, Math.min(PATCHES_PER_BANK - 1, Number(patchNum) || 0));
  return `${BANK_LETTERS[b]}-${p + 1}`;
}

export function formatSlotIndex(index) {
  const idx = Math.max(0, Math.min(TOTAL_SINGLES - 1, Number(index) || 0));
  return formatSlotCode(Math.floor(idx / PATCHES_PER_BANK), idx % PATCHES_PER_BANK);
}

export function formatSigned50(v) {
  const n = Math.round(v) - 50;
  return n > 0 ? `+${n}` : String(n);
}

export function formatCoarse(v) {
  const n = Math.round(v) - 24;
  return n > 0 ? `+${n} st` : `${n} st`;
}

export function formatWave(v) {
  const idx = Math.max(0, Math.min(255, Math.round(v)));
  return `${String(idx + 1).padStart(3, '0')} ${WAVE_NAMES[idx] || 'Wave'}`;
}

export function formatFixedKey(v) {
  const n = Math.max(0, Math.min(115, Math.round(v)));
  return `${NOTE_NAMES[n % 12]}${Math.floor(n / 12) - 2}`;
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
    const c = bytes[i] & 0x7f;
    out += c >= 0x20 && c <= 0x7e ? String.fromCharCode(c) : ' ';
  }
  return out.trimEnd();
}

export function writeNameToBytes(bytes, name) {
  const padded = normalizeHardwareName(name);
  for (let i = 0; i < 10; i++) {
    bytes[i] = padded.charCodeAt(i) & 0x7f;
  }
}

export function computeChecksum(bytes) {
  let sum = 0xa5;
  for (let i = 0; i < 94; i++) {
    sum += bytes[i] & 0x7f;
  }
  return sum & 0x7f;
}

// ==================== COMPLETE SINGLE PARAMETER TABLE (94 PARAMETERS) ====================
function buildSourceParams(n) {
  const idx = n - 1; // 0..3
  const hero = n <= 2;
  const srcSec = hero ? 'hero' : 'deep-s34';
  const dcaSec = hero ? 'hero' : 'deep-s34';
  const extraSec = hero ? 'deep-src-extra' : 'deep-s34';
  const extraGrp = hero ? `s${n}-extra` : `s${n}-extra`;
  const abendGrp = hero ? 'abend-src' : `s${n}-extra`;
  const abendSec = hero ? 'hero' : 'deep-s34';

  return [
    // Mute bit in s14 (no 10H param# -> sent via 20H to D-16; inverted: raw 0 = Active/ON, raw 1 = Muted)
    {
      key: `s${n}mute`,
      name: `S${n} Active`,
      shortName: `S${n} On`,
      byte: 14,
      shift: idx,
      mask: 0x01,
      min: 0,
      max: 1,
      paramNo: null,
      subTarget: idx,
      invBool: true,
      control: 'toggle',
      section: srcSec,
      group: `s${n}-mute`,
      onLabel: 'On',
      offLabel: 'Muted',
      description: `Enable or mute Source ${n} (s14 bit ${idx}; updates live via D-16 Scratch dump)`,
    },
    {
      key: `s${n}wave`,
      name: `Wave`,
      shortName: `S${n} Wave`,
      byte: 26 + idx,
      hiByte: 22 + idx,
      min: 0,
      max: 255,
      paramNo: 21,
      subTarget: idx,
      control: 'slider',
      section: srcSec,
      group: `s${n}-main`,
      formatValue: formatWave,
      description: `Source ${n} 16-bit ROM waveform (1–256: DC, Kicks, Snares, Toms, Cymbals, Perc, Reverse, Body, Split)`,
    },
    {
      key: `s${n}coarse`,
      name: `Coarse`,
      shortName: `S${n} Coarse`,
      byte: 30 + idx,
      shift: 0,
      mask: 0x3f,
      min: 0,
      max: 48,
      paramNo: 22,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      section: srcSec,
      group: `s${n}-main`,
      formatValue: formatCoarse,
      description: `Source ${n} coarse pitch (−24 to +24 semitones)`,
    },
    {
      key: `s${n}fine`,
      name: `Fine`,
      shortName: `S${n} Fine`,
      byte: 38 + idx,
      min: 0,
      max: 100,
      paramNo: 25,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      section: srcSec,
      group: `s${n}-main`,
      formatValue: formatSigned50,
      description: `Source ${n} fine pitch (−50 to +50)`,
    },
    {
      key: `s${n}delay`,
      name: hero ? `S${n} Start Delay` : `Start Delay`,
      shortName: `S${n} Delay`,
      byte: 18 + idx,
      min: 0,
      max: 100,
      paramNo: 20,
      subTarget: idx,
      control: 'slider',
      section: abendSec,
      group: abendGrp,
      description: `Source ${n} onset delay (0–100) for flam, layered transient, or slapback effects`,
    },
    {
      key: `s${n}abendsw`,
      name: hero ? `S${n} A.Bend` : `Auto-Bend`,
      shortName: `S${n} A.Bend`,
      byte: 42 + idx,
      shift: 1,
      mask: 0x01,
      min: 0,
      max: 1,
      paramNo: 26,
      subTarget: idx,
      control: 'toggle',
      section: abendSec,
      group: abendGrp,
      onLabel: 'On',
      offLabel: 'Off',
      description: `Enable Pitch Auto-Bend envelope on Source ${n} (s${42 + idx} bit 1)`,
    },
    // DCA (Green)
    {
      key: `s${n}level`,
      name: `Level`,
      shortName: `S${n} Level`,
      byte: 46 + idx,
      min: 0,
      max: 100,
      paramNo: 28,
      subTarget: idx,
      control: 'slider',
      section: dcaSec,
      group: `dca${n}`,
      description: `DCA ${n} output level (0–100)`,
    },
    {
      key: `s${n}attack`,
      name: `Attack`,
      shortName: `S${n} Atk`,
      byte: 50 + idx,
      min: 0,
      max: 100,
      paramNo: 29,
      subTarget: idx,
      control: 'slider',
      section: dcaSec,
      group: `dca${n}`,
      description: `DCA ${n} envelope attack time`,
    },
    {
      key: `s${n}decay`,
      name: `Decay`,
      shortName: `S${n} Dcy`,
      byte: 54 + idx,
      min: 0,
      max: 100,
      paramNo: 30,
      subTarget: idx,
      control: 'slider',
      section: dcaSec,
      group: `dca${n}`,
      description: `DCA ${n} envelope decay time`,
    },
    {
      key: `s${n}sustain`,
      name: `Sustain`,
      shortName: `S${n} Sus`,
      byte: 58 + idx,
      min: 0,
      max: 100,
      paramNo: 31,
      subTarget: idx,
      control: 'slider',
      section: dcaSec,
      group: `dca${n}`,
      description: `DCA ${n} envelope sustain level`,
    },
    {
      key: `s${n}release`,
      name: `Release`,
      shortName: `S${n} Rel`,
      byte: 62 + idx,
      min: 0,
      max: 100,
      paramNo: 32,
      subTarget: idx,
      control: 'slider',
      section: dcaSec,
      group: `dca${n}`,
      description: `DCA ${n} envelope release time`,
    },
    {
      key: `s${n}veldepth`,
      name: `Vel → Level`,
      shortName: `S${n} Vel→Lvl`,
      byte: 66 + idx,
      min: 0,
      max: 100,
      paramNo: 33,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      section: dcaSec,
      group: `dca${n}`,
      formatValue: formatSigned50,
      description: `Velocity sensitivity of DCA ${n} level (−50 to +50)`,
    },
    // Deep Dive Extras per Source
    {
      key: `s${n}keytrack`,
      name: `Fixed Key`,
      shortName: `S${n} FixKey`,
      byte: 30 + idx,
      shift: 6,
      mask: 0x01,
      min: 0,
      max: 1,
      paramNo: 23,
      subTarget: idx,
      invBool: true, // HW bit 6 = Key Track (1=Key Track ON / Fixed OFF, 0=Fixed Key ON)
      control: 'toggle',
      inlineWithSlider: `s${n}fix`,
      section: extraSec,
      group: extraGrp,
      onLabel: 'Fixed',
      offLabel: 'Track',
      description: `Lock Source ${n} to a fixed pitch instead of tracking the keyboard (HW bit 6: 0=Fixed Key, 1=Key Track)`,
    },
    {
      key: `s${n}fix`,
      name: `Fixed Key Pitch`,
      shortName: `S${n} FixPitch`,
      byte: 34 + idx,
      min: 0,
      max: 115,
      paramNo: 24,
      subTarget: idx,
      control: 'slider',
      inlineToggleId: `s${n}keytrack`,
      section: extraSec,
      group: extraGrp,
      formatValue: formatFixedKey,
      description: `Fixed pitch note (C-2 to G7) when Source ${n} Fixed Key is ON`,
    },
    {
      key: `s${n}velcurve`,
      name: `Vel Curve`,
      shortName: `S${n} VelCrv`,
      byte: 42 + idx,
      shift: 2,
      mask: 0x07,
      min: 0,
      max: 7,
      paramNo: 27,
      subTarget: idx,
      control: 'slider',
      section: extraSec,
      group: extraGrp,
      options: VEL_CURVE_LABELS,
      description: `Source ${n} velocity response curve (1–8)`,
    },
    {
      key: `s${n}veldecay`,
      name: `OnVel → Decay`,
      shortName: `S${n} Vel→Dcy`,
      byte: 70 + idx,
      min: 0,
      max: 100,
      paramNo: 34,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      section: extraSec,
      group: extraGrp,
      formatValue: formatSigned50,
      description: `Note-On velocity modulation of DCA ${n} decay time (−50 to +50)`,
    },
  ];
}

function buildFilterParams(f) {
  const idx = f - 1; // 0=F1, 1=F2
  const sec = f === 1 ? 'hero' : 'deep-s34';
  const mainGrp = `dcf${f}-main`;
  const envGrp = `dcf${f}-env`;

  return [
    {
      key: `f${f}cutoff`,
      name: `Cutoff`,
      shortName: `DCF${f} Cut`,
      byte: 74 + idx,
      min: 0,
      max: 100,
      paramNo: 35,
      subTarget: idx,
      control: 'slider',
      section: sec,
      group: mainGrp,
      description: `DCF ${f} low-pass filter cutoff frequency (0–100)`,
    },
    {
      key: `f${f}reso`,
      name: `Resonance`,
      shortName: `DCF${f} Res`,
      byte: 76 + idx,
      shift: 0,
      mask: 0x07,
      min: 0,
      max: 7,
      paramNo: 36,
      subTarget: idx,
      control: 'slider',
      formatValue: (v) => String(Math.round(v) + 1),
      section: sec,
      group: mainGrp,
      description: `DCF ${f} filter resonance (1–8)`,
    },
    {
      key: `f${f}velcut`,
      name: `Vel → Cutoff`,
      shortName: `DCF${f} Vel→Cut`,
      byte: 78 + idx,
      min: 0,
      max: 100,
      paramNo: 37,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      formatValue: formatSigned50,
      section: sec,
      group: mainGrp,
      description: `Velocity modulation of DCF ${f} cutoff (−50 to +50)`,
    },
    {
      key: `f${f}envdep`,
      name: `Env Depth`,
      shortName: `DCF${f} EnvDep`,
      byte: 80 + idx,
      min: 0,
      max: 100,
      paramNo: 38,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      formatValue: formatSigned50,
      section: sec,
      group: mainGrp,
      description: `DCF ${f} filter envelope depth (−50 to +50)`,
    },
    {
      key: `f${f}envvel`,
      name: `Vel → Env Depth`,
      shortName: `DCF${f} Vel→Env`,
      byte: 82 + idx,
      min: 0,
      max: 100,
      paramNo: 39,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      formatValue: formatSigned50,
      section: sec,
      group: mainGrp,
      description: `Velocity modulation of DCF ${f} envelope depth (−50 to +50)`,
    },
    {
      key: `f${f}attack`,
      name: `Attack`,
      shortName: `DCF${f} Atk`,
      byte: 84 + idx,
      min: 0,
      max: 100,
      paramNo: 40,
      subTarget: idx,
      control: 'slider',
      section: sec,
      group: envGrp,
      description: `DCF ${f} envelope attack time`,
    },
    {
      key: `f${f}decay`,
      name: `Decay`,
      shortName: `DCF${f} Dcy`,
      byte: 86 + idx,
      min: 0,
      max: 100,
      paramNo: 41,
      subTarget: idx,
      control: 'slider',
      section: sec,
      group: envGrp,
      description: `DCF ${f} envelope decay time`,
    },
    {
      key: `f${f}sustain`,
      name: `Sustain`,
      shortName: `DCF${f} Sus`,
      byte: 88 + idx,
      min: 0,
      max: 100,
      paramNo: 42,
      subTarget: idx,
      control: 'slider',
      section: sec,
      group: envGrp,
      description: `DCF ${f} envelope sustain level`,
    },
    {
      key: `f${f}release`,
      name: `Release`,
      shortName: `DCF${f} Rel`,
      byte: 90 + idx,
      min: 0,
      max: 100,
      paramNo: 43,
      subTarget: idx,
      control: 'slider',
      section: sec,
      group: envGrp,
      description: `DCF ${f} envelope release time`,
    },
    {
      key: `f${f}veldecay`,
      name: `OnVel → Decay`,
      shortName: `DCF${f} Vel→Dcy`,
      byte: 92 + idx,
      min: 0,
      max: 100,
      paramNo: 44,
      subTarget: idx,
      control: 'slider',
      bipolar: true,
      formatValue: formatSigned50,
      section: sec,
      group: envGrp,
      description: `Note-On velocity modulation of DCF ${f} envelope decay (−50 to +50)`,
    },
  ];
}

export const PARAMETERS = [
  // Common (Violet Voice Mode & Output)
  {
    key: 'sourcemode',
    name: 'Source Mode',
    shortName: 'Mode',
    byte: 13,
    shift: 0,
    mask: 0x03,
    min: 0,
    max: 2,
    paramNo: 13,
    subTarget: 0,
    control: 'segmented',
    options: SOURCE_MODES,
    section: 'hero',
    group: 'voice',
    description: 'One = S1+S2 -> DCF1 (full poly); Twin = S1 -> DCF1, S2 -> DCF2; Double = S1+S2 -> DCF1, S3+S4 -> DCF2',
  },
  {
    key: 'polymode',
    name: 'Poly Mode',
    shortName: 'Poly',
    byte: 13,
    shift: 2,
    mask: 0x03,
    min: 0,
    max: 2,
    paramNo: 14,
    subTarget: 0,
    control: 'segmented',
    options: POLY_MODES,
    section: 'hero',
    group: 'voice',
    description: 'Voice allocation: Poly 1, Poly 2, or Solo (monophonic choke)',
  },
  {
    key: 'volume',
    name: 'Volume',
    shortName: 'Volume',
    byte: 10,
    min: 0,
    max: 100,
    paramNo: 10,
    subTarget: 0,
    control: 'slider',
    section: 'hero',
    group: 'voice',
    description: 'Single patch master output volume (0–100)',
  },
  {
    key: 'ams1s2',
    name: 'AM S1 → S2',
    shortName: 'AM 1→2',
    byte: 13,
    shift: 4,
    mask: 0x01,
    min: 0,
    max: 1,
    paramNo: 15,
    subTarget: 0,
    control: 'toggle',
    onLabel: 'On',
    offLabel: 'Off',
    section: 'hero',
    group: 'voice',
    description: 'Ring/Amplitude modulation of Source 2 by Source 1 (great for metallic percussion)',
  },
  {
    key: 'submix',
    name: 'Submix',
    shortName: 'Submix',
    byte: 12,
    shift: 0,
    mask: 0x07,
    min: 0,
    max: 7,
    paramNo: 12,
    subTarget: 0,
    control: 'slider',
    options: SUBMIX_CHANNELS,
    section: 'hero',
    group: 'voice',
    description: 'Submix bus A–H (routed to stereo Pan or Individual Outs I1–I6 via Output Patch)',
  },
  {
    key: 'outpatch',
    name: 'Output Patch',
    shortName: 'Out Patch',
    byte: 11,
    shift: 0,
    mask: 0x0f,
    min: 0,
    max: 15,
    paramNo: 11,
    subTarget: 0,
    control: 'slider',
    options: OUTPUT_PATCH_LABELS,
    section: 'hero',
    group: 'voice',
    description: 'Output Patch 1–16 (defines stereo Pan / Individual Out routing for Submix A–H)',
  },
  {
    key: 'ams3s4',
    name: 'AM S3 → S4',
    shortName: 'AM 3→4',
    byte: 13,
    shift: 5,
    mask: 0x01,
    min: 0,
    max: 1,
    paramNo: 16,
    subTarget: 0,
    control: 'toggle',
    onLabel: 'On',
    offLabel: 'Off',
    section: 'deep-src-extra',
    group: 'extra-common',
    description: 'Ring/Amplitude modulation of Source 4 by Source 3 (active in Double mode)',
  },

  // Pitch Auto-Bend (Amber)
  {
    key: 'abtime',
    name: 'Auto-Bend Time',
    shortName: 'A.Bend Time',
    byte: 15,
    min: 0,
    max: 100,
    paramNo: 17,
    subTarget: 0,
    control: 'slider',
    section: 'hero',
    group: 'abend-main',
    description: 'Pitch Auto-Bend sweep duration (0–100) — shapes kick/tom pitch drop',
  },
  {
    key: 'abdepth',
    name: 'Auto-Bend Depth',
    shortName: 'A.Bend Dep',
    byte: 16,
    min: 0,
    max: 100,
    paramNo: 18,
    subTarget: 0,
    control: 'slider',
    bipolar: true,
    formatValue: formatSigned50,
    section: 'hero',
    group: 'abend-main',
    description: 'Pitch Auto-Bend initial offset (−50 to +50; positive starts high and drops into the pitch)',
  },
  {
    key: 'abvel',
    name: 'Vel → Depth',
    shortName: 'Vel→A.Bend',
    byte: 17,
    min: 0,
    max: 100,
    paramNo: 19,
    subTarget: 0,
    control: 'slider',
    bipolar: true,
    formatValue: formatSigned50,
    section: 'hero',
    group: 'abend-main',
    description: 'Velocity modulation of Pitch Auto-Bend depth (−50 to +50)',
  },

  // Sources 1..4 & DCAs 1..4
  ...buildSourceParams(1),
  ...buildSourceParams(2),
  ...buildSourceParams(3),
  ...buildSourceParams(4),

  // Filters DCF 1 & DCF 2
  ...buildFilterParams(1),
  ...buildFilterParams(2),
];

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));

// ==================== BYTE-LEVEL ACCESSORS ====================
export function getParamValue(patch, p) {
  const bytes = patch.bytes;
  if (p.hiByte !== undefined) {
    const msb = bytes[p.hiByte] & 0x01;
    const lsb = bytes[p.byte] & 0x7f;
    return (msb << 7) | lsb;
  }
  const shift = p.shift ?? 0;
  const mask = p.mask ?? 0x7f;
  const raw = (bytes[p.byte] >> shift) & mask;
  const clamped = Math.max(p.min, Math.min(p.max, raw));
  return p.invBool ? (clamped ? 0 : 1) : clamped;
}

export function setParamValue(patch, p, val) {
  const clamped = Math.max(p.min, Math.min(p.max, Math.round(Number(val) || 0)));
  const prev = getParamValue(patch, p);
  const hwVal = p.invBool ? (clamped ? 0 : 1) : clamped;
  const bytes = patch.bytes;

  if (p.hiByte !== undefined) {
    bytes[p.hiByte] = (bytes[p.hiByte] & ~0x01) | ((hwVal >> 7) & 0x01);
    bytes[p.byte] = hwVal & 0x7f;
  } else {
    const shift = p.shift ?? 0;
    const mask = p.mask ?? 0x7f;
    bytes[p.byte] = (bytes[p.byte] & ~(mask << shift)) | ((hwVal & mask) << shift);
  }
  bytes[94] = computeChecksum(bytes);
  return { value: clamped, changed: clamped !== prev };
}

export function getRawHwParamValue(patch, p) {
  const uiVal = getParamValue(patch, p);
  return p.invBool ? (uiVal ? 0 : 1) : uiVal;
}

// ==================== INIT TEMPLATES ====================
export function createInitPatch(template = 'kick') {
  const bytes = new Uint8Array(RAW_SINGLE_BYTES);
  const patch = { name: 'Init Kick', bytes };

  // Neutral baseline across all 95 bytes
  writeNameToBytes(bytes, 'Init Kick');
  bytes[10] = 95; // Volume
  bytes[11] = 0; // Output Patch 1
  bytes[12] = 0; // Submix A
  bytes[13] = 0; // ONE, PLY1, AM off
  bytes[14] = 0x0c; // S1 & S2 Active (0), S3 & S4 Muted (1)
  bytes[15] = 0; // Auto-Bend Time
  bytes[16] = 50; // Auto-Bend Depth (0)
  bytes[17] = 50; // Auto-Bend Vel->Depth (0)

  for (let i = 0; i < 4; i++) {
    bytes[18 + i] = 0; // Start Delay
    bytes[22 + i] = 0; // Wave MSB
    bytes[26 + i] = 42; // Wave 043 DRY KICK
    bytes[30 + i] = 0x40 | 24; // Key Track ON (bit 6 = 1), Coarse = 24 (0 st)
    bytes[34 + i] = 60; // Fixed Key C3
    bytes[38 + i] = 50; // Fine 0
    bytes[42 + i] = 0; // A.Bend OFF, Vel Curve 1
    bytes[46 + i] = i < 2 ? 95 : 0; // DCA Level
    bytes[50 + i] = 0; // DCA Attack
    bytes[54 + i] = 52; // DCA Decay
    bytes[58 + i] = 0; // DCA Sustain (percussive)
    bytes[62 + i] = 38; // DCA Release
    bytes[66 + i] = 70; // Vel -> Level (+20)
    bytes[70 + i] = 50; // OnVel -> Decay (0)
  }

  for (let f = 0; f < 2; f++) {
    bytes[74 + f] = 96; // DCF Cutoff (open)
    bytes[76 + f] = 0; // Resonance 1
    bytes[78 + f] = 50; // Vel -> Cutoff (0)
    bytes[80 + f] = 50; // Env Depth (0)
    bytes[82 + f] = 50; // Env Vel Depth (0)
    bytes[84 + f] = 0; // Attack
    bytes[86 + f] = 45; // Decay
    bytes[88 + f] = 50; // Sustain
    bytes[90 + f] = 40; // Release
    bytes[92 + f] = 50; // OnVel -> Decay (0)
  }

  const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

  if (template === 'kick') {
    patch.name = 'Init Kick';
    writeNameToBytes(bytes, patch.name);
    set('sourcemode', 0); // One
    set('s1mute', 1);
    set('s2mute', 1);
    set('s3mute', 0);
    set('s4mute', 0);
    set('s1wave', 42); // 043 DRY KICK
    set('s2wave', 41); // 042 SUB WOOFER
    set('s1level', 100);
    set('s2level', 74);
    set('s1decay', 54);
    set('s2decay', 64);
    set('s1release', 36);
    set('s2release', 44);
    set('abtime', 14);
    set('abdepth', 64); // +14 pitch punch
    set('s1abendsw', 1);
    set('s2abendsw', 1);
    set('f1cutoff', 92);
  } else if (template === 'snare') {
    patch.name = 'Init Snare';
    writeNameToBytes(bytes, patch.name);
    set('sourcemode', 1); // Twin (S1->F1, S2->F2)
    set('s1mute', 1);
    set('s2mute', 1);
    set('s3mute', 0);
    set('s4mute', 0);
    set('s1wave', 51); // 052 7 MAPLE SN
    set('s2wave', 115); // 116 WHITE NOISE
    set('s1level', 100);
    set('s2level', 42);
    set('s1decay', 52);
    set('s2decay', 38);
    set('s1release', 38);
    set('s2release', 26);
    set('f1cutoff', 95);
    set('f2cutoff', 78);
    set('f2reso', 2);
    set('f2velcut', 68);
  } else if (template === 'perc') {
    patch.name = 'Init Perc';
    writeNameToBytes(bytes, patch.name);
    set('sourcemode', 0); // One
    set('s1mute', 1);
    set('s2mute', 1);
    set('s3mute', 0);
    set('s4mute', 0);
    set('s1wave', 77); // 078 CONGA OPEN
    set('s2wave', 87); // 088 WOOD BLOCK
    set('s1level', 100);
    set('s2level', 44);
    set('s1decay', 58);
    set('s2decay', 34);
    set('s1release', 42);
    set('s2release', 24);
    set('abtime', 10);
    set('abdepth', 58); // +8 subtle pitch attack
    set('s1abendsw', 1);
    set('f1cutoff', 94);
  }

  bytes[94] = computeChecksum(bytes);
  return patch;
}

export function clonePatch(src) {
  const bytes = new Uint8Array(RAW_SINGLE_BYTES);
  if (src?.bytes) {
    bytes.set(src.bytes.slice(0, RAW_SINGLE_BYTES));
  }
  const name =
    typeof src?.name === 'string' && src.name.length > 0
      ? src.name.slice(0, 10)
      : readNameFromBytes(bytes);
  writeNameToBytes(bytes, name);
  bytes[94] = computeChecksum(bytes);
  return { name: name.trimEnd(), bytes };
}

// ==================== SYSEX ENCODERS & DECODERS ====================
export function encodeParamSysEx(channel, p, uiVal) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const hwVal = p.invBool ? (uiVal ? 0 : 1) : Math.round(Number(uiVal) || 0);
  const sub1 = p.paramNo & 0x7f;
  const sub2 = (((p.subTarget ?? 0) & 0x03) << 1) | ((hwVal >> 7) & 0x01);
  const data = hwVal & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_PARAM_SEND,
    GROUP_SYNTH,
    MACHINE_XD5,
    sub1,
    sub2,
    data,
    0xf7,
  ]);
}

export function encodePatchSysEx(patch, slotIndex = SCRATCH_SLOT, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x02 : 0x00;
  const sub2 = Math.max(0, Math.min(TOTAL_SINGLES - 1, Number(slotIndex) || 0)) & 0x7f;

  const bytes = new Uint8Array(RAW_SINGLE_BYTES);
  bytes.set(patch.bytes.subarray(0, RAW_SINGLE_BYTES));
  writeNameToBytes(bytes, patch.name || readNameFromBytes(bytes));
  bytes[94] = computeChecksum(bytes);

  const out = new Uint8Array(SYSEX_LENGTH);
  out[0] = 0xf0;
  out[1] = KAWAI_MFR_ID;
  out[2] = ch;
  out[3] = FN_DUMP_ONE;
  out[4] = GROUP_SYNTH;
  out[5] = MACHINE_XD5;
  out[6] = sub1;
  out[7] = sub2;
  out.set(bytes, SYSEX_HEADER_LEN);
  out[SYSEX_LENGTH - 1] = 0xf7;
  return out;
}

export function encodeRequestPatch(slotIndex, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x02 : 0x00;
  const sub2 = Math.max(0, Math.min(TOTAL_SINGLES - 1, Number(slotIndex) || 0)) & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_REQ_ONE,
    GROUP_SYNTH,
    MACHINE_XD5,
    sub1,
    sub2,
    0xf7,
  ]);
}

export function encodeProgramChange(channel, slotIndex) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const pc = Math.max(0, Math.min(TOTAL_SINGLES - 1, Number(slotIndex) || 0)) & 0x7f;
  return new Uint8Array([0xc0 | ch, pc]);
}

export function decodePatchSysEx(data) {
  if (!data || data.length !== SYSEX_LENGTH) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[3] !== FN_DUMP_ONE ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[SYSEX_LENGTH - 1] !== 0xf7
  ) {
    return null;
  }
  const sub1 = data[6];
  const sub2 = data[7];
  if ((sub1 !== 0x00 && sub1 !== 0x02) || sub2 > 63) return null;

  const bytes = new Uint8Array(RAW_SINGLE_BYTES);
  bytes.set(data.subarray(SYSEX_HEADER_LEN, SYSEX_HEADER_LEN + RAW_SINGLE_BYTES));
  const expected = computeChecksum(bytes);
  const checksumOk = (bytes[94] & 0x7f) === expected;
  const name = readNameFromBytes(bytes);

  return {
    channel: (data[2] & 0x0f) + 1,
    external: sub1 === 0x02,
    slotIndex: sub2,
    bank: Math.floor(sub2 / PATCHES_PER_BANK),
    patchNum: sub2 % PATCHES_PER_BANK,
    checksumOk,
    patch: { name, bytes },
  };
}

/**
 * Decode 21H All-Singles Block Dump (6,089 bytes) or 22H All Data Dump (13,481 bytes),
 * returning up to 64 Single patches (A-1..D-16).
 */
export function decodeBlockSinglesSysEx(data) {
  if (!data || data.length < SYSEX_HEADER_LEN + RAW_SINGLE_BYTES + 1) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[data.length - 1] !== 0xf7
  ) {
    return null;
  }
  const fn = data[3];
  const sub1 = data[6];
  const sub2 = data[7];
  const isBlockSingles = fn === FN_DUMP_BLOCK && (sub1 === 0x00 || sub1 === 0x02) && sub2 === 0x00;
  const isAllDump = fn === FN_DUMP_ALL && (sub1 === 0x00 || sub1 === 0x02) && sub2 === 0x00;
  if (!isBlockSingles && !isAllDump) return null;

  const minBytes = SYSEX_HEADER_LEN + TOTAL_SINGLES * RAW_SINGLE_BYTES + 1;
  if (data.length < minBytes) return null;

  const patches = [];
  for (let i = 0; i < TOTAL_SINGLES; i++) {
    const start = SYSEX_HEADER_LEN + i * RAW_SINGLE_BYTES;
    const bytes = new Uint8Array(RAW_SINGLE_BYTES);
    bytes.set(data.subarray(start, start + RAW_SINGLE_BYTES));
    const name = readNameFromBytes(bytes);
    patches.push({
      slotIndex: i,
      bank: Math.floor(i / PATCHES_PER_BANK),
      patchNum: i % PATCHES_PER_BANK,
      name,
      bytes,
    });
  }
  return patches;
}

export function decodeWriteStatusSysEx(data) {
  if (!data || data.length !== 7) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[6] !== 0xf7
  ) {
    return null;
  }
  switch (data[3]) {
    case FN_WRITE_COMPLETE:
      return { kind: 'ok', message: 'Write Complete (40H)' };
    case FN_WRITE_ERROR:
      return { kind: 'error', message: 'Write Error (41H) — checksum or data rejected by XD-5' };
    case FN_WRITE_PROTECT:
      return { kind: 'protect', message: 'Write Protected (42H) — turn INT PROTECT OFF on XD-5' };
    case FN_WRITE_NOCARD:
      return { kind: 'nocard', message: 'No Card (43H) — external RAM card not inserted' };
    default:
      return null;
  }
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

// ==================== KIT & OUTPUT PATCH PROTOCOL (PHASE 2) ====================
export const TOTAL_KITS = 16; // K01..K16 (0..15 -> sub2 64..79)
export const KIT_SUB2_BASE = 64; // 0x40
export const KIT_SCRATCH_SLOT = 15; // K16 reserved as live Kit Scratch (PC 79)
export const MAX_USER_KIT_SLOT = 14; // K15
export const KIT_KEYS = 88; // Key 1 (A-1, MIDI 21) .. Key 88 (C7, MIDI 108)
export const KIT_FIRST_MIDI_NOTE = 21; // A-1
export const RAW_KIT_BYTES = 453; // k0..k452 (k452 = checksum)
export const KIT_SYSEX_LENGTH = SYSEX_HEADER_LEN + RAW_KIT_BYTES + 1; // 462 bytes

export const TOTAL_OUTPUTS = 16; // Out 1..16 (sub1=01H Int / 03H Ext, sub2=0..15)
export const RAW_OUTPUT_BYTES = 9; // o0..o8 (o8 = checksum)
export const OUTPUT_SYSEX_LENGTH = SYSEX_HEADER_LEN + RAW_OUTPUT_BYTES + 1; // 18 bytes

export const KIT_PARAM_VOLUME = 55;
export const KIT_PARAM_OUTPATCH = 56;
export const KIT_PARAM_SINGLE = 57;
export const KIT_PARAM_PITCH = 58;
export const KIT_PARAM_TUNE = 59;
export const KIT_PARAM_LEVEL = 60;
export const KIT_PARAM_SUBMIX = 61;
export const OUTPUT_PARAM_ROUTING = 62; // 0x3E

export function formatKitCode(kitIndex) {
  const idx = Math.max(0, Math.min(TOTAL_KITS - 1, Number(kitIndex) || 0));
  return `K${String(idx + 1).padStart(2, '0')}`;
}

export function formatKitKeyNote(keyIndex) {
  const idx = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
  const midi = KIT_FIRST_MIDI_NOTE + idx;
  return `${NOTE_NAMES[midi % 12]}${Math.floor(midi / 12) - 2}`;
}

export function formatKitKeyMidiNote(keyIndex) {
  const idx = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
  return KIT_FIRST_MIDI_NOTE + idx;
}

// Verified on real XD-5 hardware LCD:
//   0..14 = Stereo Main L/R Pan (L7..Center(7)..R7)
//   15..20 = Individual Outputs I1..I6 (manual p.9 misprinted 0..15 / 16..21; 21 clamps to I6)
export function formatOutputRouting(val) {
  const v = Math.max(0, Math.min(20, Math.round(Number(val) || 0)));
  if (v >= 15) return `Ind I${v - 14}`;
  if (v === 7) return 'Center';
  if (v < 7) return `L${7 - v}`;
  return `R${v - 7}`;
}

export function computeKitChecksum(bytes) {
  let sum = 0xa5;
  for (let i = 0; i < RAW_KIT_BYTES - 1; i++) {
    sum += bytes[i] & 0x7f;
  }
  return sum & 0x7f;
}

export function computeOutputChecksum(bytes) {
  let sum = 0xa5;
  for (let i = 0; i < RAW_OUTPUT_BYTES - 1; i++) {
    sum += bytes[i] & 0x7f;
  }
  return sum & 0x7f;
}

export function getKitCommon(kit) {
  return {
    volume: kit.bytes[10] & 0x7f,
    outPatch: kit.bytes[11] & 0x0f,
  };
}

export function setKitCommon(kit, { volume, outPatch }) {
  if (volume !== undefined) {
    kit.bytes[10] = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
  }
  if (outPatch !== undefined) {
    kit.bytes[11] = Math.max(0, Math.min(15, Math.round(Number(outPatch) || 0)));
  }
  kit.bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(kit.bytes);
}

// Verified on real XD-5 hardware ("UNIVERSKIT" K01 dump):
// Despite Kawai's printed manual listing [Single, Pitch, Tune, Level, Submix],
// the actual 5-byte 20H key record wire order is:
//   +0: Single (0..63) · +1: Submix (0..7) · +2: Level (0..100) · +3: Pitch (0..115) · +4: Tune (0..100)
// (10H Parameter Send numbers remain P57=Single, P58=Pitch, P59=Tune, P60=Level, P61=Submix.)
export function getKitKey(kit, keyIndex) {
  const idx = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
  const off = 12 + idx * 5;
  const b = kit.bytes;
  return {
    single: Math.min(63, b[off] & 0x3f),
    submix: Math.min(7, b[off + 1] & 0x07),
    level: Math.min(100, b[off + 2] & 0x7f),
    pitch: Math.min(115, b[off + 3] & 0x7f),
    tune: Math.min(100, b[off + 4] & 0x7f),
  };
}

export function setKitKeyField(kit, keyIndex, field, rawVal) {
  const idx = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
  const off = 12 + idx * 5;
  const b = kit.bytes;
  let val = Math.round(Number(rawVal) || 0);
  let byteIdx = off;
  if (field === 'single') {
    val = Math.max(0, Math.min(63, val));
    byteIdx = off;
  } else if (field === 'submix') {
    val = Math.max(0, Math.min(7, val));
    byteIdx = off + 1;
  } else if (field === 'level') {
    val = Math.max(0, Math.min(100, val));
    byteIdx = off + 2;
  } else if (field === 'pitch') {
    val = Math.max(0, Math.min(115, val));
    byteIdx = off + 3;
  } else if (field === 'tune') {
    val = Math.max(0, Math.min(100, val));
    byteIdx = off + 4;
  }
  const prev = b[byteIdx];
  b[byteIdx] = val;
  b[RAW_KIT_BYTES - 1] = computeKitChecksum(b);
  return { value: val, changed: prev !== val };
}

export const KIT_COMMON_PARAMETERS = [
  {
    key: 'kitVolume',
    name: 'Kit Volume',
    shortName: 'Kit Vol',
    byte: 10,
    min: 0,
    max: 100,
    paramNo: KIT_PARAM_VOLUME,
    control: 'slider',
    section: 'kit-common',
    group: 'kit-common',
    description: 'Master output level for this Drum Kit (0–100)',
  },
  {
    key: 'kitOutPatch',
    name: 'Output Patch',
    shortName: 'Out Patch',
    byte: 11,
    min: 0,
    max: 15,
    paramNo: KIT_PARAM_OUTPATCH,
    control: 'slider',
    options: OUTPUT_PATCH_LABELS,
    section: 'kit-common',
    group: 'kit-common',
    description: 'Output Patch 1–16 defining Pan / Individual Out (I1–I6) routing for Submix A–H',
  },
];

export function createInitKit(template = 'std') {
  const bytes = new Uint8Array(RAW_KIT_BYTES);
  const name = template === 'blank' ? 'Blank Kit' : 'Init Kit';
  writeNameToBytes(bytes, name);
  bytes[10] = 95; // Kit Volume
  bytes[11] = 0; // Output Patch 1

  // Baseline all 88 keys cleanly at Level 0 (silent) with neutral Pitch/Tune
  // Wire order: [+0 Single, +1 Submix, +2 Level, +3 Pitch, +4 Tune]
  for (let i = 0; i < KIT_KEYS; i++) {
    const off = 12 + i * 5;
    bytes[off] = 0; // Single A-1
    bytes[off + 1] = 0; // Submix A
    bytes[off + 2] = 0; // Level 0 (silent)
    bytes[off + 3] = 60; // Pitch C3
    bytes[off + 4] = 50; // Tune 0
  }

  const mapKey = (midiNote, single, { pitch = 60, tune = 50, level = 95, submix = 0 } = {}) => {
    const idx = midiNote - KIT_FIRST_MIDI_NOTE;
    if (idx < 0 || idx >= KIT_KEYS) return;
    const off = 12 + idx * 5;
    bytes[off] = single & 0x3f;
    bytes[off + 1] = submix & 0x07;
    bytes[off + 2] = level & 0x7f;
    bytes[off + 3] = pitch & 0x7f;
    bytes[off + 4] = tune & 0x7f;
  };

  if (template === 'blank') {
    // Minimal starter: C2 (MIDI 36) Kick only
    mapKey(36, 0, { pitch: 60, level: 100, submix: 0 });
  } else {
    // GM-style starter layout across MIDI 35..60
    mapKey(35, 0, { pitch: 58, level: 96, submix: 0 }); // Acoustic BD -> A-1
    mapKey(36, 0, { pitch: 60, level: 100, submix: 0 }); // Kick -> A-1
    mapKey(37, 1, { pitch: 64, level: 88, submix: 1 }); // Side Stick -> A-2
    mapKey(38, 1, { pitch: 60, level: 100, submix: 1 }); // Snare -> A-2
    mapKey(39, 2, { pitch: 62, level: 90, submix: 3 }); // Clap / Perc -> A-3
    mapKey(40, 1, { pitch: 57, level: 96, submix: 1 }); // Snare 2 -> A-2
    mapKey(41, 2, { pitch: 52, level: 92, submix: 4 }); // Low Tom -> A-3
    mapKey(42, 3, { pitch: 60, level: 88, submix: 2 }); // Closed HH -> A-4
    mapKey(43, 2, { pitch: 55, level: 92, submix: 4 }); // Mid-Low Tom
    mapKey(44, 3, { pitch: 58, level: 84, submix: 2 }); // Pedal HH
    mapKey(45, 2, { pitch: 58, level: 92, submix: 4 }); // Mid Tom
    mapKey(46, 4, { pitch: 60, level: 90, submix: 2 }); // Open HH -> A-5
    mapKey(47, 2, { pitch: 62, level: 92, submix: 4 }); // Hi-Mid Tom
    mapKey(48, 2, { pitch: 65, level: 92, submix: 4 }); // Hi Tom
    mapKey(49, 5, { pitch: 60, level: 90, submix: 5 }); // Crash -> A-6
    mapKey(51, 6, { pitch: 60, level: 86, submix: 5 }); // Ride -> A-7
    mapKey(56, 7, { pitch: 60, level: 88, submix: 6 }); // Cowbell / Perc -> A-8
    mapKey(60, 2, { pitch: 64, level: 90, submix: 6 }); // Hi Bongo / C4
  }

  bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(bytes);
  return { name, bytes };
}

export function cloneKit(src) {
  const bytes = new Uint8Array(RAW_KIT_BYTES);
  if (src?.bytes) {
    bytes.set(src.bytes.slice(0, RAW_KIT_BYTES));
  }
  const name =
    typeof src?.name === 'string' && src.name.length > 0
      ? src.name.slice(0, 10)
      : readNameFromBytes(bytes);
  writeNameToBytes(bytes, name);
  bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(bytes);
  return { name: name.trimEnd(), bytes };
}

export function encodeKitParamSysEx(channel, paramNo, keyIndex, val) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = Number(paramNo) & 0x7f;
  const sub2 = paramNo >= KIT_PARAM_SINGLE ? Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0)) & 0x7f : 0x00;
  const data = Math.max(0, Math.min(127, Math.round(Number(val) || 0))) & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_PARAM_SEND,
    GROUP_SYNTH,
    MACHINE_XD5,
    sub1,
    sub2,
    data,
    0xf7,
  ]);
}

export function encodeKitSysEx(kit, kitIndex = KIT_SCRATCH_SLOT, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x02 : 0x00;
  const idx = Math.max(0, Math.min(TOTAL_KITS - 1, Number(kitIndex) || 0));
  const sub2 = (KIT_SUB2_BASE + idx) & 0x7f;

  const bytes = new Uint8Array(RAW_KIT_BYTES);
  bytes.set(kit.bytes.subarray(0, RAW_KIT_BYTES));
  writeNameToBytes(bytes, kit.name || readNameFromBytes(bytes));
  bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(bytes);

  const out = new Uint8Array(KIT_SYSEX_LENGTH);
  out[0] = 0xf0;
  out[1] = KAWAI_MFR_ID;
  out[2] = ch;
  out[3] = FN_DUMP_ONE;
  out[4] = GROUP_SYNTH;
  out[5] = MACHINE_XD5;
  out[6] = sub1;
  out[7] = sub2;
  out.set(bytes, SYSEX_HEADER_LEN);
  out[KIT_SYSEX_LENGTH - 1] = 0xf7;
  return out;
}

export function encodeRequestKit(kitIndex, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x02 : 0x00;
  const idx = Math.max(0, Math.min(TOTAL_KITS - 1, Number(kitIndex) || 0));
  const sub2 = (KIT_SUB2_BASE + idx) & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_REQ_ONE,
    GROUP_SYNTH,
    MACHINE_XD5,
    sub1,
    sub2,
    0xf7,
  ]);
}

export function encodeKitProgramChange(channel, kitIndex, { external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const idx = Math.max(0, Math.min(TOTAL_KITS - 1, Number(kitIndex) || 0));
  const pc = ((external ? 80 : 64) + idx) & 0x7f;
  return new Uint8Array([0xc0 | ch, pc]);
}

export function decodeKitSysEx(data) {
  if (!data || data.length !== KIT_SYSEX_LENGTH) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[3] !== FN_DUMP_ONE ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[KIT_SYSEX_LENGTH - 1] !== 0xf7
  ) {
    return null;
  }
  const sub1 = data[6];
  const sub2 = data[7];
  if ((sub1 !== 0x00 && sub1 !== 0x02) || sub2 < KIT_SUB2_BASE || sub2 >= KIT_SUB2_BASE + TOTAL_KITS) {
    return null;
  }
  const bytes = new Uint8Array(RAW_KIT_BYTES);
  bytes.set(data.subarray(SYSEX_HEADER_LEN, SYSEX_HEADER_LEN + RAW_KIT_BYTES));
  const expected = computeKitChecksum(bytes);
  const checksumOk = (bytes[RAW_KIT_BYTES - 1] & 0x7f) === expected;
  const name = readNameFromBytes(bytes);
  return {
    channel: (data[2] & 0x0f) + 1,
    external: sub1 === 0x02,
    kitIndex: sub2 - KIT_SUB2_BASE,
    checksumOk,
    kit: { name, bytes },
  };
}

/**
 * Decode 21H All-Kits Block Dump (7,257 bytes) or 22H All Data Dump (13,481 bytes),
 * returning up to 16 Kits (K01..K16).
 */
export function decodeBlockKitsSysEx(data) {
  if (!data || data.length < SYSEX_HEADER_LEN + RAW_KIT_BYTES + 1) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[data.length - 1] !== 0xf7
  ) {
    return null;
  }
  const fn = data[3];
  const sub1 = data[6];
  const sub2 = data[7];
  const isBlockKits = fn === FN_DUMP_BLOCK && (sub1 === 0x00 || sub1 === 0x02) && sub2 === KIT_SUB2_BASE;
  const isAllDump = fn === FN_DUMP_ALL && (sub1 === 0x00 || sub1 === 0x02) && sub2 === 0x00;
  if (!isBlockKits && !isAllDump) return null;

  const baseOffset = isAllDump ? SYSEX_HEADER_LEN + TOTAL_SINGLES * RAW_SINGLE_BYTES : SYSEX_HEADER_LEN;
  const minBytes = baseOffset + TOTAL_KITS * RAW_KIT_BYTES + 1;
  if (data.length < minBytes) return null;

  const kits = [];
  for (let i = 0; i < TOTAL_KITS; i++) {
    const start = baseOffset + i * RAW_KIT_BYTES;
    const bytes = new Uint8Array(RAW_KIT_BYTES);
    bytes.set(data.subarray(start, start + RAW_KIT_BYTES));
    const name = readNameFromBytes(bytes);
    kits.push({
      kitIndex: i,
      name,
      bytes,
    });
  }
  return kits;
}

// ==================== OUTPUT PATCH CODEC (16 x 9 BYTES, SUBMIX A..H) ====================
export function createInitOutputPatch() {
  const bytes = new Uint8Array(RAW_OUTPUT_BYTES);
  // Default balanced stereo pan spread across Submix A..H
  const defaults = [7, 7, 5, 9, 4, 10, 6, 8];
  for (let i = 0; i < 8; i++) bytes[i] = defaults[i];
  bytes[8] = computeOutputChecksum(bytes);
  return { bytes };
}

export function encodeOutputParamSysEx(channel, submixIndex, val) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub2 = (Math.max(0, Math.min(7, Number(submixIndex) || 0)) << 1) & 0x7f;
  const data = Math.max(0, Math.min(20, Math.round(Number(val) || 0))) & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_PARAM_SEND,
    GROUP_SYNTH,
    MACHINE_XD5,
    OUTPUT_PARAM_ROUTING,
    sub2,
    data,
    0xf7,
  ]);
}

export function encodeOutputPatchSysEx(outputPatch, outIndex = 0, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x03 : 0x01;
  const sub2 = Math.max(0, Math.min(TOTAL_OUTPUTS - 1, Number(outIndex) || 0)) & 0x7f;
  const bytes = new Uint8Array(RAW_OUTPUT_BYTES);
  bytes.set(outputPatch.bytes.subarray(0, RAW_OUTPUT_BYTES));
  bytes[8] = computeOutputChecksum(bytes);

  const out = new Uint8Array(OUTPUT_SYSEX_LENGTH);
  out[0] = 0xf0;
  out[1] = KAWAI_MFR_ID;
  out[2] = ch;
  out[3] = FN_DUMP_ONE;
  out[4] = GROUP_SYNTH;
  out[5] = MACHINE_XD5;
  out[6] = sub1;
  out[7] = sub2;
  out.set(bytes, SYSEX_HEADER_LEN);
  out[OUTPUT_SYSEX_LENGTH - 1] = 0xf7;
  return out;
}

export function encodeRequestOutputPatch(outIndex = 0, { channel = 1, external = false } = {}) {
  const ch = (Math.max(1, Math.min(16, Number(channel) || 1)) - 1) & 0x0f;
  const sub1 = external ? 0x03 : 0x01;
  const sub2 = Math.max(0, Math.min(TOTAL_OUTPUTS - 1, Number(outIndex) || 0)) & 0x7f;
  return new Uint8Array([
    0xf0,
    KAWAI_MFR_ID,
    ch,
    FN_REQ_ONE,
    GROUP_SYNTH,
    MACHINE_XD5,
    sub1,
    sub2,
    0xf7,
  ]);
}

export function decodeOutputPatchSysEx(data) {
  if (!data || data.length !== OUTPUT_SYSEX_LENGTH) return null;
  if (
    data[0] !== 0xf0 ||
    data[1] !== KAWAI_MFR_ID ||
    data[3] !== FN_DUMP_ONE ||
    data[4] !== GROUP_SYNTH ||
    data[5] !== MACHINE_XD5 ||
    data[OUTPUT_SYSEX_LENGTH - 1] !== 0xf7
  ) {
    return null;
  }
  const sub1 = data[6];
  const sub2 = data[7];
  if ((sub1 !== 0x01 && sub1 !== 0x03) || sub2 >= TOTAL_OUTPUTS) return null;
  const bytes = new Uint8Array(RAW_OUTPUT_BYTES);
  bytes.set(data.subarray(SYSEX_HEADER_LEN, SYSEX_HEADER_LEN + RAW_OUTPUT_BYTES));
  const checksumOk = (bytes[8] & 0x7f) === computeOutputChecksum(bytes);
  return {
    channel: (data[2] & 0x0f) + 1,
    external: sub1 === 0x03,
    outIndex: sub2,
    checksumOk,
    outputPatch: { bytes },
  };
}
