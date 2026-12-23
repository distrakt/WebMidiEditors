import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  RAW_PROGRAM_BYTES,
  MOD_MATRIX_SLOTS,
  SEQ_STEP_COUNT,
  FX_SLOT_COUNT,
  FX_PARAMS_PER_SLOT,
  MOD_SOURCES,
  MOD_DESTINATIONS,
  FX_ALGORITHMS,
  PARAMETERS,
  PARAM_BY_KEY,
  PARAM_BY_BYTE,
  FX_PARAM_BASES,
  FX_TYPE_BYTES,
  formatSlotCode,
  formatSigned128,
  formatLfoRate,
  formatSeqStep,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  writeNameToBytes,
  getParamValue,
  setParamValue,
  getModSlot,
  setModSlotField,
  getSeqStep,
  setSeqStep,
  getFxParamByteIndex,
  getFxParamValue,
  setFxParamValue,
  encodeAppNotify,
  decodeAppNotifyResponse,
  encodeNrpnMessages,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeBankAndProgramChange,
} from './deepmind12-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const { GROUP_SIZE, RAM_GROUPS, getGroupInfo, slotToHardwareAddress, createEmptySlot, sanitizeFilename } =
  bankStoreMod;

const SLOT_KEYS = Array.from({ length: GROUP_SIZE }, (_, i) => i);

const COMPANION_DISPLAY = {
  lfo1arpsync: 'lfo1rate',
  lfo2arpsync: 'lfo2rate',
};

const dom = {};
const modMatrixUi = [];
const seqStepUi = [];
const fxSlotUi = []; // 4 slots x 12 dynamic sliders

let detectedDeviceId = 0; // 0..15 (default Device ID 1)
const nrpnRxState = { msb: 0, lsb: 0, dataMsb: 0, active: false };
const nrpnThrottle = new Map();

function getActiveDeviceId() {
  return detectedDeviceId;
}

function bindCustomDom() {
  dom.pillsOsc1 = document.getElementById('pills-osc1');
  dom.pillsOsc2 = document.getElementById('pills-osc2');
  dom.pillsVca = document.getElementById('pills-vca');
  dom.pillsLfo1 = document.getElementById('pills-lfo1');
  dom.pillsLfo2 = document.getElementById('pills-lfo2');
  dom.pillsVcf = document.getElementById('pills-vcf');
  dom.pillsVcfEnv = document.getElementById('pills-vcfenv');
  dom.deepSummaryBadge = document.getElementById('deep-summary-badge');
  dom.tabBtnMod = document.getElementById('tab-btn-mod');
  dom.tabBtnSeq = document.getElementById('tab-btn-seq');
  dom.tabBtnArp = document.getElementById('tab-btn-arp');
  dom.modMatrixRows = document.getElementById('mod-matrix-rows');
  dom.seqStepRows = document.getElementById('seq-step-rows');
  dom.fxContainers = [0, 1, 2, 3].map((i) => ({
    params: document.getElementById(`ctrl-fx${i + 1}-params`),
    note: document.getElementById(`fx${i + 1}-bypass-note`),
  }));
}

function isWritableOrigin(origin) {
  return (
    origin?.kind === 'ram' &&
    typeof origin.bank === 'number' &&
    origin.bank >= 0 &&
    origin.bank < NUM_BANKS &&
    typeof origin.patchNum === 'number' &&
    origin.patchNum >= 0 &&
    origin.patchNum < PATCHES_PER_BANK
  );
}

function findGroupSlotIndex(bank, hwBank, patchNum) {
  if (!bank) return -1;
  const g = getGroupInfo(bank.groupId);
  if (hwBank !== g.bank) return -1;
  const idx = patchNum - g.start;
  return idx >= 0 && idx < GROUP_SIZE ? idx : -1;
}

function formatParamValue(p, val, active) {
  if (p.key === 'lfo1rate') return formatLfoRate(val, getParamValue(active, PARAM_BY_KEY.get('lfo1arpsync')));
  if (p.key === 'lfo2rate') return formatLfoRate(val, getParamValue(active, PARAM_BY_KEY.get('lfo2arpsync')));
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

// ==================== THROTTLED LIVE 14-BIT NRPN SENDER ====================
function clearNrpnThrottle() {
  for (const entry of nrpnThrottle.values()) {
    if (entry.timer) clearTimeout(entry.timer);
  }
  nrpnThrottle.clear();
}

function transmitNrpnNow(ctx, nrpnId, rawVal, description) {
  if (!ctx.state.midiOut) return;
  const msgs = encodeNrpnMessages(ctx.state.channel, nrpnId, rawVal);
  try {
    for (const m of msgs) {
      ctx.state.midiOut.send(m);
    }
    if (description) {
      const flat = new Uint8Array(12);
      msgs.forEach((m, idx) => flat.set(m, idx * 3));
      ctx.logMidi('tx', description, flat);
    }
  } catch (err) {
    ctx.logMidi('err', `NRPN send failed: ${err.message}`);
  }
}

function scheduleNrpnEdit(ctx, key, nrpnId, rawVal, description, isFinal) {
  if (!ctx.state.midiOut) return;
  const entry = nrpnThrottle.get(key) || { lastSentAt: 0, lastVal: null, timer: null };
  const now = performance.now();
  if (entry.timer) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
  if (isFinal) {
    if (entry.lastVal !== rawVal) {
      transmitNrpnNow(ctx, nrpnId, rawVal, description);
      entry.lastSentAt = now;
      entry.lastVal = rawVal;
    }
    nrpnThrottle.set(key, entry);
    return;
  }
  const elapsed = now - entry.lastSentAt;
  if (elapsed >= 20 && entry.lastVal !== rawVal) {
    transmitNrpnNow(ctx, nrpnId, rawVal, description);
    entry.lastSentAt = now;
    entry.lastVal = rawVal;
  } else {
    entry.timer = setTimeout(() => {
      entry.timer = null;
      transmitNrpnNow(ctx, nrpnId, rawVal, description);
      entry.lastSentAt = performance.now();
      entry.lastVal = rawVal;
    }, Math.max(4, 20 - elapsed));
  }
  nrpnThrottle.set(key, entry);
}

// ==================== HERO STATUS PILLS ====================
function renderStatusPills(ctx, container, pills) {
  if (!container) return;
  container.innerHTML = '';
  for (const pill of pills) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `status-pill${pill.tone === 'cyan' ? ' tone-cyan' : ''}`;
    btn.textContent = pill.label;
    btn.title = pill.title || `Open Deep Dive (${pill.label})`;
    btn.addEventListener('click', () => ctx.openDeepDiveTab(pill.tab));
    container.appendChild(btn);
  }
}

function countActiveModMatrix(patch) {
  let active = 0;
  for (let i = 0; i < MOD_MATRIX_SLOTS; i++) {
    const s = getModSlot(patch, i);
    if (s.source !== 0 && s.destination !== 0 && s.depth !== 128) active++;
  }
  return active;
}

function hasNonLinearCurves(gv, prefix) {
  return (
    gv(`${prefix}atkcurve`) !== 128 ||
    gv(`${prefix}dcycurve`) !== 128 ||
    gv(`${prefix}suscurve`) !== 128 ||
    gv(`${prefix}relcurve`) !== 128
  );
}

