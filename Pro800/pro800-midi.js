/**
 * Behringer PRO-800 (FW 1.4.4+ / 1.4.6) — MIDI CC & SysEx Patch Codec
 *
 * Protocol summary (Firmware 1.3.6 – 1.4.6, preset structure version 0x6F):
 *   Header:      F0 00 20 32 00 01 24 00
 *   Version Req: <hdr> 08 00 F7  ->  <hdr> 09 00 <maj> <min> <patch> F7
 *   Patch Read:  <hdr> 77 <addrLo> <addrHi> F7  (slot 0..399, 7-bit LSB first)
 *   Patch Write: <hdr> 78 <addrLo> <addrHi> <198B packed 7-bit payload> F7  (210B total)
 *   7-bit Pack:  Each group of up to 7 raw 8-bit bytes is preceded by 1 MSB byte
 *                whose bit k (0..6) holds bit 7 of byte k.
 *   Raw Payload: 173 bytes (offsets 0..172):
 *                  0..3   Storage magic 0x006116A5 (LE: A5 16 61 00)
 *                  4      Format version (0x6F for FW 1.3.6–1.4.6; 0x6D/0x6E decoded on import)
 *                  5..54  25 continuous uint16 LE params (0..65535)
 *                  55..75 21 stepped 1-byte params (waveforms, LFO, env modes, pot modes)
 *                  76..83 4 continuous uint16 LE params (Mod Delay, Vib Freq/Amt, Detune)
 *                  84     Modwheel Target (1B)
 *                  85     Reserved (1B, preserved)
 *                  86..93 Unison Chord offsets (8B, preserved)
 *                  94..141 Per-note microtuning table C–B (48B, preserved)
 *                  142..147 Noise, VCA Aftertouch, VCF Aftertouch (3 x uint16 LE)
 *                  148..149 VCA Env Speed, Arp Mode (2 x 1B)
 *                  150..165 Patch name (16B ASCII, null-padded in 0x6F)
 *                  166..167 LFO Aftertouch (uint16 LE)
 *                  168..170 Voice Spread, Key Track Ref Note, Glide Mode (3 x 1B)
 *                  171..172 Pitch Bend Range (uint16 LE; 0x0800 = 1 semitone, 0..31 st)
 *
 * Live editing:
 *   - Continuous params store 14-bit values (0..16383) and transmit MSB + LSB MIDI CCs.
 *   - Stepped params transmit discrete MIDI CCs (0x00/0x40 for toggles, exact table values for selects).
 *   - Scratchpad slot D99 (slot 399) is reserved for atomic full-patch auditioning via SysEx + Bank/PC.
 */

import { toHex } from '../common/ui-helpers.js';

export { toHex };

export const SYSEX_HEADER = [0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00];
export const CMD_VERSION_REQ = 0x08;
export const CMD_VERSION_RESP = 0x09;
export const CMD_READ = 0x77;
export const CMD_WRITE = 0x78;

export const PATCH_MAGIC = [0xA5, 0x16, 0x61, 0x00];
export const PATCH_VERSION_6F = 0x6F;
export const RAW_PATCH_LENGTH = 173;
export const PACKED_PAYLOAD_LENGTH = 198; // ceil(173 / 7) * 8 - (7 - 173 % 7) = 24*8 + 6
export const PATCH_SYSEX_LENGTH = 210;    // 8 hdr + 3 cmd/addr + 198 payload + 1 F7

export const TOTAL_SLOTS = 400;           // A00 (0) .. D99 (399)
export const SCRATCH_SLOT = 399;          // D99 reserved for live Scratchpad
export const MAX_USER_SLOT = 398;         // D98
export const BANK_LETTERS = ['A', 'B', 'C', 'D'];
export const HARDWARE_NAME_MAX = 16;
export const EMPTY_SENTINEL_NAME = '/empty';

export function isEmptySentinelName(name) {
  return String(name ?? '').trim().toLowerCase() === EMPTY_SENTINEL_NAME;
}

export const MAX_14BIT = 16383;

// ==================== SLOT ADDRESSING HELPERS ====================
export function clampSlot(slot) {
  return Math.max(0, Math.min(TOTAL_SLOTS - 1, Math.round(Number(slot) || 0)));
}

export function slotToBankPatch(slot) {
  const s = clampSlot(slot);
  return { bank: Math.floor(s / 100), patchNum: s % 100 };
}

export function bankPatchToSlot(bank, patchNum) {
  const b = Math.max(0, Math.min(3, Math.round(Number(bank) || 0)));
  const p = Math.max(0, Math.min(99, Math.round(Number(patchNum) || 0)));
  return b * 100 + p;
}

export function formatSlotCode(slot) {
  const { bank, patchNum } = slotToBankPatch(slot);
  return `${BANK_LETTERS[bank]}${String(patchNum).padStart(2, '0')}`;
}

// ==================== DISPLAY FORMATTERS ====================
export function formatDisplay999(v14) {
  return String(Math.round((v14 / MAX_14BIT) * 999)).padStart(3, '0');
}

export function formatBipolar999(v14) {
  const n = Math.round(((v14 - 8192) / 8191) * 500);
  if (Math.abs(n) <= 2) return ' 000';
  return n > 0 ? `+${String(n).padStart(3, '0')}` : `−${String(Math.abs(n)).padStart(3, '0')}`;
}

export function formatPercent(v14) {
  return `${Math.round((v14 / MAX_14BIT) * 100)}%`;
}

export function formatSemitones(st) {
  return `${st} st`;
}