function refreshHeroPillsAndSummary(ctx, active = ctx.displayedPatch()) {
  const gv = (key) => getParamValue(active, PARAM_BY_KEY.get(key));

  const pOsc1 = [];
  if (gv('osc1aftpm') > 0 || gv('osc1mwpm') > 0) {
    pOsc1.push({ label: 'AFT/MW', tab: 'tab-dd-extras', title: 'OSC 1 Aftertouch/ModWheel Pitch Mod active in Deep Dive' });
  }
  if (gv('osc1pmodmode') === 1) {
    pOsc1.push({ label: 'O1 ONLY', tab: 'tab-dd-extras', tone: 'cyan', title: 'OSC 1 Pitch Mod affects OSC 1 Only' });
  }
  if (gv('osckeyreset') === 1) {
    pOsc1.push({ label: 'KEY RST', tab: 'tab-dd-extras', tone: 'cyan', title: 'OSC Key-Down Phase Reset active' });
  }
  renderStatusPills(ctx, dom.pillsOsc1, pOsc1);

  const pOsc2 = [];
  if (gv('osc2pmoddepth') > 0) {
    pOsc2.push({ label: 'O2 PMOD', tab: 'tab-dd-extras', title: 'OSC 2 Pitch Mod active in Deep Dive' });
  }
  if (gv('portamode') !== 0) {
    pOsc2.push({ label: 'PORTA MODE', tab: 'tab-dd-extras', tone: 'cyan', title: 'Non-default Portamento Mode in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsOsc2, pOsc2);

  const pVca = [];
  if (hasNonLinearCurves(gv, 'vca')) {
    pVca.push({ label: 'CURVES', tab: 'tab-dd-env', title: 'VCA Envelope non-linear curves in Deep Dive' });
  }
  if (gv('vcatrig') !== 0) {
    pVca.push({ label: 'TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'VCA Envelope non-Key trigger in Deep Dive' });
  }
  if (gv('voicedrift') > 0 || gv('paramdrift') > 0) {
    pVca.push({ label: 'DRIFT', tab: 'tab-dd-extras', title: 'Analog Voice/Param Drift active in Deep Dive' });
  }
  renderStatusPills(ctx, dom.pillsVca, pVca);

  const pLfo1 = [];
  if (gv('lfo1slew') > 0) pLfo1.push({ label: 'SLEW', tab: 'tab-dd-extras', title: 'LFO 1 Slew active in Deep Dive' });
  if (gv('lfo1phase') !== 0) pLfo1.push({ label: gv('lfo1phase') === 1 ? 'MONO' : 'SPREAD', tab: 'tab-dd-extras', tone: 'cyan', title: 'LFO 1 Phase/Spread in Deep Dive' });
  renderStatusPills(ctx, dom.pillsLfo1, pLfo1);

  const pLfo2 = [];
  if (gv('lfo2slew') > 0) pLfo2.push({ label: 'SLEW', tab: 'tab-dd-extras', title: 'LFO 2 Slew active in Deep Dive' });
  if (gv('lfo2phase') !== 0) pLfo2.push({ label: gv('lfo2phase') === 1 ? 'MONO' : 'SPREAD', tab: 'tab-dd-extras', tone: 'cyan', title: 'LFO 2 Phase/Spread in Deep Dive' });
  renderStatusPills(ctx, dom.pillsLfo2, pLfo2);

  const pVcf = [];
  if (gv('vcfpbfreq') > 0) pVcf.push({ label: 'PB→VCF', tab: 'tab-dd-extras', title: 'Pitch Bend → VCF Cutoff active in Deep Dive' });
  if (gv('vcflfosel') === 0) pVcf.push({ label: 'LFO 1', tab: 'tab-dd-extras', tone: 'cyan', title: 'VCF LFO Source = LFO 1 in Deep Dive' });
  if (gv('vcfaftlfo') > 0 || gv('vcfmwlfo') > 0) pVcf.push({ label: 'AFT/MW', tab: 'tab-dd-extras', title: 'VCF Aftertouch/MW LFO depth in Deep Dive' });
  renderStatusPills(ctx, dom.pillsVcf, pVcf);

  const pVcfEnv = [];
  if (hasNonLinearCurves(gv, 'vcf')) pVcfEnv.push({ label: 'CURVES', tab: 'tab-dd-env', title: 'VCF Envelope non-linear curves in Deep Dive' });
  if (gv('vcftrig') !== 0) pVcfEnv.push({ label: 'TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'VCF Envelope non-Key trigger in Deep Dive' });
  renderStatusPills(ctx, dom.pillsVcfEnv, pVcfEnv);

  const activeModCount = countActiveModMatrix(active);
  const seqOn = gv('seqenable') === 1;
  const arpOn = gv('arpon') === 1;
  if (dom.tabBtnMod) dom.tabBtnMod.textContent = activeModCount > 0 ? `Mod Matrix (${activeModCount})` : 'Mod Matrix (8 Busses)';
  if (dom.tabBtnSeq) dom.tabBtnSeq.textContent = seqOn ? 'Control Sequencer (On)' : 'Control Sequencer (32-Step)';
  if (dom.tabBtnArp) dom.tabBtnArp.textContent = arpOn ? 'Arpeggiator (On)' : 'Arpeggiator';

  if (dom.deepSummaryBadge) {
    const bits = [];
    if (activeModCount > 0) bits.push(`Mod (${activeModCount})`);
    if (seqOn) bits.push('Ctrl Seq On');
    if (arpOn) bits.push('Arp On');
    if (gv('voicedrift') > 0 || gv('paramdrift') > 0) bits.push('Drift');
    dom.deepSummaryBadge.textContent = bits.length > 0 ? bits.join(' · ') : 'All deep sections neutral';
  }
}

// ==================== DYNAMIC 4-SLOT FX RACK (34 ALGORITHMS) ====================
function buildFxSlotControls(ctx) {
  fxSlotUi.length = 0;
  for (let s = 0; s < FX_SLOT_COUNT; s++) {
    const container = dom.fxContainers[s]?.params;
    const rows = [];
    if (container) {
      container.innerHTML = '';
      for (let p = 0; p < FX_PARAMS_PER_SLOT; p++) {
        const byteIndex = getFxParamByteIndex(s, p);
        const row = document.createElement('div');
        row.className = 'param-slider-row hidden';

        const labelRow = document.createElement('div');
        labelRow.className = 'param-label-row';
        const nameEl = document.createElement('label');
        nameEl.className = 'param-name';
        const inputId = `param-fx${s + 1}-p${p + 1}`;
        nameEl.htmlFor = inputId;
        const badge = document.createElement('span');
        badge.className = 'param-num';
        badge.textContent = `#${byteIndex}`;
        const labelSpan = document.createElement('span');
        labelSpan.textContent = `Param ${p + 1}`;
        nameEl.append(badge, labelSpan);

        const valSpan = document.createElement('span');
        valSpan.className = 'param-value';
        labelRow.append(nameEl, valSpan);

        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'max-slider';
        input.id = inputId;
        input.min = '0';
        input.max = '255';
        input.step = '1';

        const onEdit = (isFinal) => {
          if (ctx.state.comparingOriginal) {
            syncFxSlots(ctx.displayedPatch());
            return;
          }
          const res = setFxParamValue(ctx.state.patch, s, p, input.value);
          input.style.setProperty('--pct', `${(res.value / 255) * 100}%`);
          valSpan.textContent = String(res.value);
          ctx.markScratchChanged();
          scheduleNrpnEdit(
            ctx,
            `fx:${s}:${p}`,
            res.byteIndex,
            res.value,
            `NRPN #${res.byteIndex} FX${s + 1} ${labelSpan.textContent} = ${res.value}`,
            isFinal
          );
        };
        input.addEventListener('input', () => onEdit(false));
        input.addEventListener('change', () => onEdit(true));
        input.addEventListener('dblclick', () => {
          if (ctx.state.comparingOriginal) return;
          const orig = getFxParamValue(ctx.state.cleanPatch, s, p);
          input.value = String(orig);
          onEdit(true);
        });

        row.append(labelRow, input);
        container.appendChild(row);
        rows.push({ row, labelSpan, input, valSpan, byteIndex });
      }
    }
    fxSlotUi.push(rows);
  }
}

function syncFxSlots(active) {
  for (let s = 0; s < FX_SLOT_COUNT; s++) {
    const fxType = Math.min(FX_ALGORITHMS.length - 1, active.bytes[FX_TYPE_BYTES[s]] & 0xff);
    const alg = FX_ALGORITHMS[fxType] || FX_ALGORITHMS[0];
    const container = dom.fxContainers[s]?.params;
    if (container) {
      container.style.setProperty('--col-rows', String(Math.max(1, Math.ceil(alg.params.length / 2))));
    }
    const rows = fxSlotUi[s] || [];
    for (let p = 0; p < rows.length; p++) {
      const ui = rows[p];
      const visible = p < alg.params.length;
      ui.row.classList.toggle('hidden', !visible);
      if (visible) {
        ui.labelSpan.textContent = alg.params[p];
        const val = getFxParamValue(active, s, p);
        ui.input.value = String(val);
        ui.input.style.setProperty('--pct', `${(val / 255) * 100}%`);
        ui.valSpan.textContent = String(val);
      }
    }
    dom.fxContainers[s]?.note?.classList.toggle('hidden', fxType !== 0);
  }
}

// ==================== CUSTOM DEEP DIVE TABLES (MOD MATRIX & 32-STEP CTRL SEQ) ====================
function fillSelectOptions(sel, list) {
  sel.innerHTML = '';
  for (let i = 0; i < list.length; i++) {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = list[i];
    sel.appendChild(opt);
  }
}

function buildModMatrix(ctx) {
  if (!dom.modMatrixRows) return;
  dom.modMatrixRows.innerHTML = '';
  modMatrixUi.length = 0;

  for (let i = 0; i < MOD_MATRIX_SLOTS; i++) {
    const row = document.createElement('div');
    row.className = 'mod-bus-row';

    const num = document.createElement('span');
    num.className = 'mod-bus-num';
    num.textContent = `#${String(i + 1).padStart(2, '0')}`;

    const srcSel = document.createElement('select');
    srcSel.setAttribute('aria-label', `Mod Bus ${i + 1} Source`);
    fillSelectOptions(srcSel, MOD_SOURCES);

    const amtWrap = document.createElement('div');
    amtWrap.className = 'mod-amt-cell';
    const amtInput = document.createElement('input');
    amtInput.type = 'range';
    amtInput.className = 'max-slider bipolar';
    amtInput.min = '0';
    amtInput.max = '255';
    amtInput.step = '1';
    amtInput.setAttribute('aria-label', `Mod Bus ${i + 1} Depth`);
    const amtVal = document.createElement('span');
    amtVal.className = 'param-value';
    amtWrap.append(amtInput, amtVal);

    const dstSel = document.createElement('select');
    dstSel.setAttribute('aria-label', `Mod Bus ${i + 1} Destination`);
    fillSelectOptions(dstSel, MOD_DESTINATIONS);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-mini';
    clearBtn.textContent = '×';
    clearBtn.title = `Clear Mod Bus ${i + 1}`;

    const updateRowStyle = () => {
      const s = getModSlot(ctx.displayedPatch(), i);
      row.classList.toggle('active', s.source !== 0 && s.destination !== 0 && s.depth !== 128);
    };

    srcSel.addEventListener('change', () => {
      srcSel.blur();
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'source', srcSel.value);
      updateRowStyle();
      ctx.markScratchChanged();
      refreshHeroPillsAndSummary(ctx);
      scheduleNrpnEdit(ctx, `mm:${i}:src`, res.byteIndex, res.value, `NRPN #${res.byteIndex} Mod ${i + 1} Src = ${MOD_SOURCES[res.value]}`, true);
    });

    dstSel.addEventListener('change', () => {
      dstSel.blur();
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'destination', dstSel.value);
      updateRowStyle();
      ctx.markScratchChanged();
      refreshHeroPillsAndSummary(ctx);
      scheduleNrpnEdit(ctx, `mm:${i}:dst`, res.byteIndex, res.value, `NRPN #${res.byteIndex} Mod ${i + 1} Dst = ${MOD_DESTINATIONS[res.value]}`, true);
    });

    const onDepth = (isFinal) => {
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'depth', amtInput.value);
      amtInput.style.setProperty('--pct', `${(res.value / 255) * 100}%`);
      amtVal.textContent = formatSigned128(res.value);
      updateRowStyle();
      ctx.markScratchChanged();
      refreshHeroPillsAndSummary(ctx);
      scheduleNrpnEdit(ctx, `mm:${i}:dep`, res.byteIndex, res.value, `NRPN #${res.byteIndex} Mod ${i + 1} Depth = ${formatSigned128(res.value)}`, isFinal);
    };
    amtInput.addEventListener('input', () => onDepth(false));
    amtInput.addEventListener('change', () => onDepth(true));
    amtInput.addEventListener('dblclick', () => {
      if (ctx.state.comparingOriginal) return;
      amtInput.value = '128';
      onDepth(true);
    });

    clearBtn.addEventListener('click', () => {
      if (ctx.state.comparingOriginal) return;
      const r1 = setModSlotField(ctx.state.patch, i, 'source', 0);
      const r2 = setModSlotField(ctx.state.patch, i, 'destination', 0);
      const r3 = setModSlotField(ctx.state.patch, i, 'depth', 128);
      syncModMatrix(ctx.displayedPatch());
      ctx.markScratchChanged();
      refreshHeroPillsAndSummary(ctx);
      transmitNrpnNow(ctx, r1.byteIndex, 0, `Clear Mod ${i + 1} Src`);
      transmitNrpnNow(ctx, r2.byteIndex, 0, `Clear Mod ${i + 1} Dst`);
      transmitNrpnNow(ctx, r3.byteIndex, 128, `Clear Mod ${i + 1} Depth`);
    });

    row.append(num, srcSel, amtWrap, dstSel, clearBtn);
    dom.modMatrixRows.appendChild(row);
    modMatrixUi.push({ row, srcSel, amtInput, amtVal, dstSel });
  }
}

function syncModMatrix(active) {
  for (let i = 0; i < modMatrixUi.length; i++) {
    const ui = modMatrixUi[i];
    const s = getModSlot(active, i);
    ui.srcSel.value = String(s.source);
    ui.dstSel.value = String(s.destination);
    ui.amtInput.value = String(s.depth);
    ui.amtInput.style.setProperty('--pct', `${(s.depth / 255) * 100}%`);
    ui.amtVal.textContent = formatSigned128(s.depth);
    ui.row.classList.toggle('active', s.source !== 0 && s.destination !== 0 && s.depth !== 128);
  }
}

function buildSeqStepGrid(ctx) {
  if (!dom.seqStepRows) return;
  dom.seqStepRows.innerHTML = '';
  seqStepUi.length = 0;

  for (let i = 0; i < SEQ_STEP_COUNT; i++) {
    const row = document.createElement('div');
    row.className = 'step-row step-row-4';

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(i + 1).padStart(2, '0');

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'step-glide-btn';
    skipBtn.textContent = 'Skip';

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.className = 'max-slider bipolar';
    slider.min = '1';
    slider.max = '255';
    slider.step = '1';
    slider.setAttribute('aria-label', `Ctrl Seq Step ${i + 1} Value`);

    const valSpan = document.createElement('span');
    valSpan.className = 'param-value';

    skipBtn.addEventListener('click', () => {
      if (ctx.state.comparingOriginal) return;
      const cur = getSeqStep(ctx.state.patch, i);
      const next = cur === 0 ? 128 : 0;
      const res = setSeqStep(ctx.state.patch, i, next);
      syncSeqStepGrid(ctx.displayedPatch());
      ctx.markScratchChanged();
      scheduleNrpnEdit(ctx, `seq:${i}`, res.byteIndex, res.value, `NRPN #${res.byteIndex} Seq Step ${i + 1} = ${formatSeqStep(res.value)}`, true);
    });

    const onVal = (isFinal) => {
      if (ctx.state.comparingOriginal) { syncSeqStepGrid(ctx.displayedPatch()); return; }
      const res = setSeqStep(ctx.state.patch, i, slider.value);
      slider.style.setProperty('--pct', `${((res.value - 1) / 254) * 100}%`);
      valSpan.textContent = formatSeqStep(res.value);
      skipBtn.classList.remove('active');
      ctx.markScratchChanged();
      scheduleNrpnEdit(ctx, `seq:${i}`, res.byteIndex, res.value, `NRPN #${res.byteIndex} Seq Step ${i + 1} = ${formatSeqStep(res.value)}`, isFinal);
    };
    slider.addEventListener('input', () => onVal(false));
    slider.addEventListener('change', () => onVal(true));
    slider.addEventListener('dblclick', () => {
      if (ctx.state.comparingOriginal) return;
      slider.value = '128';
      onVal(true);
    });

    row.append(num, skipBtn, slider, valSpan);
    dom.seqStepRows.appendChild(row);
    seqStepUi.push({ row, skipBtn, slider, valSpan });
  }
}

function syncSeqStepGrid(active) {
  const seqLen = getParamValue(active, PARAM_BY_KEY.get('seqlength')) + 1;
  for (let i = 0; i < seqStepUi.length; i++) {
    const ui = seqStepUi[i];
    const v = getSeqStep(active, i);
    const isSkip = v === 0;
    ui.skipBtn.classList.toggle('active', isSkip);
    const displaySlider = isSkip ? 128 : v;
    ui.slider.value = String(displaySlider);
    ui.slider.style.setProperty('--pct', `${((displaySlider - 1) / 254) * 100}%`);
    ui.valSpan.textContent = formatSeqStep(v);
    ui.row.classList.toggle('dimmed', i >= seqLen || isSkip);
  }
}

// ==================== FOLLOW KNOBS (INCOMING 14-BIT NRPN) ====================
function applyIncomingNrpn(ctx, nrpnId, rawVal) {
  if (!ctx.state.followKnobs || ctx.state.bankTransferActive || ctx.state.comparingOriginal) return false;
  if (nrpnId < 0 || nrpnId >= RAW_PROGRAM_BYTES) return false;

  const patch = ctx.state.patch;
  patch.bytes[nrpnId] = rawVal & 0xff;

  if (nrpnId >= 223 && nrpnId < 240) {
    patch.name = normalizeHardwareName(
      String.fromCharCode(...Array.from(patch.bytes.subarray(223, 239)).filter((c) => c >= 0x20 && c <= 0x7e))
    ).trim();
    ctx.markScratchChanged();
    ctx.flashFollowKnobsLed();
    return true;
  }

  const p = PARAM_BY_BYTE.get(nrpnId);
  if (p) {
    ctx.paramControls.deleteStash(p.key);
    const uiVal = getParamValue(patch, p);
    ctx.paramControls.syncOne(p.key, uiVal);
    if (COMPANION_DISPLAY[p.key]) {
      const ck = COMPANION_DISPLAY[p.key];
      ctx.paramControls.syncOne(ck, getParamValue(patch, PARAM_BY_KEY.get(ck)));
    }
    if (FX_TYPE_BYTES.includes(nrpnId)) {
      syncFxSlots(patch);
    }
    if (nrpnId === 119) {
      syncSeqStepGrid(patch);
    }
    refreshHeroPillsAndSummary(ctx, patch);
    ctx.refreshEnvelopes();
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob ${p.name} (NRPN #${nrpnId}) = ${formatParamValue(p, uiVal, patch)}`);
    return true;
  }

  if (nrpnId >= 93 && nrpnId <= 116) {
    syncModMatrix(patch);
    refreshHeroPillsAndSummary(ctx, patch);
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob Mod Matrix (NRPN #${nrpnId}) = ${rawVal}`);
    return true;
  } else if (nrpnId >= 123 && nrpnId <= 154) {
    syncSeqStepGrid(patch);
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob Ctrl Seq Step ${nrpnId - 122} (NRPN #${nrpnId}) = ${formatSeqStep(rawVal)}`);
    return true;
  } else {
    for (let s = 0; s < FX_SLOT_COUNT; s++) {
      if (nrpnId >= FX_PARAM_BASES[s] && nrpnId < FX_PARAM_BASES[s] + FX_PARAMS_PER_SLOT) {
        syncFxSlots(patch);
        ctx.refreshSysExPreview();
        ctx.syncDirtyAndPersist();
        ctx.flashFollowKnobsLed();
        ctx.logMidi('rx', `Knob FX${s + 1} Param ${nrpnId - FX_PARAM_BASES[s] + 1} (NRPN #${nrpnId}) = ${rawVal}`);
        return true;
      }
    }
  }
  return false;
}

// ==================== ENGINE DRIVER ====================
const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-deepmind12',
    synthName: 'DeepMind 12',
    hostSynthName: 'Behringer DeepMind 12',
    filePrefix: 'deepmind12',
    defaultGroupLabel: 'DeepMind 12 Group',
    prefsStorageKey: 'behringer-deepmind12-editor-prefs-v1',
    defaultChannel: 1,
    portNameMatch: /deepmind/i,
    readyLogMessage: 'Web MIDI SysEx access granted (Behringer DeepMind 12 SysEx + 14-bit NRPN ready)',
    logCompactThreshold: 18,
    nameInputId: 'hw-name-input',
    supportsFollowKnobs: true,
    followKnobsOnMsg: 'Follow Knobs ON (listening for DeepMind 12 NRPNs)',
    persistScratchDebounceMs: 250,
    syxInvalidMessage: 'No valid Behringer DeepMind 12 SysEx programs found (02H/04H)',
    auditionTooltip:
      'Send directly to DeepMind 12 Edit Buffer (04H) without overwriting Bank A–H memory or your group',
    sysexCopyLabel: '289-byte Edit Buffer SysEx hex',
  },

  chrome: {
    brandBadge: 'DM12',
    brandPrefix: 'BEHRINGER',
    brandAccent: 'DEEPMIND 12',
    subtitle: '12-Voice Analog Poly & 4-Slot FX · Web MIDI SysEx & NRPN Editor',
    midiInTitle: 'Connect to DeepMind 12 MIDI OUT / USB (for Fetch, App Notify & Follow Knobs)',
    midiOutTitle: 'Connect to DeepMind 12 MIDI IN / USB',
    midiChannelTitle: 'MIDI Channel (1–16) for NRPN live editing, Qwerty Play & Program Changes',
    initialLedDigits: 'A001',
    patchNameTitle: 'Program name (first 16 ASCII chars stored on DeepMind 12; full name kept in your group file)',
    fetchBtnTitle: "Fetch any program (A001–H128) or DeepMind 12's live Edit Buffer into the scratch patch",
    resendBtnTitle: "Re-send the scratch patch to DeepMind 12's live Edit Buffer (04H)",
    storeToBtnTitle: 'Choose any DeepMind 12 slot (A001–H128) to save or store the scratch patch',
    followKnobsTitle: 'Animate sliders live when moving faders or menus on DeepMind 12 (via NRPN)',
    importSyxTitle: 'Import a single or multi-program DeepMind 12 .syx file into the scratch patch',
    initialStatusText: 'Ready · Edit Buffer (04H) + NRPN live',
    sidebarAriaLabel: '16-Slot Patch Group Manager',
    eyebrow: 'PATCH GROUP (16 SLOTS)',
    filenamePlaceholder: 'deepmind12-a001-a016.json',
    rangeSelectTitle: 'Switch to any 16-slot DeepMind 12 range (A001–H128)',
    storeBankTitle: 'Store all populated slots in this 16-slot group to DeepMind 12 (Option-click to Store Group To… a different range)',
    fetchBankTitle: 'Fetch all 16 slots in the current bank range from DeepMind 12',
    exportBankSyxTitle: 'Export populated slots in this group as a multi-program .syx file',
    monitor: {
      byteCountText: '289 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (Edit Buffer <code>04H</code> &middot; 245B packed to 280B 7-bit)',
    },
    storeDialog: {
      title: 'Store Program to DeepMind 12 Bank',
      subtitle: 'Writes to DeepMind 12 memory (A001–H128) and updates your sidebar if inside the active 16-slot group.',
      bankLabel: 'Bank (A–H)',
      patchLabel: 'Program (001–128)',
      hintHtml: 'Preserves all 242 program bytes losslessly (including 8-bus Mod Matrix, 32-step Control Sequencer, 4 FX slots, and Env Curves) and stores the first 16 ASCII characters of the name.',
    },
    storeGroupDialog: {
      subtitle: 'Write all non-empty slots in this 16-slot group to any DeepMind 12 bank range (A001–H128).',
      hintHtml: 'Paces writes cleanly across the selected 16-slot range.',
    },
    fetchDialog: {
      title: 'Fetch from DeepMind 12',
      subtitle: 'Read any program (A001–H128) or the live Edit Buffer from DeepMind 12 into Scratch.',
      bankLabel: 'Bank (A–H)',
      patchLabel: 'Program (001–128)',
      selectOnlyLabel: 'Select on DM12',
      selectOnlyTitle: 'Send Bank Select (CC0/CC32) + Program Change to DeepMind 12 without changing Scratch',
      editBufTitle: 'Request current live Edit Buffer (03H)',
    },
    archiveBrowserSubtitle: 'Audition patches straight into the DeepMind 12 Edit Buffer (04H) or pull favorites from .json / .syx files into your active 16-slot group.',
    setupGuide: {
      title: 'Behringer DeepMind 12 — Front-Panel Setup',
      intro: 'Quick checks under GLOBAL → CONNECTIVITY on your DeepMind 12:',
      actions: [
        '<strong>MIDI / USB Receive Channel</strong> — set <strong>Channel</strong> in the top bar to match your DeepMind 12 (or set the synth to <code>ALL</code>).',
        '<strong>Soft Thru (optional)</strong> — keep <code>SOFT THRU = OFF</code> if you don\'t want notes echoed back to the computer.',
      ],
      notes: [
        '<strong>Auto App Handshake (00H)</strong> — the editor sends App Notify on connect to enable live 14-bit NRPN editing, SysEx dumps, and <strong>Follow Knobs</strong> automatically.',
      ],
      logHint: 'DeepMind 12 setup: 00H App Notify auto-sent · match MIDI/USB Channel',
    },
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'OSCILLATORS, NOISE & PORTAMENTO',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-osc-mode',
            label: '1-Osc Mode',
            title: 'Solo OSC 1 Sawtooth (mute OSC 2 & Noise) for clean Juno-style shaping',
          },
          subpanels: [
            { title: 'Oscillator 1 (Saw / Pulse / PWM)', pillsId: 'pills-osc1', items: [{ id: 'ctrl-osc1' }] },
            { title: 'Oscillator 2, Noise & Glide', pillsId: 'pills-osc2', items: [{ id: 'ctrl-osc2' }] },
          ],
        },
        {
          role: 'amp',
          title: 'AMPLIFIER & VOICE (VCA)',
          tag: '12-VOICE POLY · UNISON',
          subpanels: [
            {
              title: 'VCA Envelope (Env 1)',
              pillsId: 'pills-vca',
              envSvgId: 'svg-env-vca',
              items: [{ id: 'ctrl-env-vca' }, { kind: 'divider' }, { id: 'ctrl-amp' }],
            },
          ],
        },
        {
          role: 'lfo',
          title: 'LFO 1 & LFO 2',
          tag: '7 SHAPES · KEY & ARP SYNC',
          bodyClass: 'osc-tri-layout',
          subpanels: [
            { title: 'LFO 1', pillsId: 'pills-lfo1', items: [{ id: 'ctrl-lfo1' }] },
            { title: 'LFO 2', pillsId: 'pills-lfo2', items: [{ id: 'ctrl-lfo2' }] },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER (VCF / HPF) & VCF ENV',
          tag: '2/4-POLE ANALOG LPF · HPF · BOOST',
          bodyClass: 'filter-layout',
          subpanels: [
            { title: 'Low-Pass & High-Pass Filter', pillsId: 'pills-vcf', items: [{ id: 'ctrl-vcf' }] },
            { title: 'VCF Envelope (Env 2)', pillsId: 'pills-vcfenv', envSvgId: 'svg-env-vcf', items: [{ id: 'ctrl-env-vcf' }] },
          ],
        },
        {
          role: 'fx',
          title: 'EFFECTS RACK (4 SLOTS · TC ELECTRONIC / KLARK TEKNIK)',
          span: true,
          tag: '35 ALGORITHMS · 10 ROUTINGS · TRUE BYPASS',
          bodyClass: 'deep-grid-2',
          subpanels: [
            { title: 'FX Routing & Mode', span: true, items: [{ id: 'ctrl-fx-global', layout: 'grid2' }] },
            {
              title: 'FX Slot 1',
              items: [
                { id: 'ctrl-fx1-head', layout: 'grid2' },
                { kind: 'divider' },
                { id: 'ctrl-fx1-params', className: 'param-grid-2-col param-accent-indigo' },
                { kind: 'note', id: 'fx1-bypass-note', className: 'fx-bypass-note', text: 'FX Slot 1 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
            {
              title: 'FX Slot 2',
              items: [
                { id: 'ctrl-fx2-head', layout: 'grid2' },
                { kind: 'divider' },
                { id: 'ctrl-fx2-params', className: 'param-grid-2-col param-accent-indigo' },
                { kind: 'note', id: 'fx2-bypass-note', className: 'fx-bypass-note', text: 'FX Slot 2 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
            {
              title: 'FX Slot 3',
              items: [
                { id: 'ctrl-fx3-head', layout: 'grid2' },
                { kind: 'divider' },
                { id: 'ctrl-fx3-params', className: 'param-grid-2-col param-accent-indigo' },
                { kind: 'note', id: 'fx3-bypass-note', className: 'fx-bypass-note', text: 'FX Slot 3 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
            {
              title: 'FX Slot 4',
              items: [
                { id: 'ctrl-fx4-head', layout: 'grid2' },
                { kind: 'divider' },
                { id: 'ctrl-fx4-params', className: 'param-grid-2-col param-accent-indigo' },
                { kind: 'note', id: 'fx4-bypass-note', className: 'fx-bypass-note', text: 'FX Slot 4 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
          ],
        },
      ],
      deepDive: {
        summary: 'Deep Dive — Full DeepMind 12 Engine (8-Bus Mod Matrix, Env Curves, 32-Step Ctrl Seq, Arp, Analog Drift)',
        badgeId: 'deep-summary-badge',
        badgeInitial: 'All deep sections neutral',
        tabs: [
          {
            id: 'tab-dd-mod',
            buttonId: 'tab-btn-mod',
            label: 'Mod Matrix (8 Busses)',
            blocks: [
              {
                kind: 'table',
                headerClass: 'mod-matrix-header',
                columns: ['Bus', 'Source', 'Depth (−128 .. +127)', 'Destination', ''],
                rowsId: 'mod-matrix-rows',
                rowsClass: 'mod-matrix-rows',
              },
            ],
          },
          {
            id: 'tab-dd-env',
            label: 'Envelopes & Curves',
            gridClass: 'deep-grid-3',
            subpanels: [
              { title: 'Mod Envelope (Env 3)', envSvgId: 'svg-env-mod', items: [{ id: 'ctrl-dd-env-mod' }] },
              { className: 'subpanel-amp', title: 'VCA Env (Env 1) Curves & Trigger', items: [{ id: 'ctrl-dd-env-vca' }] },
              { className: 'subpanel-filter', title: 'VCF Env (Env 2) Curves & Trigger', items: [{ id: 'ctrl-dd-env-vcf' }] },
            ],
          },
          {
            id: 'tab-dd-seq',
            buttonId: 'tab-btn-seq',
            label: 'Control Sequencer (32-Step)',
            blocks: [
              { kind: 'subpanel', title: 'Control Sequencer Global Controls', items: [{ id: 'ctrl-dd-seq', layout: 'grid2' }] },
              { kind: 'heading', text: '32-Step Modulation Sequence (Skip = 0, Bipolar −127 .. +127)' },
              {
                kind: 'table',
                headerClass: 'step-grid-4-header',
                columns: ['Step', 'Skip', 'Value (−127 .. +127)', 'Out'],
                rowsId: 'seq-step-rows',
                rowsClass: 'step-grid-rows',
              },
            ],
          },
          {
            id: 'tab-dd-arp',
            buttonId: 'tab-btn-arp',
            label: 'Arpeggiator',
            blocks: [
              { kind: 'subpanel', title: 'Arpeggiator Controls', items: [{ id: 'ctrl-dd-arp', layout: 'grid2' }] },
            ],
          },
          {
            id: 'tab-dd-extras',
            label: 'OSC, Filter, LFO & Analog Drift',
            gridClass: 'deep-grid-3',
            subpanels: [
              { className: 'subpanel-osc', title: 'OSC, Portamento & Pitch Bend Extras', items: [{ id: 'ctrl-dd-osc-extra' }] },
              { className: 'subpanel-filter', title: 'VCF & LFO Advanced (Phase / Slew)', items: [{ id: 'ctrl-dd-vcf-extra' }] },
              { className: 'subpanel-amp', title: 'Voice, Analog Drift & Program Meta', items: [{ id: 'ctrl-dd-drift-extra' }] },
            ],
          },
        ],
      },
    },
  },

  bankStore: {
    module: bankStoreMod,
    getSlotKeys: () => SLOT_KEYS,
    getSlot: (bank, i) => bank.slots[i],
    setSlot: (bank, i, slot) => { bank.slots[i] = slot; },
    makeBlankSlot: (i) => createEmptySlot(i, null),
    getSlotPatch: (slot) => slot.patch,
    setSlotPatch: (slot, patch) => { slot.patch = patch; },
    getSyxExportInfo: (bank, bytes) => {
      const g = getGroupInfo(bank.groupId);
      const filename = `${sanitizeFilename(bank.name.replace(/\.json$/i, ''))}-${g.shortLabel}.syx`;
      return {
        filename,
        statusMessage: `Exported DeepMind 12 SysEx group (${bytes.length} bytes) -> ${filename}`,
      };
    },
  },

  addressing: {
    ranges: RAM_GROUPS,
    getRangeInfo: (bank) => getGroupInfo(bank?.groupId ?? 0),
    getSlotMeta: (bank, i) => {
      const addr = slotToHardwareAddress(bank.groupId, i);
      return { numText: addr.code, archiveNumText: addr.code, code: addr.code, addr };
    },
    isWritableOrigin,
    formatOriginCode: (o) => formatSlotCode(o.bank, o.patchNum),
    formatOriginLed: (o) =>
      isWritableOrigin(o)
        ? { digits: formatSlotCode(o.bank, o.patchNum), badge: 'USR', badgeClass: 'ram' }
        : { digits: 'EDT', badge: o?.kind === 'editbuf' ? 'BUF' : 'SCR', badgeClass: 'rom' },
    originToAddress: (o) => ({ bank: o.bank, patchNum: o.patchNum }),
    originToGroupSlotKey: (bank, o) => {
      const idx = findGroupSlotIndex(bank, o.bank, o.patchNum);
      return idx >= 0 ? idx : null;
    },
    addressToGroupSlotKey: (bank, addr) => {
      const idx = findGroupSlotIndex(bank, addr.bank, addr.patchNum);
      return idx >= 0 ? idx : null;
    },
    addressToOrigin: (addr, name) => {
      const code = formatSlotCode(addr.bank, addr.patchNum);
      return {
        kind: 'ram',
        bank: addr.bank,
        patchNum: addr.patchNum,
        label: name ? `${code} · ${name}` : code,
      };
    },
    makeNonRamOrigin: (kind, label) => ({ kind, bank: null, patchNum: null, label }),
    getDefaultInitialOrigin: (bank) => {
      const addr0 = slotToHardwareAddress(bank.groupId, 0);
      const s0 = bank.slots[0];
      const name0 = s0.name || s0.patch.name;
      return {
        patch: s0.patch,
        origin: {
          kind: 'ram',
          bank: addr0.bank,
          patchNum: addr0.patchNum,
          label: name0 ? `${addr0.code} · ${name0}` : addr0.code,
        },
      };
    },
  },

  patch: {
    createDefault: () => createInitPatch('saw'),
    clone: clonePatch,
    isModified: (patch, cleanPatch) => {
      if ((patch.name || '') !== (cleanPatch.name || '')) return true;
      for (let i = 0; i < RAW_PROGRAM_BYTES; i++) {
        if (patch.bytes[i] !== cleanPatch.bytes[i]) return true;
      }
      return false;
    },
    getName: (patch) => patch.name || '',
    setName: (patch, name) => {
      patch.name = name;
      writeNameToBytes(patch.bytes, name || 'Init');
    },
    encodeSingleSyx: (patch, origin) => {
      const bank = isWritableOrigin(origin) ? origin.bank : 0;
      const num = isWritableOrigin(origin) ? origin.patchNum : 0;
      const bytes = encodePatchSysEx(patch, bank, num, { deviceId: getActiveDeviceId(), toEditBuffer: false });
      const slug = sanitizeFilename(patch.name || 'deepmind12-patch');
      return { bytes, filename: `deepmind12-${formatSlotCode(bank, num)}-${slug}.syx` };
    },
    encodePreviewSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, 0, 0, { deviceId: getActiveDeviceId(), toEditBuffer: true });
      return {
        bytes,
        byteCountText: `${bytes.length} bytes`,
      };
    },
    onSingleSyxImported: (decoded, fileName) => {
      const p = clonePatch(decoded.patch);
      return {
        patch: p,
        origin: {
          kind: 'file',
          bank: null,
          patchNum: null,
          label: `${fileName.slice(0, 22)}${p.name ? ' · ' + p.name : ''}`,
        },
        statusMsg: `Imported "${p.name || fileName}" into Scratch`,
      };
    },
  },

  params: {
    list: PARAMETERS,
    getId: (p) => p.key,
    getDomId: (_p, key) => `param-${key}`,
    getContainer: (p) => document.getElementById(p.container),
    getBadgeText: (p) => `#${p.byte}`,
    getTooltip: (p, { isSlider }) =>
      `NRPN #${p.byte}: ${p.name}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' · Double-click to reset' : ''}`,
    formatValue: formatParamValue,
    getDefaultValue: (p, defPatch) => getParamValue(defPatch, p),
    getValue: (patch, key) => getParamValue(patch, PARAM_BY_KEY.get(key)),
    setValue: (patch, key, rawVal) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return null;
      const prevVal = getParamValue(patch, def);
      const value = setParamValue(patch, def, rawVal);
      return { value, changed: prevVal !== value };
    },
    onAfterEdit: (ctx, key) => {
      if (COMPANION_DISPLAY[key]) {
        const ck = COMPANION_DISPLAY[key];
        ctx.paramControls.syncOne(ck, getParamValue(ctx.state.patch, PARAM_BY_KEY.get(ck)));
      }
      if (key === 'fx1type' || key === 'fx2type' || key === 'fx3type' || key === 'fx4type') {
        syncFxSlots(ctx.displayedPatch());
      }
      if (key === 'seqlength') {
        syncSeqStepGrid(ctx.displayedPatch());
      }
      refreshHeroPillsAndSummary(ctx);
    },
  },

  envelopes: [
    {
      elementId: 'svg-env-vca',
      max: 255,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('vcaattack')),
        getParamValue(p, PARAM_BY_KEY.get('vcadecay')),
        getParamValue(p, PARAM_BY_KEY.get('vcasustain')),
        getParamValue(p, PARAM_BY_KEY.get('vcarelease')),
      ],
    },
    {
      elementId: 'svg-env-vcf',
      max: 255,
      color: '#38bdf8',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('vcfattack')),
        getParamValue(p, PARAM_BY_KEY.get('vcfdecay')),
        getParamValue(p, PARAM_BY_KEY.get('vcfsustain')),
        getParamValue(p, PARAM_BY_KEY.get('vcfrelease')),
        getParamValue(p, PARAM_BY_KEY.get('vcfenvpol')) === 1,
      ],
    },
    {
      elementId: 'svg-env-mod',
      max: 255,
      color: '#ff9f24',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('modattack')),
        getParamValue(p, PARAM_BY_KEY.get('moddecay')),
        getParamValue(p, PARAM_BY_KEY.get('modsustain')),
        getParamValue(p, PARAM_BY_KEY.get('modrelease')),
      ],
    },
  ],

  initTemplates: [
    { buttonId: 'btn-init-saw', label: 'Init Saw', title: 'Clean 1-Oscillator Sawtooth init (FX bypassed)', create: () => createInitPatch('saw') },
    { buttonId: 'btn-init-juno', label: 'Init Juno', title: 'Classic Juno Saw+PWM+Sub + Chorus-D init', create: () => createInitPatch('juno') },
    { buttonId: 'btn-init-pad', label: 'Init Pad', title: 'Warm dual-oscillator Pad + Stereo Chorus + Hall Reverb', create: () => createInitPatch('pad') },
  ],

  oneOscMode: {
    buttonId: 'btn-one-osc-mode',
    apply: (ctx) => {
      ctx.onParamEdit('osc1saw', 1, { isFinal: true });
      ctx.onParamEdit('osc2level', 0, { isFinal: true });
      ctx.onParamEdit('noiselevel', 0, { isFinal: true });
      ctx.setActionStatus('1-Osc Mode: soloed OSC 1 (muted OSC 2 & Noise)', 'ok');
    },
  },

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const pick = (arr) => arr[randInt(0, arr.length - 1)];
    const patch = createInitPatch('saw');
    patch.name = `RND ${String(randInt(100, 999))}`;
    const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

    set('osc1range', pick([0, 1, 1, 2]));
    set('osc1saw', Math.random() < 0.8 ? 1 : 0);
    set('osc1pulse', Math.random() < 0.7 ? 1 : 0);
    if (!getParamValue(patch, PARAM_BY_KEY.get('osc1saw')) && !getParamValue(patch, PARAM_BY_KEY.get('osc1pulse'))) {
      set('osc1saw', 1);
    }
    set('osc1pwmsrc', pick([0, 1, 2]));
    set('osc1pwmdepth', randInt(32, 180));
    set('osc2range', pick([0, 1, 1, 2]));
    set('osc2level', randInt(60, 220));
    set('osc2pitch', pick([128, 128, 126, 130, 181]));
    set('osc2tmodsrc', pick([0, 1, 2]));
    set('osc2tmoddepth', randInt(0, 160));
    set('oscsync', Math.random() < 0.2 ? 1 : 0);
    set('noiselevel', Math.random() < 0.7 ? 0 : randInt(16, 80));

    set('vcffreq', randInt(64, 210));
    set('vcfres', randInt(0, 120));
    set('vcf2pole', Math.random() < 0.35 ? 1 : 0);
    set('vcfenvdepth', randInt(48, 210));
    set('vcfkybd', randInt(40, 180));
    set('vcfattack', randInt(0, 80));
    set('vcfdecay', randInt(48, 180));
    set('vcfsustain', randInt(24, 180));
    set('vcfrelease', randInt(40, 150));

    set('vcaattack', randInt(0, 72));
    set('vcadecay', randInt(60, 180));
    set('vcasustain', randInt(120, 255));
    set('vcarelease', randInt(40, 150));
    set('vcapanspread', randInt(128, 220));
    set('lfo1shape', randInt(0, 4));
    set('lfo1rate', randInt(20, 110));
    set('lfo2shape', randInt(0, 4));
    set('lfo2rate', randInt(16, 100));

    // Optional Chorus/Reverb sweetener
    if (Math.random() < 0.65) {
      set('fx1type', pick([28, 29, 30, 31]));
      setFxParamValue(patch, 0, 0, 1);
      setFxParamValue(patch, 0, 2, 140);
      setFxParamValue(patch, 0, 5, 110);
    }
    if (Math.random() < 0.55) {
      set('fx2type', pick([1, 5, 7, 22]));
      setFxParamValue(patch, 1, 1, 130);
      setFxParamValue(patch, 1, 5, 96);
    }
    writeNameToBytes(patch.bytes, patch.name);

    return {
      patch,
      originLabel: `Random · ${patch.name}`,
      statusMsg: `Generated musical random patch "${patch.name}"`,
    };
  },

  midi: {
    editThrottleMs: 20,
    groupStoreDelayMs: 220,
    groupFetchTimeoutMs: 1200,
    groupFetchDelayMs: 140,
    groupFetchRetries: 2,
    groupFetchRetryDelayMs: 250,

    onConnectionChange: (ctx, info) => {
      if (info.outChanged) {
        clearNrpnThrottle();
        if (info.midiOut) {
          ctx.sendRawMidi(encodeAppNotify(getActiveDeviceId()), 'App Notify (00H) — enable NRPN & SysEx');
        }
      }
    },

    onLiveParamEdit: (ctx, key, val, { isFinal, fromBadge }) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return;
      const rawVal = ctx.state.patch.bytes[def.byte] & 0xff;
      scheduleNrpnEdit(
        ctx,
        `p:${def.key}`,
        def.byte,
        rawVal,
        `NRPN #${def.byte} ${def.name} = ${formatParamValue(def, val, ctx.state.patch)}`,
        isFinal || fromBadge
      );
    },

    sendLiveScratch: (ctx, patchObj, { label = '', quiet = false } = {}) => {
      if (!ctx.state.midiOut) {
        if (!quiet) ctx.ensureMidiOut();
        return false;
      }
      const sysex = encodePatchSysEx(patchObj, 0, 0, {
        deviceId: getActiveDeviceId(),
        toEditBuffer: true,
      });
      const desc = label
        ? `Edit Buffer Dump (04H) — ${label}`
        : `Edit Buffer Dump (04H) "${patchObj.name || 'Init'}"`;
      if (!ctx.sendRawMidi(sysex, desc)) return false;
      ctx.clearEditThrottle();
      clearNrpnThrottle();
      if (!quiet) ctx.setActionStatus(`Sent "${patchObj.name || 'patch'}" to DeepMind 12 Edit Buffer`, 'ok');
      return true;
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isGroupStore }) => {
      if (addr.bank < 0 || addr.bank >= NUM_BANKS || addr.patchNum < 0 || addr.patchNum >= PATCHES_PER_BANK) {
        return false;
      }
      const code = formatSlotCode(addr.bank, addr.patchNum);
      const sysex = encodePatchSysEx(hwPatch, addr.bank, addr.patchNum, {
        deviceId: getActiveDeviceId(),
        toEditBuffer: false,
      });
      const prefix = isGroupStore ? 'Group Store 02H ->' : 'Store 02H ->';
      return ctx.sendRawMidi(
        sysex,
        `${prefix} ${code} ${isEmpty ? '(empty/Init)' : `"${name || 'Init'}"`}`
      );
    },

    requestSingleFetch: (ctx, { bank, patchNum }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (DeepMind 12 MIDI OUT / USB) to Fetch', 'error');
        return;
      }
      const code = formatSlotCode(bank, patchNum);
      ctx.sendRawMidi(encodeRequestPatch(bank, patchNum, getActiveDeviceId()), `01H Request Program ${code}`);
      ctx.setActionStatus(`Waiting for ${code} from DeepMind 12…`);
      ctx.startPendingFetchTimer(code, 2500);
    },

    requestEditBufferFetch: (ctx) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (DeepMind 12 MIDI OUT / USB) to Fetch Edit Buffer', 'error');
        return;
      }
      ctx.sendRawMidi(encodeRequestEditBuffer(getActiveDeviceId()), '03H Request Edit Buffer');
      ctx.setActionStatus('Waiting for Edit Buffer from DeepMind 12…');
      ctx.startPendingFetchTimer('Edit Buffer', 2500);
    },

    selectOnSynth: (ctx, { bank, patchNum }) => {
      const msgs = encodeBankAndProgramChange(ctx.state.channel, bank, patchNum);
      ctx.sendRawMidi(msgs[0], `Bank Select MSB CC0 = 0`);
      ctx.sendRawMidi(msgs[1], `Bank Select LSB CC32 = ${BANK_LETTERS[bank]}`);
      ctx.sendRawMidi(msgs[2], `Program Change -> ${formatSlotCode(bank, patchNum)}`);
      ctx.setActionStatus(`Selected ${formatSlotCode(bank, patchNum)} on DeepMind 12 (Scratch unchanged)`, 'ok');
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.sendRawMidi(
        encodeRequestPatch(addr.bank, addr.patchNum, getActiveDeviceId()),
        `Group Fetch Req ${addr.code}`
      );
    },

    matchGroupFetchReply: (decoded, addr) =>
      Boolean(decoded && !decoded.isEditBuffer && decoded.bank === addr.bank && decoded.patchNum === addr.patchNum),

    extractFetchedSlot: (decoded, addr) => ({
      empty: false,
      patch: decoded.patch,
      name: decoded.patch.name || `Program ${addr.code}`,
    }),

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xf8) return false;

      if (data[0] === 0xf0) {
        const dump = decodePatchSysEx(data);
        if (dump) {
          detectedDeviceId = dump.deviceId;
          const code = formatSlotCode(dump.bank, dump.patchNum);
          const label = dump.isEditBuffer
            ? `Edit Buffer "${dump.patch.name}"`
            : `Program ${code} "${dump.patch.name}"`;
          ctx.logMidi('rx', `Received ${dump.isEditBuffer ? '04H' : '02H'} ${label} (v${dump.protoVer})`, data);

          if (ctx.resolveGroupFetch(dump)) return true;

          const origin = dump.isEditBuffer
            ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${dump.patch.name ? ' · ' + dump.patch.name : ''}` }
            : { kind: 'ram', bank: dump.bank, patchNum: dump.patchNum, label: `${code}${dump.patch.name ? ' · ' + dump.patch.name : ''}` };

          ctx.handleFetchedPatch({
            patch: dump.patch,
            origin,
            isLiveSlot: dump.isEditBuffer,
            checksumOk: true,
            statusMsg: `Fetched ${label} into Scratch`,
          });
          return true;
        }

        const notify = decodeAppNotifyResponse(data);
        if (notify) {
          detectedDeviceId = notify.deviceId;
          const code = formatSlotCode(notify.bank, notify.program);
          ctx.logMidi(
            'rx',
            `App Notify OK (DevID ${notify.deviceId + 1}, ${notify.iface}, Ch Rx:${notify.rxChannel}/Tx:${notify.txChannel}, Prog ${code})`,
            data
          );
          return true;
        }

        ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
        return false;
      }

      // Incoming 14-bit NRPN stream (CC 99, CC 98, CC 6, CC 38) for Follow Knobs
      if ((data[0] & 0xf0) === 0xb0 && data.length >= 3) {
        const cc = data[1] & 0x7f;
        const val = data[2] & 0x7f;
        const followActive = Boolean(
          ctx.state.followKnobs && !ctx.state.bankTransferActive && !ctx.state.comparingOriginal
        );
        if (cc === 99) {
          nrpnRxState.msb = val;
          nrpnRxState.active = true;
          return followActive && val <= 1;
        } else if (cc === 98) {
          nrpnRxState.lsb = val;
          nrpnRxState.dataMsb = 0;
          nrpnRxState.active = true;
          return followActive && ((nrpnRxState.msb << 7) | val) < RAW_PROGRAM_BYTES;
        } else if (cc === 6 && nrpnRxState.active) {
          nrpnRxState.dataMsb = val;
          return followActive && ((nrpnRxState.msb << 7) | nrpnRxState.lsb) < RAW_PROGRAM_BYTES;
        } else if (cc === 38 && nrpnRxState.active) {
          const nrpnId = (nrpnRxState.msb << 7) | nrpnRxState.lsb;
          const rawVal = (nrpnRxState.dataMsb << 7) | val;
          return applyIncomingNrpn(ctx, nrpnId, rawVal);
        }
        return false;
      }

      if ((data[0] & 0xf0) === 0xc0 && data.length >= 2) {
        const ch = (data[0] & 0x0f) + 1;
        ctx.logMidi('rx', `Program Change Ch ${ch} -> ${String((data[1] & 0x7f) + 1).padStart(3, '0')}`, data);
      }
      return false;
    },
  },

  dialogs: {
    populateStaticSelects: () => {
      dom.storeBankSelect = document.getElementById('store-bank-select');
      dom.storePatchSelect = document.getElementById('store-patch-select');
      dom.fetchBankSelect = document.getElementById('fetch-bank-select');
      dom.fetchPatchSelect = document.getElementById('fetch-patch-select');

      for (let b = 0; b < NUM_BANKS; b++) {
        const label = `Bank ${BANK_LETTERS[b]} (${formatSlotCode(b, 0)}–${formatSlotCode(b, 127)})`;
        const opt1 = document.createElement('option');
        opt1.value = String(b);
        opt1.textContent = label;
        dom.storeBankSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(b);
        opt2.textContent = label;
        dom.fetchBankSelect.appendChild(opt2);
      }
      for (let p = 0; p < PATCHES_PER_BANK; p++) {
        const label = String(p + 1).padStart(3, '0');
        const opt1 = document.createElement('option');
        opt1.value = String(p);
        opt1.textContent = label;
        dom.storePatchSelect.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = String(p);
        opt2.textContent = label;
        dom.fetchPatchSelect.appendChild(opt2);
      }
    },
    prepareStoreDialog: (ctx) => {
      dom.storeBankSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0);
      dom.storePatchSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0);
    },
    readStoreDialogTarget: () => ({
      addr: {
        bank: Number(dom.storeBankSelect.value) || 0,
        patchNum: Number(dom.storePatchSelect.value) || 0,
      },
    }),
    prepareFetchDialog: (ctx) => {
      dom.fetchBankSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.bank : 0);
      dom.fetchPatchSelect.value = String(isWritableOrigin(ctx.state.origin) ? ctx.state.origin.patchNum : 0);
    },
    readFetchDialogTarget: () => {
      const bank = Number(dom.fetchBankSelect.value) || 0;
      const patchNum = Number(dom.fetchPatchSelect.value) || 0;
      return { bank, patchNum, label: formatSlotCode(bank, patchNum) };
    },
  },

  ui: {
    buildCustomControls: (ctx) => {
      bindCustomDom();
      buildFxSlotControls(ctx);
      buildModMatrix(ctx);
      buildSeqStepGrid(ctx);
    },
    syncCustomControls: (ctx, active) => {
      syncFxSlots(active);
      syncModMatrix(active);
      syncSeqStepGrid(active);
      refreshHeroPillsAndSummary(ctx, active);
    },
  },
});

engine.boot();