// ==================== PARAMETER DEFINITIONS ====================
// High-fun core sections: 'osc' (vcoa, vcob, global), 'mod' (polymod, lfo), 'filter' (core, env), 'amp' (env, vel)
// Deep Dive sections:     'deep-env' (env, voice), 'deep-vib' (vib), 'deep-expr' (perf, at)
export const PARAMETERS = [
  // ---------- VCO A (Core) ----------
  {
    key: 'freqA', name: 'Osc A Frequency', shortName: 'Freq A',
    offset: 5, kind: 'u16', ccMsb: 8, ccLsb: 80, min: 0, max: MAX_14BIT, def: 4096,
    type: 'slider', section: 'osc', group: 'vcoa', formatValue: formatDisplay999,
    hint: 'Oscillator A pitch (follows Osc A Pot Mode in Deep Dive)',
  },
  {
    key: 'volA', name: 'Osc A Level', shortName: 'Level A',
    offset: 7, kind: 'u16', ccMsb: 9, ccLsb: 81, min: 0, max: MAX_14BIT, def: 13107,
    type: 'slider', section: 'osc', group: 'vcoa', formatValue: formatDisplay999,
  },
  {
    key: 'pwA', name: 'Osc A Pulse Width', shortName: 'PW A',
    offset: 9, kind: 'u16', ccMsb: 10, ccLsb: 82, min: 0, max: MAX_14BIT, def: 8192,
    type: 'slider', section: 'osc', group: 'vcoa', formatValue: formatPercent,
  },
  {
    key: 'sawA', name: 'Osc A Saw', shortName: 'Saw',
    offset: 55, kind: 'toggle', cc: 48, min: 0, max: 1, def: 1,
    type: 'toggle', section: 'osc', group: 'vcoa-waves',
  },
  {
    key: 'triA', name: 'Osc A Triangle', shortName: 'Tri',
    offset: 56, kind: 'toggle', cc: 49, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'vcoa-waves',
  },
  {
    key: 'sqrA', name: 'Osc A Pulse/Square', shortName: 'Pulse',
    offset: 57, kind: 'toggle', cc: 50, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'vcoa-waves',
  },

  // ---------- VCO B (Core) ----------
  {
    key: 'freqB', name: 'Osc B Frequency', shortName: 'Freq B',
    offset: 11, kind: 'u16', ccMsb: 11, ccLsb: 83, min: 0, max: MAX_14BIT, def: 4096,
    type: 'slider', section: 'osc', group: 'vcob', formatValue: formatDisplay999,
  },
  {
    key: 'fineB', name: 'Osc B Fine Tune', shortName: 'Fine B',
    offset: 17, kind: 'u16', ccMsb: 14, ccLsb: 86, min: 0, max: MAX_14BIT, def: 8192,
    type: 'slider', section: 'osc', group: 'vcob', bipolar: true, formatValue: formatBipolar999,
    hint: 'Center = unison; sweep for warm analog detune',
  },
  {
    key: 'volB', name: 'Osc B Level', shortName: 'Level B',
    offset: 13, kind: 'u16', ccMsb: 12, ccLsb: 84, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'osc', group: 'vcob', formatValue: formatDisplay999,
  },
  {
    key: 'pwB', name: 'Osc B Pulse Width', shortName: 'PW B',
    offset: 15, kind: 'u16', ccMsb: 13, ccLsb: 85, min: 0, max: MAX_14BIT, def: 8192,
    type: 'slider', section: 'osc', group: 'vcob', formatValue: formatPercent,
  },
  {
    key: 'sawB', name: 'Osc B Saw', shortName: 'Saw',
    offset: 58, kind: 'toggle', cc: 51, min: 0, max: 1, def: 1,
    type: 'toggle', section: 'osc', group: 'vcob-waves',
  },
  {
    key: 'triB', name: 'Osc B Triangle', shortName: 'Tri',
    offset: 59, kind: 'toggle', cc: 52, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'vcob-waves',
  },
  {
    key: 'sqrB', name: 'Osc B Pulse/Square', shortName: 'Pulse',
    offset: 60, kind: 'toggle', cc: 53, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'vcob-waves',
  },
  {
    key: 'sync', name: 'Osc A Sync to B', shortName: 'Sync',
    offset: 61, kind: 'toggle', cc: 54, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'vcob-waves',
    hint: 'Hard-syncs Osc A to Osc B',
  },

  // ---------- NOISE, GLIDE & UNISON (Core) ----------
  {
    key: 'noise', name: 'Noise Level', shortName: 'Noise',
    offset: 142, kind: 'u16', ccMsb: 37, ccLsb: 113, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'osc', group: 'global', formatValue: formatDisplay999,
  },
  {
    key: 'glide', name: 'Glide Time', shortName: 'Glide',
    offset: 49, kind: 'u16', ccMsb: 30, ccLsb: 106, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'osc', group: 'global', formatValue: formatDisplay999,
  },
  {
    key: 'detune', name: 'Unison / Spread Detune', shortName: 'Voice Detune',
    offset: 82, kind: 'u16', ccMsb: 36, ccLsb: 112, min: 0, max: MAX_14BIT, def: 1638,
    type: 'slider', section: 'osc', group: 'global', formatValue: formatDisplay999,
    hint: 'Detune spread across stacked Unison voices',
  },
  {
    key: 'unison', name: 'Unison Mode', shortName: 'Unison',
    offset: 71, kind: 'toggle', cc: 65, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'osc', group: 'global',
    hint: 'Stacks all 8 voices monophonically',
  },

  // ---------- POLY-MOD (Core) ----------
  {
    key: 'pmFiltEnv', name: 'Poly-Mod Filter Env Amount', shortName: 'Filt Env Amt',
    offset: 41, kind: 'u16', ccMsb: 26, ccLsb: 102, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'mod', group: 'polymod', formatValue: formatDisplay999,
  },
  {
    key: 'pmOscB', name: 'Poly-Mod Osc B Amount', shortName: 'Osc B Amt',
    offset: 43, kind: 'u16', ccMsb: 27, ccLsb: 103, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'mod', group: 'polymod', formatValue: formatDisplay999,
  },
  {
    key: 'pmFreqA', name: 'Poly-Mod → Freq A', shortName: '→ Freq A',
    offset: 62, kind: 'toggle', cc: 55, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'mod', group: 'polymod-dest',
  },
  {
    key: 'pmFilter', name: 'Poly-Mod → Filter', shortName: '→ Filter',
    offset: 63, kind: 'toggle', cc: 56, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'mod', group: 'polymod-dest',
  },

  // ---------- LFO (Core) ----------
  {
    key: 'lfoFreq', name: 'LFO Frequency', shortName: 'LFO Freq',
    offset: 45, kind: 'u16', ccMsb: 28, ccLsb: 104, min: 0, max: MAX_14BIT, def: 5200,
    type: 'slider', section: 'mod', group: 'lfo', formatValue: formatDisplay999,
  },
  {
    key: 'lfoAmt', name: 'LFO Initial Amount', shortName: 'LFO Amount',
    offset: 47, kind: 'u16', ccMsb: 29, ccLsb: 105, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'mod', group: 'lfo', formatValue: formatDisplay999,
  },
  {
    key: 'lfoShape', name: 'LFO Shape', shortName: 'Shape',
    offset: 64, kind: 'enum', cc: 57, min: 0, max: 5, def: 1,
    ccValues: [0x00, 0x16, 0x2C, 0x42, 0x58, 0x6E],
    options: ['Pulse', 'Tri', 'Rand', 'Sine', 'Noise', 'Saw'],
    type: 'segmented', section: 'mod', group: 'lfo',
  },
  {
    key: 'lfoTarget', name: 'LFO Osc/VCA Target', shortName: 'Target',
    offset: 66, kind: 'lfoTargetBits', cc: 59, min: 0, max: 3, def: 0,
    ccValues: [0x00, 0x21, 0x42, 0x63],
    options: ['A+B', 'A', 'B', 'VCA'],
    type: 'segmented', section: 'mod', group: 'lfo',
  },
  {
    key: 'lfoDestFreq', name: 'LFO → Freq', shortName: '→ Freq',
    offset: 66, kind: 'lfoBit', bitMask: 0x01, cc: 74, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'mod', group: 'lfo-dest',
  },
  {
    key: 'lfoDestFilter', name: 'LFO → Filter', shortName: '→ Filter',
    offset: 66, kind: 'lfoBit', bitMask: 0x02, cc: 75, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'mod', group: 'lfo-dest',
  },
  {
    key: 'lfoDestPW', name: 'LFO → Pulse Width', shortName: '→ PW',
    offset: 66, kind: 'lfoBit', bitMask: 0x04, cc: 76, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'mod', group: 'lfo-dest',
  },

  // ---------- FILTER & FILTER ENV (Core) ----------
  {
    key: 'vcfCutoff', name: 'VCF Cutoff Frequency', shortName: 'Cutoff',
    offset: 19, kind: 'u16', ccMsb: 15, ccLsb: 87, min: 0, max: MAX_14BIT, def: 14745,
    type: 'slider', section: 'filter', group: 'core', formatValue: formatDisplay999,
  },
  {
    key: 'vcfReso', name: 'VCF Resonance', shortName: 'Resonance',
    offset: 21, kind: 'u16', ccMsb: 16, ccLsb: 88, min: 0, max: MAX_14BIT, def: 1638,
    type: 'slider', section: 'filter', group: 'core', formatValue: formatDisplay999,
  },
  {
    key: 'vcfEnvAmt', name: 'VCF Envelope Amount', shortName: 'Env Amount',
    offset: 23, kind: 'u16', ccMsb: 17, ccLsb: 89, min: 0, max: MAX_14BIT, def: 3276,
    type: 'slider', section: 'filter', group: 'core', formatValue: formatDisplay999,
  },
  {
    key: 'vcfKeyTrack', name: 'VCF Keyboard Tracking', shortName: 'Key Track',
    offset: 67, kind: 'enum', cc: 60, min: 0, max: 2, def: 1,
    ccValues: [0x00, 0x2B, 0x56],
    options: ['Off', 'Half', 'Full'],
    type: 'segmented', section: 'filter', group: 'core',
  },
  {
    key: 'vcfAttack', name: 'Filter Env Attack', shortName: 'Attack',
    offset: 31, kind: 'u16', ccMsb: 21, ccLsb: 93, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'filter', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcfDecay', name: 'Filter Env Decay', shortName: 'Decay',
    offset: 29, kind: 'u16', ccMsb: 20, ccLsb: 92, min: 0, max: MAX_14BIT, def: 5734,
    type: 'slider', section: 'filter', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcfSustain', name: 'Filter Env Sustain', shortName: 'Sustain',
    offset: 27, kind: 'u16', ccMsb: 19, ccLsb: 91, min: 0, max: MAX_14BIT, def: 8192,
    type: 'slider', section: 'filter', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcfRelease', name: 'Filter Env Release', shortName: 'Release',
    offset: 25, kind: 'u16', ccMsb: 18, ccLsb: 90, min: 0, max: MAX_14BIT, def: 4096,
    type: 'slider', section: 'filter', group: 'env', formatValue: formatDisplay999,
  },

  // ---------- AMPLIFIER & VELOCITY (Core) ----------
  {
    key: 'vcaAttack', name: 'Amp Env Attack', shortName: 'Attack',
    offset: 39, kind: 'u16', ccMsb: 25, ccLsb: 101, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'amp', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcaDecay', name: 'Amp Env Decay', shortName: 'Decay',
    offset: 37, kind: 'u16', ccMsb: 24, ccLsb: 100, min: 0, max: MAX_14BIT, def: 4915,
    type: 'slider', section: 'amp', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcaSustain', name: 'Amp Env Sustain', shortName: 'Sustain',
    offset: 35, kind: 'u16', ccMsb: 23, ccLsb: 95, min: 0, max: MAX_14BIT, def: 13107,
    type: 'slider', section: 'amp', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcaRelease', name: 'Amp Env Release', shortName: 'Release',
    offset: 33, kind: 'u16', ccMsb: 22, ccLsb: 94, min: 0, max: MAX_14BIT, def: 3276,
    type: 'slider', section: 'amp', group: 'env', formatValue: formatDisplay999,
  },
  {
    key: 'vcaVel', name: 'VCA Velocity Sensitivity', shortName: 'Amp Velocity',
    offset: 51, kind: 'u16', ccMsb: 31, ccLsb: 107, min: 0, max: MAX_14BIT, def: 4096,
    type: 'slider', section: 'amp', group: 'vel', formatValue: formatDisplay999,
  },
  {
    key: 'vcfVel', name: 'VCF Velocity Sensitivity', shortName: 'Filter Velocity',
    offset: 53, kind: 'u16', ccMsb: 32, ccLsb: 108, min: 0, max: MAX_14BIT, def: 3276,
    type: 'slider', section: 'amp', group: 'vel', formatValue: formatDisplay999,
  },

  // ---------- DEEP DIVE TAB 1: ENVELOPES & VOICE ----------
  {
    key: 'feShape', name: 'Filter Env Curve', shortName: 'Filter Curve',
    offset: 68, kind: 'enum', cc: 61, min: 0, max: 1, def: 1,
    ccValues: [0x00, 0x40], options: ['Lin', 'Exp'],
    type: 'segmented', section: 'deep-env', group: 'env',
  },
  {
    key: 'feSpeed', name: 'Filter Env Speed', shortName: 'Filter Speed',
    offset: 69, kind: 'enum', cc: 62, min: 0, max: 1, def: 0,
    ccValues: [0x00, 0x40], options: ['Fast', 'Slow'],
    type: 'segmented', section: 'deep-env', group: 'env',
  },
  {
    key: 'aeShape', name: 'Amp Env Curve', shortName: 'Amp Curve',
    offset: 70, kind: 'enum', cc: 63, min: 0, max: 1, def: 1,
    ccValues: [0x00, 0x40], options: ['Lin', 'Exp'],
    type: 'segmented', section: 'deep-env', group: 'env',
  },
  {
    key: 'aeSpeed', name: 'Amp Env Speed', shortName: 'Amp Speed',
    offset: 148, kind: 'enum', cc: 72, min: 0, max: 1, def: 0,
    ccValues: [0x00, 0x40], options: ['Fast', 'Slow'],
    type: 'segmented', section: 'deep-env', group: 'env',
  },
  {
    key: 'voiceSpread', name: 'Voice Spread (FW 1.3.6+)', shortName: 'Voice Spread',
    offset: 168, kind: 'toggle', cc: 77, min: 0, max: 1, def: 0,
    type: 'toggle', section: 'deep-env', group: 'voice',
    hint: 'Subtle analog voice-to-voice pitch/timbre spread',
  },
  {
    key: 'glideMode', name: 'Glide Mode (FW 1.3.6+)', shortName: 'Glide Mode',
    offset: 170, kind: 'enum', cc: 79, min: 0, max: 1, def: 0,
    ccValues: [0x00, 0x40], options: ['Time', 'Speed'],
    type: 'segmented', section: 'deep-env', group: 'voice',
  },
  {
    key: 'keyTrackRef', name: 'Filter Key Track Ref Note (FW 1.3.6+)', shortName: 'Key Track Ref',
    offset: 169, kind: 'enum', cc: 78, min: 0, max: 3, def: 2,
    ccValues: [0x00, 0x20, 0x40, 0x60], options: ['C1', 'C2', 'C3', 'C4'],
    type: 'segmented', section: 'deep-env', group: 'voice',
  },
  {
    key: 'oscAMode', name: 'Osc A Freq Pot Mode', shortName: 'Osc A Pitch Mode',
    offset: 74, kind: 'enum', cc: 68, min: 0, max: 3, def: 1,
    ccValues: [0x00, 0x20, 0x40, 0x60], options: ['Free', 'Semi', 'Oct', 'Fixed'],
    type: 'segmented', section: 'deep-env', group: 'voice',
  },
  {
    key: 'oscBMode', name: 'Osc B Freq Pot Mode', shortName: 'Osc B Pitch Mode',
    offset: 75, kind: 'enum', cc: 69, min: 0, max: 3, def: 1,
    ccValues: [0x00, 0x20, 0x40, 0x60], options: ['Free', 'Semi', 'Oct', 'Fixed'],
    type: 'segmented', section: 'deep-env', group: 'voice',
  },

  // ---------- DEEP DIVE TAB 2: VIBRATO (LFO 2) & LFO RANGE ----------
  {
    key: 'vibFreq', name: 'Vibrato LFO Frequency', shortName: 'Vibrato Freq',
    offset: 78, kind: 'u16', ccMsb: 34, ccLsb: 110, min: 0, max: MAX_14BIT, def: 6554,
    type: 'slider', section: 'deep-vib', group: 'vib', formatValue: formatDisplay999,
  },
  {
    key: 'vibAmt', name: 'Vibrato LFO Amount', shortName: 'Vibrato Amount',
    offset: 80, kind: 'u16', ccMsb: 35, ccLsb: 111, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'deep-vib', group: 'vib', formatValue: formatDisplay999,
  },
  {
    key: 'modDelay', name: 'Vibrato Mod Delay', shortName: 'Mod Delay',
    offset: 76, kind: 'u16', ccMsb: 33, ccLsb: 109, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'deep-vib', group: 'vib', formatValue: formatDisplay999,
    hint: 'Fade-in delay for Vibrato LFO (LFO 2)',
  },
  {
    key: 'lfoSpeed', name: 'Main LFO Speed Range', shortName: 'LFO Range',
    offset: 65, kind: 'enum', cc: 58, min: 0, max: 1, def: 0,
    ccValues: [0x00, 0x40], options: ['Slow', 'Fast (Audio)'],
    type: 'segmented', section: 'deep-vib', group: 'lfo',
  },

  // ---------- DEEP DIVE TAB 3: EXPRESSION, AFTERTOUCH & ARP ----------
  {
    key: 'pbTarget', name: 'Pitch Bend Target', shortName: 'Bend Target',
    offset: 72, kind: 'enum', cc: 66, min: 0, max: 3, def: 1,
    ccValues: [0x00, 0x20, 0x40, 0x60], options: ['Off', 'VCO', 'VCF', 'VCA'],
    type: 'segmented', section: 'deep-expr', group: 'perf',
  },
  {
    key: 'pbRange', name: 'Pitch Bend Range (FW 1.3.6+)', shortName: 'Bend Range',
    offset: 171, kind: 'pbRange', ccMsb: 42, ccLsb: 117, min: 0, max: 31, def: 2,
    type: 'slider', section: 'deep-expr', group: 'perf', formatValue: formatSemitones,
    hint: '0–31 semitones (default 2 or 12)',
  },
  {
    key: 'modWheelTarget', name: 'Mod Wheel Target', shortName: 'Wheel Target',
    offset: 84, kind: 'enum', cc: 70, min: 0, max: 1, def: 1,
    ccValues: [0x00, 0x40], options: ['LFO', 'Vib'],
    type: 'segmented', section: 'deep-expr', group: 'perf',
  },
  {
    key: 'modWheelAmt', name: 'Mod Wheel Depth', shortName: 'Wheel Depth',
    offset: 73, kind: 'enum', cc: 67, min: 0, max: 3, def: 2,
    ccValues: [0x00, 0x20, 0x40, 0x60], options: ['25%', '50%', '75%', '100%'],
    type: 'segmented', section: 'deep-expr', group: 'perf',
  },
  {
    key: 'arpMode', name: 'Arpeggiator Mode', shortName: 'Arp Mode',
    offset: 149, kind: 'enum', cc: 73, min: 0, max: 6, def: 0,
    ccValues: [0x00, 0x13, 0x25, 0x37, 0x4A, 0x5C, 0x6E],
    options: ['Off', 'Up', 'Down', 'U/D', 'U+D', 'Asgn', 'Rand'],
    type: 'segmented', section: 'deep-expr', group: 'perf',
  },
  {
    key: 'vcaAftertouch', name: 'VCA Aftertouch', shortName: 'VCA Aftertouch',
    offset: 144, kind: 'u16', ccMsb: 39, ccLsb: 114, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'deep-expr', group: 'at', formatValue: formatDisplay999,
  },
  {
    key: 'vcfAftertouch', name: 'VCF Aftertouch', shortName: 'VCF Aftertouch',
    offset: 146, kind: 'u16', ccMsb: 40, ccLsb: 115, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'deep-expr', group: 'at', formatValue: formatDisplay999,
  },
  {
    key: 'lfoAftertouch', name: 'LFO Aftertouch', shortName: 'LFO Aftertouch',
    offset: 166, kind: 'u16', ccMsb: 41, ccLsb: 116, min: 0, max: MAX_14BIT, def: 0,
    type: 'slider', section: 'deep-expr', group: 'at', formatValue: formatDisplay999,
  },
];

export const PARAM_BY_KEY = new Map(PARAMETERS.map((p) => [p.key, p]));
export const PARAM_BY_CC_MSB = new Map();
export const PARAM_BY_CC_LSB = new Map();
export const PARAM_BY_CC_STEP = new Map();

for (const p of PARAMETERS) {
  if (typeof p.ccMsb === 'number') PARAM_BY_CC_MSB.set(p.ccMsb, p);
  if (typeof p.ccLsb === 'number') PARAM_BY_CC_LSB.set(p.ccLsb, p);
  if (typeof p.cc === 'number') PARAM_BY_CC_STEP.set(p.cc, p);
}

export function clampParam(key, value) {
  const p = PARAM_BY_KEY.get(key);
  if (!p) return 0;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return p.def;
  return Math.max(p.min, Math.min(p.max, n));
}

// ==================== HARDWARE NAME & EXTRA DATA ====================
export function normalizeHardwareName(name) {
  const clean = String(name ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .trim()
    .slice(0, HARDWARE_NAME_MAX);
  return clean;
}

export function defaultExtraData() {
  return {
    reserved85: 0,
    chord: [0, 0, 0, 0, 0, 0, 0, 0], // offsets 86..93
    tuning: new Array(48).fill(0),   // offsets 94..141 (12-TET = all zeros)
  };
}

function cloneExtra(extra) {
  const base = defaultExtraData();
  if (!extra || typeof extra !== 'object') return base;
  if (typeof extra.reserved85 === 'number') base.reserved85 = extra.reserved85 & 0xFF;
  if (Array.isArray(extra.chord) && extra.chord.length === 8) {
    base.chord = extra.chord.map((b) => (Number(b) || 0) & 0xFF);
  }
  if (Array.isArray(extra.tuning) && extra.tuning.length === 48) {
    base.tuning = extra.tuning.map((b) => (Number(b) || 0) & 0xFF);
  }
  return base;
}

// ==================== INIT TEMPLATES & CLONING ====================
export function createInitPatch(template = 'saw') {
  const params = {};
  for (const p of PARAMETERS) {
    params[p.key] = p.def;
  }

  let name = 'Init 1-Osc Saw';

  if (template === 'saw') {
    name = 'Init 1-Osc Saw';
    Object.assign(params, {
      freqA: 4096, volA: 13107, pwA: 8192, sawA: 1, triA: 0, sqrA: 0,
      freqB: 4096, fineB: 8192, volB: 0, pwB: 8192, sawB: 1, triB: 0, sqrB: 0, sync: 0,
      noise: 0, glide: 0, detune: 1638, unison: 0,
      vcfCutoff: 14745, vcfReso: 1200, vcfEnvAmt: 2600, vcfKeyTrack: 1,
      vcfAttack: 0, vcfDecay: 5200, vcfSustain: 9000, vcfRelease: 3600,
      vcaAttack: 0, vcaDecay: 4800, vcaSustain: 13107, vcaRelease: 3200,
      vcaVel: 4096, vcfVel: 2800,
    });
  } else if (template === 'brass') {
    name = 'Init P600 Brass';
    Object.assign(params, {
      freqA: 4096, volA: 13107, pwA: 8192, sawA: 1, triA: 0, sqrA: 0,
      freqB: 4096, fineB: 8650, volB: 12400, pwB: 8192, sawB: 1, triB: 0, sqrB: 0, sync: 0,
      noise: 0, glide: 0, detune: 2200, unison: 0, voiceSpread: 1,
      vcfCutoff: 6400, vcfReso: 3400, vcfEnvAmt: 11200, vcfKeyTrack: 1,
      vcfAttack: 1450, vcfDecay: 6400, vcfSustain: 6200, vcfRelease: 4800,
      vcaAttack: 900, vcaDecay: 5800, vcaSustain: 12400, vcaRelease: 4600,
      vcaVel: 5200, vcfVel: 6200,
      vibFreq: 6800, vibAmt: 0, modWheelTarget: 1, modWheelAmt: 2,
    });
  } else if (template === 'pad') {
    name = 'Init Warm Pad';
    Object.assign(params, {
      freqA: 4096, volA: 11500, pwA: 6400, sawA: 1, triA: 0, sqrA: 1,
      freqB: 4096, fineB: 8700, volB: 11500, pwB: 9600, sawB: 0, triB: 0, sqrB: 1, sync: 0,
      noise: 0, glide: 0, detune: 2800, unison: 0, voiceSpread: 1,
      lfoFreq: 2600, lfoAmt: 4200, lfoShape: 1, lfoTarget: 0, lfoDestPW: 1, lfoSpeed: 0,
      vcfCutoff: 5800, vcfReso: 2600, vcfEnvAmt: 6800, vcfKeyTrack: 1,
      vcfAttack: 7400, vcfDecay: 8600, vcfSustain: 9200, vcfRelease: 9200,
      vcaAttack: 6800, vcaDecay: 7200, vcaSustain: 13800, vcaRelease: 9600,
      feSpeed: 1, aeSpeed: 1,
      vcaVel: 4000, vcfVel: 4500,
    });
  }

  return {
    name,
    params,
    extra: defaultExtraData(),
  };
}

export function clonePatch(src) {
  const base = createInitPatch('saw');
  if (!src || typeof src !== 'object') return base;
  const out = {
    name: typeof src.name === 'string' ? src.name.slice(0, 40) : base.name,
    params: { ...base.params },
    extra: cloneExtra(src.extra),
  };
  if (src.params && typeof src.params === 'object') {
    for (const p of PARAMETERS) {
      if (src.params[p.key] !== undefined) {
        out.params[p.key] = clampParam(p.key, src.params[p.key]);
      }
    }
  }
  return out;
}

// ==================== 7-BIT <-> 8-BIT PACKING ====================
export function packBytesTo7Bit(bytes) {
  const out = [];
  for (let j = 0; j < bytes.length; j += 7) {
    let msb = 0;
    const chunk = [];
    for (let k = 0; k < 7 && j + k < bytes.length; k++) {
      const b = bytes[j + k] & 0xFF;
      if (b & 0x80) msb |= 1 << k;
      chunk.push(b & 0x7F);
    }
    out.push(msb, ...chunk);
  }
  return new Uint8Array(out);
}

export function unpack7BitToBytes(data) {
  const out = [];
  for (let i = 0; i < data.length; i += 8) {
    const msb = data[i] & 0x7F;
    for (let k = 0; k < 7 && i + 1 + k < data.length; k++) {
      const lo = data[i + 1 + k] & 0x7F;
      const hi = ((msb >> k) & 1) << 7;
      out.push(lo | hi);
    }
  }
  return new Uint8Array(out);
}

// ==================== 14-BIT <-> UINT16 CONVERSION ====================
function v14ToU16(v14) {
  const c = Math.max(0, Math.min(MAX_14BIT, Math.round(v14)));
  return ((c << 2) | (c >> 12)) & 0xFFFF;
}

function u16ToV14(u16) {
  return (u16 >>> 2) & MAX_14BIT;
}

function writeU16LE(buf, offset, val) {
  buf[offset] = val & 0xFF;
  buf[offset + 1] = (val >>> 8) & 0xFF;
}

function readU16LE(buf, offset) {
  return (buf[offset] & 0xFF) | ((buf[offset + 1] & 0xFF) << 8);
}

// ==================== PATCH <-> RAW 173 BYTES (0x6F) ====================
const LFO_TARGET_BITS = [0x00, 0x08, 0x10, 0x20];

export function packRawPatch(patch) {
  const raw = new Uint8Array(RAW_PATCH_LENGTH);

  // Header magic + FW 1.3.6–1.4.6 format byte
  raw[0] = PATCH_MAGIC[0];
  raw[1] = PATCH_MAGIC[1];
  raw[2] = PATCH_MAGIC[2];
  raw[3] = PATCH_MAGIC[3];
  raw[4] = PATCH_VERSION_6F;

  const extra = cloneExtra(patch.extra);
  raw[85] = extra.reserved85;
  for (let i = 0; i < 8; i++) raw[86 + i] = extra.chord[i];
  for (let i = 0; i < 48; i++) raw[94 + i] = extra.tuning[i];

  // Combine LFO target bitmask (offset 66)
  let lfoMask = 0;
  for (const p of PARAMETERS) {
    const val = clampParam(p.key, patch.params?.[p.key] ?? p.def);
    if (p.kind === 'u16') {
      writeU16LE(raw, p.offset, v14ToU16(val));
    } else if (p.kind === 'pbRange') {
      writeU16LE(raw, p.offset, (val << 11) & 0xFFFF);
    } else if (p.kind === 'toggle' || p.kind === 'enum') {
      raw[p.offset] = val & 0xFF;
    } else if (p.kind === 'lfoBit') {
      if (val) lfoMask |= p.bitMask;
    } else if (p.kind === 'lfoTargetBits') {
      lfoMask |= LFO_TARGET_BITS[val] ?? 0x00;
    }
  }
  raw[66] = lfoMask & 0x7F;

  // 16-byte fixed ASCII name at offsets 150..165 (null-padded)
  const hwName = normalizeHardwareName(patch.name);
  for (let i = 0; i < HARDWARE_NAME_MAX; i++) {
    raw[150 + i] = i < hwName.length ? (hwName.charCodeAt(i) & 0x7F) : 0x00;
  }

  return raw;
}

export function unpackRawPatch(raw) {
  if (!raw || raw.length < 151) return null;
  // Validate Behringer storage magic (0x006116A5 LE)
  if (
    raw[0] !== PATCH_MAGIC[0] ||
    raw[1] !== PATCH_MAGIC[1] ||
    raw[2] !== PATCH_MAGIC[2] ||
    raw[3] !== PATCH_MAGIC[3]
  ) {
    return null;
  }

  const formatVersion = raw[4];
  const patch = createInitPatch('saw');

  // Read common parameters at fixed offsets 5..149
  for (const p of PARAMETERS) {
    if (p.offset >= 150) continue; // Handled below (version-dependent tail)
    if (p.kind === 'u16') {
      patch.params[p.key] = u16ToV14(readU16LE(raw, p.offset));
    } else if (p.kind === 'toggle' || p.kind === 'enum') {
      patch.params[p.key] = clampParam(p.key, raw[p.offset]);
    } else if (p.kind === 'lfoBit') {
      patch.params[p.key] = raw[66] & p.bitMask ? 1 : 0;
    } else if (p.kind === 'lfoTargetBits') {
      const bits = raw[66] & 0x38;
      if (bits & 0x20) patch.params[p.key] = 3;      // VCA
      else if (bits & 0x10) patch.params[p.key] = 2; // Osc B
      else if (bits & 0x08) patch.params[p.key] = 1; // Osc A
      else patch.params[p.key] = 0;                  // Osc A+B
    }
  }

  // Preserved reserved / unison chord / 48-byte microtuning table
  patch.extra.reserved85 = raw[85] & 0xFF;
  for (let i = 0; i < 8; i++) patch.extra.chord[i] = raw[86 + i] & 0xFF;
  for (let i = 0; i < 48; i++) patch.extra.tuning[i] = raw[94 + i] & 0xFF;

  // Tail decoding (0x6F fixed vs older 0x6D/0x6E null-terminated variable name)
  if (formatVersion >= PATCH_VERSION_6F && raw.length >= RAW_PATCH_LENGTH) {
    let nameStr = '';
    for (let i = 0; i < HARDWARE_NAME_MAX; i++) {
      const c = raw[150 + i];
      if (c === 0) break;
      if (c >= 0x20 && c <= 0x7E) nameStr += String.fromCharCode(c);
    }
    patch.name = nameStr.trim();
    patch.params.lfoAftertouch = u16ToV14(readU16LE(raw, 166));
    patch.params.voiceSpread = clampParam('voiceSpread', raw[168]);
    patch.params.keyTrackRef = clampParam('keyTrackRef', raw[169]);
    patch.params.glideMode = clampParam('glideMode', raw[170]);
    patch.params.pbRange = clampParam('pbRange', Math.round(readU16LE(raw, 171) / 2048));
  } else {
    // Legacy 0x6D / 0x6E variable-length null-delimited name at offset 150
    let end = 150;
    let nameStr = '';
    while (end < raw.length && raw[end] !== 0 && end < 150 + 32) {
      const c = raw[end];
      if (c >= 0x20 && c <= 0x7E) nameStr += String.fromCharCode(c);
      end++;
    }
    patch.name = nameStr.trim();
    const afterName = end < raw.length && raw[end] === 0 ? end + 1 : end;
    if (afterName + 2 <= raw.length) {
      patch.params.lfoAftertouch = u16ToV14(readU16LE(raw, afterName));
    }
  }

  return { patch, formatVersion };
}

// ==================== SYSEX ENCODE / DECODE ====================
export function encodePatchSysEx(patch, slot = SCRATCH_SLOT) {
  const s = clampSlot(slot);
  const addrLo = s & 0x7F;
  const addrHi = (s >> 7) & 0x7F;
  const packed = packBytesTo7Bit(packRawPatch(patch));

  const out = new Uint8Array(SYSEX_HEADER.length + 3 + packed.length + 1);
  out.set(SYSEX_HEADER, 0);
  out[8] = CMD_WRITE;
  out[9] = addrLo;
  out[10] = addrHi;
  out.set(packed, 11);
  out[out.length - 1] = 0xF7;
  return out;
}

export function decodePatchSysEx(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 15 || data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  for (let i = 0; i < SYSEX_HEADER.length; i++) {
    if (data[i] !== SYSEX_HEADER[i]) return null;
  }
  if (data[8] !== CMD_WRITE) return null;

  const addrLo = data[9] & 0x7F;
  const addrHi = data[10] & 0x7F;
  const slot = addrLo + (addrHi << 7);
  // Ignore System Data dumps (addr 0x7E 0x03 = 510)
  if (slot >= TOTAL_SLOTS) return null;

  const raw = unpack7BitToBytes(data.subarray(11, data.length - 1));
  const unpacked = unpackRawPatch(raw);
  if (!unpacked) return null;

  const { bank, patchNum } = slotToBankPatch(slot);
  return {
    slot,
    bank,
    patchNum,
    formatVersion: unpacked.formatVersion,
    patch: unpacked.patch,
  };
}

/**
 * Detect a Pro-800 SysEx Write ACK (OK):
 *   F0 00 20 32 00 01 24 00 01 00 00 F7
 */
export function decodeAckSysEx(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 12 || data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  for (let i = 0; i < SYSEX_HEADER.length; i++) {
    if (data[i] !== SYSEX_HEADER[i]) return null;
  }
  if (data[8] === 0x01 && data[9] === 0x00 && data[10] === 0x00) {
    return { ok: true };
  }
  return null;
}

/**
 * Detect a Pro-800 SysEx reply indicating an unwritten / empty preset slot:
 *  - Bare 2-byte empty SysEx: F0 F7 (what FW 1.4.6 sends for unwritten slots!)
 *  - Error opcode 0x01 with non-zero status (e.g. F0 00 20 32 00 01 24 00 01 00 01 F7)
 *  - Dump opcode 0x78 for slot 0..399 whose payload lacks the 0x006116A5 patch magic
 */
export function decodeEmptySlotSysEx(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length === 2 && data[0] === 0xF0 && data[1] === 0xF7) {
    return { empty: true, slot: null, reason: 'empty-f0-f7' };
  }
  if (data.length < 11 || data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  for (let i = 0; i < SYSEX_HEADER.length; i++) {
    if (data[i] !== SYSEX_HEADER[i]) return null;
  }

  const cmd = data[8];
  if (cmd === 0x01) {
    // 01 00 00 is Write ACK (OK), not an error/empty slot
    if (data.length >= 12 && data[9] === 0x00 && data[10] === 0x00) return null;
    return { empty: true, slot: null, reason: 'error-01' };
  }
  if (cmd === CMD_WRITE && data.length >= 12) {
    const slot = (data[9] & 0x7F) + ((data[10] & 0x7F) << 7);
    if (slot < TOTAL_SLOTS) {
      const raw = unpack7BitToBytes(data.subarray(11, data.length - 1));
      if (!unpackRawPatch(raw)) {
        return { empty: true, slot, reason: 'unwritten-flash' };
      }
    }
  }
  return null;
}

export function encodeRequestPatch(slot) {
  const s = clampSlot(slot);
  return new Uint8Array([
    ...SYSEX_HEADER,
    CMD_READ,
    s & 0x7F,
    (s >> 7) & 0x7F,
    0xF7,
  ]);
}

export function encodeVersionRequest() {
  return new Uint8Array([...SYSEX_HEADER, CMD_VERSION_REQ, 0x00, 0xF7]);
}

export function decodeVersionResponse(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (data.length < 14 || data[0] !== 0xF0 || data[data.length - 1] !== 0xF7) return null;
  for (let i = 0; i < SYSEX_HEADER.length; i++) {
    if (data[i] !== SYSEX_HEADER[i]) return null;
  }
  if (data[8] !== CMD_VERSION_RESP || data[9] !== 0x00) return null;
  return {
    major: data[10],
    minor: data[11],
    patch: data[12],
    text: `${data[10]}.${data[11]}.${data[12]}`,
  };
}

// ==================== LIVE MIDI CC & PROGRAM CHANGE ====================
export function encodeBankAndProgramChange(channel, slot) {
  const ch = Math.max(1, Math.min(16, Math.round(Number(channel) || 1))) - 1;
  const { bank, patchNum } = slotToBankPatch(slot);
  return [
    new Uint8Array([0xB0 | ch, 0x00, bank & 0x7F]),
    new Uint8Array([0xC0 | ch, patchNum & 0x7F]),
  ];
}

/**
 * Pro-800 FW 1.4.x 11-bit continuous CC encoding.
 * Hardware-verified behavior:
 *   - Coarse CC (MSB, 8..42) sets the full 16-bit parameter via 7-bit scaling (~msb * 65535 / 127).
 *   - Fine CC (LSB, 80..117) executes:  u16 = (u16 & 0xF000) | (lsb << 5)
 *     keeping only the top 4 bits (16 buckets of ~62.4 LED units) and placing 7-bit LSB in bits 11..5.
 * This yields true 11-bit (2,048-step, ~0.49 LED unit) resolution across 0..999.
 */
export function encodeContinuousCCPair(v14) {
  const c = Math.max(0, Math.min(MAX_14BIT, Math.round(Number(v14) || 0)));
  if (c >= MAX_14BIT) {
    // MSB=127 alone hits exact 0xFFFF (999); a trailing LSB=127 would truncate to 0xFFE0 (998.5).
    return { top4: 0xF000, msb: 127, lsb: 127, exactMax: true };
  }
  const u16 = v14ToU16(c);
  const u11 = Math.min(2047, (u16 + 16) >>> 5);
  const top4 = ((u11 >>> 7) & 0x0F) << 12;
  const lsb = u11 & 0x7F;
  const target = top4 | (lsb << 5);

  const inBucket = (m) => {
    if (m < 0 || m > 127) return false;
    const a = Math.floor((m * 65535) / 127);
    const b = ((m << 9) | (m << 2)) & 0xFFFF;
    return (a & 0xF000) === top4 && (b & 0xF000) === top4;
  };

  let msb = Math.round((target * 127) / 65535);
  if (!inBucket(msb)) {
    for (const d of [1, -1, 2, -2]) {
      if (inBucket(msb + d)) {
        msb += d;
        break;
      }
    }
  }
  return { top4, msb, lsb, exactMax: false };
}

/**
 * Decode an incoming 7-bit MSB CC (0..127) from Pro-800 knobs into our 14-bit range (0..16383).
 */
export function decodeContinuousCCMsb(ccVal) {
  const c = Math.max(0, Math.min(127, Math.round(Number(ccVal) || 0)));
  return Math.round((c * MAX_14BIT) / 127);
}

/**
 * Apply an incoming Pro-800 Fine/LSB CC (0..127) onto an existing 14-bit value,
 * matching hardware `(u16 & 0xF000) | (lsb << 5)`.
 */
export function applyContinuousCCLsb(curV14, lsb) {
  const u16 = v14ToU16(curV14);
  const nextU16 = (u16 & 0xF000) | ((lsb & 0x7F) << 5);
  return u16ToV14(nextU16);
}

/**
 * Encode a live parameter change as one or two 3-byte MIDI CC messages.
 */
export function encodeParamCCs(channel, key, value) {
  const p = PARAM_BY_KEY.get(key);
  if (!p) return [];
  const ch = Math.max(1, Math.min(16, Math.round(Number(channel) || 1))) - 1;
  const val = clampParam(key, value);

  if (p.kind === 'u16') {
    const { msb, lsb, exactMax } = encodeContinuousCCPair(val);
    if (exactMax) {
      return [new Uint8Array([0xB0 | ch, p.ccMsb, msb])];
    }
    return [
      new Uint8Array([0xB0 | ch, p.ccMsb, msb]),
      new Uint8Array([0xB0 | ch, p.ccLsb, lsb]),
    ];
  }

  if (p.kind === 'pbRange') {
    const msb = Math.min(127, val << 2);
    return [new Uint8Array([0xB0 | ch, p.ccMsb, msb])];
  }

  if (p.kind === 'toggle' || p.kind === 'lfoBit') {
    return [new Uint8Array([0xB0 | ch, p.cc, val ? 0x40 : 0x00])];
  }

  if (p.kind === 'enum' || p.kind === 'lfoTargetBits') {
    const ccVal = p.ccValues ? (p.ccValues[val] ?? 0) : 0;
    return [new Uint8Array([0xB0 | ch, p.cc, ccVal & 0x7F])];
  }

  return [];
}

/**
 * Decode an incoming stepped MIDI CC value (0..127) into the parameter's discrete index.
 */
export function decodeSteppedCCValue(p, ccVal) {
  if (p.kind === 'toggle' || p.kind === 'lfoBit') {
    return ccVal >= 64 ? 1 : 0;
  }
  if (p.ccValues && p.ccValues.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < p.ccValues.length; i++) {
      const d = Math.abs(ccVal - p.ccValues[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }
  return clampParam(p.key, ccVal);
}
