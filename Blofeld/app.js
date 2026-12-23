import {
  BANK_LETTERS,
  NUM_BANKS,
  PATCHES_PER_BANK,
  DRIVE_CURVES,
  ENVELOPE_TYPES,
  GLIDE_MODES,
  MOD_SOURCES,
  MODIFIER_B_SOURCES,
  MOD_DESTINATIONS,
  MODIFIER_OPERATORS,
  ARP_STEP_TYPES,
  MOD_MATRIX_SLOTS,
  MODIFIER_COUNT,
  ARP_STEP_COUNT,
  PARAMETERS,
  FX_SUB_PARAMS,
  PARAM_BY_KEY,
  PARAMS_BY_BYTE,
  formatSlotCode,
  formatWavetable,
  formatLfoSpeed,
  formatSigned64,
  formatArpAccent,
  formatArpStepLength,
  formatArpStepTiming,
  createInitPatch,
  clonePatch,
  normalizeHardwareName,
  writeNameToBytes,
  getParamValue,
  setParamValue,
  getModSlot,
  setModSlotField,
  getModifier,
  setModifierField,
  getArpStep,
  setArpStepField,
  encodeByteSysEx,
  encodeParamSysEx,
  decodeParamSysEx,
  encodePatchSysEx,
  decodePatchSysEx,
  encodeRequestPatch,
  encodeRequestEditBuffer,
  encodeBankAndProgramChange,
  toHex,
} from './blofeld-midi.js';
import * as bankStoreMod from './bank-store.js';
import { createEditorEngine } from '../common/editor-engine.js';

const { GROUP_SIZE, RAM_GROUPS, getGroupInfo, slotToHardwareAddress, createEmptySlot, sanitizeFilename } =
  bankStoreMod;

const SLOT_KEYS = Array.from({ length: GROUP_SIZE }, (_, i) => i);

const COMPANION_DISPLAY = {
  lfo1clocked: 'lfo1speed',
  lfo2clocked: 'lfo2speed',
  lfo3clocked: 'lfo3speed',
  osc1samplebank: 'osc1shape',
  osc2samplebank: 'osc2shape',
  filter1drivecurve: 'filter1drive',
  filter2drivecurve: 'filter2drive',
};

const dom = {};
const modMatrixUi = [];
const modifierUi = [];
const arpStepUi = [];

function bindCustomDom() {
  dom.fx1BypassNote = document.getElementById('fx1-bypass-note');
  dom.fx2BypassNote = document.getElementById('fx2-bypass-note');
  dom.pillsOsc1 = document.getElementById('pills-osc1');
  dom.pillsOsc2 = document.getElementById('pills-osc2');
  dom.pillsEnv2 = document.getElementById('pills-env2');
  dom.pillsLfo1 = document.getElementById('pills-lfo1');
  dom.pillsFilter1 = document.getElementById('pills-filter1');
  dom.pillsEnv1 = document.getElementById('pills-env1');
  dom.deepSummaryBadge = document.getElementById('deep-summary-badge');
  dom.tabBtnMod = document.getElementById('tab-btn-mod');
  dom.tabBtnArp = document.getElementById('tab-btn-arp');
  dom.modMatrixRows = document.getElementById('mod-matrix-rows');
  dom.modifierGrid = document.getElementById('modifier-grid');
  dom.arpStepRows = document.getElementById('arp-step-rows');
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
  if (p.key === 'lfo1speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo1clocked')));
  if (p.key === 'lfo2speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo2clocked')));
  if (p.key === 'lfo3speed') return formatLfoSpeed(val, getParamValue(active, PARAM_BY_KEY.get('lfo3clocked')));
  if (p.key === 'osc1shape') return formatWavetable(val, getParamValue(active, PARAM_BY_KEY.get('osc1samplebank')));
  if (p.key === 'osc2shape') return formatWavetable(val, getParamValue(active, PARAM_BY_KEY.get('osc2samplebank')));
  if (p.key === 'filter1drive') {
    const curve = DRIVE_CURVES[getParamValue(active, PARAM_BY_KEY.get('filter1drivecurve'))] || '';
    return val > 0 && curve ? `${val} · ${curve}` : String(val);
  }
  if (p.key === 'filter2drive') {
    const curve = DRIVE_CURVES[getParamValue(active, PARAM_BY_KEY.get('filter2drivecurve'))] || '';
    return val > 0 && curve ? `${val} · ${curve}` : String(val);
  }
  if (p.formatValue) return p.formatValue(val);
  if (p.options) return p.options[val] ?? String(val);
  return String(val);
}

// ==================== HERO STATUS PILLS & DYNAMIC FX VISIBILITY ====================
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
    if (s.source !== 0 && s.amount !== 64) active++;
  }
  return active;
}

function refreshHeroPillsAndSummary(ctx, active = ctx.displayedPatch()) {
  const gv = (key) => getParamValue(active, PARAM_BY_KEY.get(key));

  const pOsc1 = [];
  if (gv('oscglide') && gv('oscglidemode') !== 0) {
    pOsc1.push({ label: GLIDE_MODES[gv('oscglidemode')], tab: 'tab-dd-osc', title: 'Glide Mode in Deep Dive → Oscillators & Mixer' });
  }
  if (gv('osc3level') > 0) pOsc1.push({ label: 'OSC 3', tab: 'tab-dd-osc', tone: 'cyan', title: 'Oscillator 3 active in Deep Dive' });
  if (gv('ringmodlevel') > 0) pOsc1.push({ label: 'RINGMOD', tab: 'tab-dd-osc', tone: 'cyan', title: 'Ring Mod active in Deep Dive' });
  if (gv('osc1samplebank') > 0) pOsc1.push({ label: 'SAMPLE', tab: 'tab-dd-osc', title: 'Osc 1 Sample Bank active in Deep Dive' });
  renderStatusPills(ctx, dom.pillsOsc1, pOsc1);

  const pOsc2 = [];
  if (gv('osc2synctoosc3')) pOsc2.push({ label: 'SYNC→O3', tab: 'tab-dd-osc', title: 'Osc 2 hard-synced to Osc 3 in Deep Dive' });
  if (gv('osc2samplebank') > 0) pOsc2.push({ label: 'SAMPLE', tab: 'tab-dd-osc', title: 'Osc 2 Sample Bank active in Deep Dive' });
  renderStatusPills(ctx, dom.pillsOsc2, pOsc2);

  const pEnv2 = [];
  if (gv('oscallocation') === 1) pEnv2.push({ label: 'MONO', tab: 'tab-dd-osc', tone: 'cyan', title: 'Voice Allocation = Mono (Deep Dive → Oscillators & Mixer)' });
  if (gv('envelope2mode') !== 0) pEnv2.push({ label: ENVELOPE_TYPES[gv('envelope2mode')], tab: 'tab-dd-env', title: 'Amp Envelope mode ≠ ADSR (Deep Dive → Envelopes)' });
  if (gv('envelope2trigger') === 1) pEnv2.push({ label: '1-TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'Amp Envelope Single Trigger (Deep Dive → Envelopes)' });
  renderStatusPills(ctx, dom.pillsEnv2, pEnv2);

  const pLfo1 = [];
  if (gv('lfo1sync') === 1) pLfo1.push({ label: 'SYNC', tab: 'tab-dd-lfo', tone: 'cyan', title: 'LFO 1 Key Sync active (Deep Dive → LFOs)' });
  if (gv('lfo1delay') > 0) pLfo1.push({ label: `DLY ${gv('lfo1delay')}`, tab: 'tab-dd-lfo', title: 'LFO 1 Delay > 0 (Deep Dive → LFOs)' });
  if (gv('lfo1fade') !== 64) pLfo1.push({ label: 'FADE', tab: 'tab-dd-lfo', title: 'LFO 1 Fade active (Deep Dive → LFOs)' });
  renderStatusPills(ctx, dom.pillsLfo1, pLfo1);

  const pF1 = [];
  if (gv('filter2type') > 0) pF1.push({ label: 'F2 ON', tab: 'tab-dd-filter', tone: 'cyan', title: 'Filter 2 active (Deep Dive → Filters & Amp)' });
  if (gv('filterrouting') === 1) pF1.push({ label: 'SERIAL', tab: 'tab-dd-filter', title: 'Serial Filter Routing F1 → F2 (Deep Dive → Filters & Amp)' });
  const oscToF2 =
    (gv('osc1level') > 0 && gv('osc1balance') > 64) ||
    (gv('osc2level') > 0 && gv('osc2balance') > 64) ||
    (gv('noiselevel') > 0 && gv('noisebalance') > 64);
  if (oscToF2) pF1.push({ label: 'OSC→F2', tab: 'tab-dd-osc', title: 'One or more active sources routed toward Filter 2 (Deep Dive → Oscillators & Mixer)' });
  renderStatusPills(ctx, dom.pillsFilter1, pF1);

  const pEnv1 = [];
  if (gv('envelope1mode') !== 0) pEnv1.push({ label: ENVELOPE_TYPES[gv('envelope1mode')], tab: 'tab-dd-env', title: 'Filter Envelope mode ≠ ADSR (Deep Dive → Envelopes)' });
  if (gv('envelope1trigger') === 1) pEnv1.push({ label: '1-TRIG', tab: 'tab-dd-env', tone: 'cyan', title: 'Filter Envelope Single Trigger (Deep Dive → Envelopes)' });
  renderStatusPills(ctx, dom.pillsEnv1, pEnv1);

  const activeModCount = countActiveModMatrix(active);
  if (dom.tabBtnMod) {
    dom.tabBtnMod.textContent = activeModCount > 0 ? `Mod Matrix (${activeModCount}) & Modifiers` : 'Mod Matrix & Modifiers';
  }
  const arpOn = gv('arpeggiatormode') > 0;
  if (dom.tabBtnArp) {
    dom.tabBtnArp.textContent = arpOn ? 'Arpeggiator (On)' : 'Arpeggiator';
  }
  if (dom.deepSummaryBadge) {
    const bits = [];
    if (gv('osc3level') > 0) bits.push('Osc 3');
    if (gv('filter2type') > 0) bits.push(gv('filterrouting') === 1 ? 'Filter 2 Serial' : 'Filter 2');
    if (activeModCount > 0) bits.push(`Mod Matrix (${activeModCount})`);
    if (arpOn) bits.push('Arp On');
    dom.deepSummaryBadge.textContent = bits.length > 0 ? bits.join(' · ') : 'All deep sections neutral';
  }
}

function refreshFxVisibility(ctx, { syncVisible = false, active = ctx.displayedPatch() } = {}) {
  const fx1Type = getParamValue(active, PARAM_BY_KEY.get('effect1type'));
  const fx2Type = getParamValue(active, PARAM_BY_KEY.get('effect2type'));

  for (const p of FX_SUB_PARAMS) {
    const activeType = p.fxSlot === 1 ? fx1Type : fx2Type;
    const visible = p.fxTypes.includes(activeType);
    ctx.paramControls.setVisible(p.key, visible);
    if (syncVisible && visible) {
      ctx.paramControls.syncOne(p.key, getParamValue(active, p));
    }
  }

  dom.fx1BypassNote?.classList.toggle('hidden', fx1Type !== 0);
  dom.fx2BypassNote?.classList.toggle('hidden', fx2Type !== 0);

  const unisonoVal = getParamValue(active, PARAM_BY_KEY.get('unisono'));
  ctx.paramControls.setVisible('unisonodetune', unisonoVal > 0);
}

// ==================== DEEP DIVE TABLES (MOD MATRIX, MODIFIERS, ARP STEPS) ====================
function sendDeepByteEdit(ctx, throttleKey, byteIndex, description, valueSig, isFinal) {
  ctx.markScratchChanged();
  refreshHeroPillsAndSummary(ctx);
  if (ctx.state.midiOut) {
    ctx.scheduleLiveEdit(
      throttleKey,
      () => encodeByteSysEx(ctx.state.patch, byteIndex),
      description,
      valueSig,
      isFinal
    );
  }
}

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
    srcSel.setAttribute('aria-label', `Mod Slot ${i + 1} Source`);
    fillSelectOptions(srcSel, MOD_SOURCES);

    const amtWrap = document.createElement('div');
    amtWrap.className = 'mod-amt-cell';
    const amtInput = document.createElement('input');
    amtInput.type = 'range';
    amtInput.className = 'max-slider bipolar';
    amtInput.min = '0';
    amtInput.max = '127';
    amtInput.step = '1';
    amtInput.setAttribute('aria-label', `Mod Slot ${i + 1} Amount`);
    const amtVal = document.createElement('span');
    amtVal.className = 'param-value';
    amtWrap.append(amtInput, amtVal);

    const dstSel = document.createElement('select');
    dstSel.setAttribute('aria-label', `Mod Slot ${i + 1} Destination`);
    fillSelectOptions(dstSel, MOD_DESTINATIONS);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-mini';
    clearBtn.textContent = '×';
    clearBtn.title = `Clear Mod Slot ${i + 1}`;

    const updateRowStyle = () => {
      const s = getModSlot(ctx.displayedPatch(), i);
      row.classList.toggle('active', s.source !== 0 && s.amount !== 64);
    };

    srcSel.addEventListener('change', () => {
      srcSel.blur();
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'source', srcSel.value);
      updateRowStyle();
      sendDeepByteEdit(ctx, `mm:${i}:src`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Src = ${MOD_SOURCES[res.value]}`, res.value, true);
    });

    dstSel.addEventListener('change', () => {
      dstSel.blur();
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'destination', dstSel.value);
      updateRowStyle();
      sendDeepByteEdit(ctx, `mm:${i}:dst`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Dst = ${MOD_DESTINATIONS[res.value]}`, res.value, true);
    });

    const onAmt = (isFinal) => {
      if (ctx.state.comparingOriginal) { syncModMatrix(ctx.displayedPatch()); return; }
      const res = setModSlotField(ctx.state.patch, i, 'amount', amtInput.value);
      amtInput.style.setProperty('--pct', `${(res.value / 127) * 100}%`);
      amtVal.textContent = formatSigned64(res.value);
      updateRowStyle();
      sendDeepByteEdit(ctx, `mm:${i}:amt`, res.byteIndex, `SNDP #${res.byteIndex} Mod ${i + 1} Amt = ${formatSigned64(res.value)}`, res.value, isFinal);
    };
    amtInput.addEventListener('input', () => onAmt(false));
    amtInput.addEventListener('change', () => onAmt(true));
    amtInput.addEventListener('dblclick', () => {
      if (ctx.state.comparingOriginal) return;
      amtInput.value = '64';
      onAmt(true);
    });

    clearBtn.addEventListener('click', () => {
      if (ctx.state.comparingOriginal) return;
      const r1 = setModSlotField(ctx.state.patch, i, 'source', 0);
      const r2 = setModSlotField(ctx.state.patch, i, 'destination', 0);
      const r3 = setModSlotField(ctx.state.patch, i, 'amount', 64);
      syncModMatrix(ctx.displayedPatch());
      ctx.markScratchChanged();
      refreshHeroPillsAndSummary(ctx);
      if (ctx.state.midiOut) {
        ctx.sendRawMidi(encodeByteSysEx(ctx.state.patch, r1.byteIndex), `SNDP #${r1.byteIndex} Clear Mod ${i + 1} Src`);
        ctx.sendRawMidi(encodeByteSysEx(ctx.state.patch, r2.byteIndex), `SNDP #${r2.byteIndex} Clear Mod ${i + 1} Dst`);
        ctx.sendRawMidi(encodeByteSysEx(ctx.state.patch, r3.byteIndex), `SNDP #${r3.byteIndex} Clear Mod ${i + 1} Amt`);
      }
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
    ui.amtInput.value = String(s.amount);
    ui.amtInput.style.setProperty('--pct', `${(s.amount / 127) * 100}%`);
    ui.amtVal.textContent = formatSigned64(s.amount);
    ui.row.classList.toggle('active', s.source !== 0 && s.amount !== 64);
  }
}

function buildModifiers(ctx) {
  if (!dom.modifierGrid) return;
  dom.modifierGrid.innerHTML = '';
  modifierUi.length = 0;

  for (let i = 0; i < MODIFIER_COUNT; i++) {
    const card = document.createElement('div');
    card.className = 'modifier-card';

    const hdr = document.createElement('div');
    hdr.className = 'param-label-row';
    const title = document.createElement('span');
    title.className = 'subpanel-title';
    title.textContent = `Modifier ${i + 1}`;
    const constVal = document.createElement('span');
    constVal.className = 'param-value';
    hdr.append(title, constVal);

    const sels = document.createElement('div');
    sels.className = 'modifier-selects';
    const srcASel = document.createElement('select');
    srcASel.setAttribute('aria-label', `Modifier ${i + 1} Source A`);
    fillSelectOptions(srcASel, MOD_SOURCES);

    const opSel = document.createElement('select');
    opSel.setAttribute('aria-label', `Modifier ${i + 1} Operator`);
    fillSelectOptions(opSel, MODIFIER_OPERATORS);

    const srcBSel = document.createElement('select');
    srcBSel.setAttribute('aria-label', `Modifier ${i + 1} Source B`);
    fillSelectOptions(srcBSel, MODIFIER_B_SOURCES);
    sels.append(srcASel, opSel, srcBSel);

    const constInput = document.createElement('input');
    constInput.type = 'range';
    constInput.className = 'max-slider bipolar';
    constInput.min = '0';
    constInput.max = '127';
    constInput.step = '1';
    constInput.title = `Modifier ${i + 1} Constant (−64 .. +63) · Double-click to reset`;

    const refreshCard = () => {
      const m = getModifier(ctx.displayedPatch(), i);
      card.classList.toggle('active', m.sourceA !== 0 || m.sourceB !== 0);
    };

    srcASel.addEventListener('change', () => {
      srcASel.blur();
      if (ctx.state.comparingOriginal) { syncModifiers(ctx.displayedPatch()); return; }
      const res = setModifierField(ctx.state.patch, i, 'sourceA', srcASel.value);
      refreshCard();
      sendDeepByteEdit(ctx, `modf:${i}:a`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Src A = ${MOD_SOURCES[res.value]}`, res.value, true);
    });
    opSel.addEventListener('change', () => {
      opSel.blur();
      if (ctx.state.comparingOriginal) { syncModifiers(ctx.displayedPatch()); return; }
      const res = setModifierField(ctx.state.patch, i, 'operation', opSel.value);
      sendDeepByteEdit(ctx, `modf:${i}:op`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Op = ${MODIFIER_OPERATORS[res.value]}`, res.value, true);
    });
    srcBSel.addEventListener('change', () => {
      srcBSel.blur();
      if (ctx.state.comparingOriginal) { syncModifiers(ctx.displayedPatch()); return; }
      const res = setModifierField(ctx.state.patch, i, 'sourceB', srcBSel.value);
      refreshCard();
      sendDeepByteEdit(ctx, `modf:${i}:b`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Src B = ${MODIFIER_B_SOURCES[res.value]}`, res.value, true);
    });

    const onConst = (isFinal) => {
      if (ctx.state.comparingOriginal) { syncModifiers(ctx.displayedPatch()); return; }
      const res = setModifierField(ctx.state.patch, i, 'constant', constInput.value);
      constInput.style.setProperty('--pct', `${(res.value / 127) * 100}%`);
      constVal.textContent = `Const ${formatSigned64(res.value)}`;
      sendDeepByteEdit(ctx, `modf:${i}:c`, res.byteIndex, `SNDP #${res.byteIndex} M${i + 1} Const = ${formatSigned64(res.value)}`, res.value, isFinal);
    };
    constInput.addEventListener('input', () => onConst(false));
    constInput.addEventListener('change', () => onConst(true));
    constInput.addEventListener('dblclick', () => {
      if (ctx.state.comparingOriginal) return;
      constInput.value = '64';
      onConst(true);
    });

    card.append(hdr, sels, constInput);
    dom.modifierGrid.appendChild(card);
    modifierUi.push({ card, srcASel, opSel, srcBSel, constInput, constVal });
  }
}

function syncModifiers(active) {
  for (let i = 0; i < modifierUi.length; i++) {
    const ui = modifierUi[i];
    const m = getModifier(active, i);
    ui.srcASel.value = String(m.sourceA);
    ui.opSel.value = String(m.operation);
    ui.srcBSel.value = String(m.sourceB);
    ui.constInput.value = String(m.constant);
    ui.constInput.style.setProperty('--pct', `${(m.constant / 127) * 100}%`);
    ui.constVal.textContent = `Const ${formatSigned64(m.constant)}`;
    ui.card.classList.toggle('active', m.sourceA !== 0 || m.sourceB !== 0);
  }
}

function buildArpStepGrid(ctx) {
  if (!dom.arpStepRows) return;
  dom.arpStepRows.innerHTML = '';
  arpStepUi.length = 0;

  const accentLabels = Array.from({ length: 8 }, (_, v) => formatArpAccent(v));
  const lengthLabels = Array.from({ length: 8 }, (_, v) => formatArpStepLength(v));
  const timingLabels = Array.from({ length: 8 }, (_, v) => formatArpStepTiming(v));

  for (let i = 0; i < ARP_STEP_COUNT; i++) {
    const row = document.createElement('div');
    row.className = 'step-row';

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(i + 1).padStart(2, '0');

    const stepSel = document.createElement('select');
    stepSel.setAttribute('aria-label', `Arp Step ${i + 1} Type`);
    fillSelectOptions(stepSel, ARP_STEP_TYPES);

    const glideBtn = document.createElement('button');
    glideBtn.type = 'button';
    glideBtn.className = 'step-glide-btn';
    glideBtn.textContent = 'Glide';

    const accentSel = document.createElement('select');
    accentSel.setAttribute('aria-label', `Arp Step ${i + 1} Accent`);
    fillSelectOptions(accentSel, accentLabels);

    const lenSel = document.createElement('select');
    lenSel.setAttribute('aria-label', `Arp Step ${i + 1} Length`);
    fillSelectOptions(lenSel, lengthLabels);

    const timeSel = document.createElement('select');
    timeSel.setAttribute('aria-label', `Arp Step ${i + 1} Timing`);
    fillSelectOptions(timeSel, timingLabels);

    stepSel.addEventListener('change', () => {
      stepSel.blur();
      if (ctx.state.comparingOriginal) { syncArpStepGrid(ctx.displayedPatch()); return; }
      const res = setArpStepField(ctx.state.patch, i, 'step', stepSel.value);
      sendDeepByteEdit(ctx, `arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} = ${ARP_STEP_TYPES[res.value]}`, ctx.state.patch.bytes[res.byteIndex], true);
    });
    glideBtn.addEventListener('click', () => {
      if (ctx.state.comparingOriginal) return;
      const next = getArpStep(ctx.state.patch, i).glide ? 0 : 1;
      const res = setArpStepField(ctx.state.patch, i, 'glide', next);
      glideBtn.classList.toggle('active', Boolean(next));
      sendDeepByteEdit(ctx, `arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Glide = ${next ? 'On' : 'Off'}`, ctx.state.patch.bytes[res.byteIndex], true);
    });
    accentSel.addEventListener('change', () => {
      accentSel.blur();
      if (ctx.state.comparingOriginal) { syncArpStepGrid(ctx.displayedPatch()); return; }
      const res = setArpStepField(ctx.state.patch, i, 'accent', accentSel.value);
      sendDeepByteEdit(ctx, `arp:${i}:1`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Accent = ${formatArpAccent(res.value)}`, ctx.state.patch.bytes[res.byteIndex], true);
    });
    lenSel.addEventListener('change', () => {
      lenSel.blur();
      if (ctx.state.comparingOriginal) { syncArpStepGrid(ctx.displayedPatch()); return; }
      const res = setArpStepField(ctx.state.patch, i, 'length', lenSel.value);
      sendDeepByteEdit(ctx, `arp:${i}:2`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Len = ${formatArpStepLength(res.value)}`, ctx.state.patch.bytes[res.byteIndex], true);
    });
    timeSel.addEventListener('change', () => {
      timeSel.blur();
      if (ctx.state.comparingOriginal) { syncArpStepGrid(ctx.displayedPatch()); return; }
      const res = setArpStepField(ctx.state.patch, i, 'timing', timeSel.value);
      sendDeepByteEdit(ctx, `arp:${i}:2`, res.byteIndex, `SNDP #${res.byteIndex} Arp Step ${i + 1} Time = ${formatArpStepTiming(res.value)}`, ctx.state.patch.bytes[res.byteIndex], true);
    });

    row.append(num, stepSel, glideBtn, accentSel, lenSel, timeSel);
    dom.arpStepRows.appendChild(row);
    arpStepUi.push({ row, stepSel, glideBtn, accentSel, lenSel, timeSel });
  }
}

function syncArpStepGrid(active) {
  const patLen = getParamValue(active, PARAM_BY_KEY.get('arpeggiatorpatternlength')) + 1;
  for (let i = 0; i < arpStepUi.length; i++) {
    const ui = arpStepUi[i];
    const s = getArpStep(active, i);
    ui.stepSel.value = String(s.step);
    ui.glideBtn.classList.toggle('active', Boolean(s.glide));
    ui.accentSel.value = String(s.accent);
    ui.lenSel.value = String(s.length);
    ui.timeSel.value = String(s.timing);
    ui.row.classList.toggle('dimmed', i >= patLen);
  }
}

// ==================== FOLLOW KNOBS (INCOMING 10-BYTE SNDP) ====================
function handleIncomingSNDP(ctx, msg) {
  if (!ctx.state.followKnobs || ctx.state.bankTransferActive || ctx.state.comparingOriginal) return false;

  const { index, rawVal } = msg;
  const patch = ctx.state.patch;
  if (index < 0 || index >= patch.bytes.length) return false;
  patch.bytes[index] = rawVal;
  if (index >= 363 && index < 379) {
    const ch = rawVal >= 0x20 && rawVal <= 0x7e ? String.fromCharCode(rawVal) : ' ';
    const chars = normalizeHardwareName(patch.name).split('');
    chars[index - 363] = ch;
    patch.name = chars.join('').trim();
    ctx.markScratchChanged();
    ctx.flashFollowKnobsLed();
    return true;
  }

  const matchingParams = PARAMS_BY_BYTE.get(index);
  if (matchingParams && matchingParams.length > 0) {
    for (const p of matchingParams) {
      ctx.paramControls.deleteStash(p.key);
      ctx.paramControls.syncOne(p.key, getParamValue(patch, p));
      if (COMPANION_DISPLAY[p.key]) {
        const compKey = COMPANION_DISPLAY[p.key];
        ctx.paramControls.syncOne(compKey, getParamValue(patch, PARAM_BY_KEY.get(compKey)));
      }
    }
    if (index === 128 || index === 144 || index === 58) {
      refreshFxVisibility(ctx, { syncVisible: true, active: patch });
    }
    if (index === 323) {
      syncArpStepGrid(patch);
    }
    refreshHeroPillsAndSummary(ctx, patch);
    ctx.refreshEnvelopes();
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();

    const fx1Type = getParamValue(patch, PARAM_BY_KEY.get('effect1type'));
    const fx2Type = getParamValue(patch, PARAM_BY_KEY.get('effect2type'));
    const logged =
      matchingParams.find((p) => !p.fxSlot || p.fxTypes.includes(p.fxSlot === 1 ? fx1Type : fx2Type)) ||
      matchingParams[matchingParams.length - 1];
    ctx.logMidi(
      'rx',
      `Knob ${logged.shortName} (#${index}) = ${formatParamValue(logged, getParamValue(patch, logged), patch)}`
    );
  } else if (index >= 245 && index <= 260) {
    syncModifiers(patch);
    refreshHeroPillsAndSummary(ctx, patch);
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob Modifier (#${index}) = ${rawVal}`);
  } else if (index >= 261 && index <= 308) {
    syncModMatrix(patch);
    refreshHeroPillsAndSummary(ctx, patch);
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob Mod Matrix (#${index}) = ${rawVal}`);
  } else if (index >= 327 && index <= 358) {
    syncArpStepGrid(patch);
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
    ctx.flashFollowKnobsLed();
    ctx.logMidi('rx', `Knob Arp Pattern (#${index}) = ${rawVal}`);
  } else {
    ctx.refreshSysExPreview();
    ctx.syncDirtyAndPersist();
  }
  return true;
}

// ==================== ENGINE DRIVER ====================
const engine = createEditorEngine({
  meta: {
    windowName: 'webmidi-editor-blofeld',
    synthName: 'Blofeld',
    hostSynthName: 'Waldorf Blofeld',
    filePrefix: 'blofeld',
    defaultGroupLabel: 'Blofeld Group',
    prefsStorageKey: 'waldorf-blofeld-editor-prefs-v1',
    defaultChannel: 1,
    portNameMatch: /blofeld/i,
    readyLogMessage: 'Web MIDI SysEx access granted (Waldorf Blofeld SNDD/SNDP ready)',
    logCompactThreshold: 18,
    nameInputId: 'hw-name-input',
    supportsFollowKnobs: true,
    followKnobsOnMsg: 'Follow Knobs ON (listening for SNDP SysEx)',
    persistScratchDebounceMs: 250,
    syxInvalidMessage: 'No valid 392-byte Blofeld SysEx patches found',
    auditionTooltip:
      'Send directly to Blofeld Edit Buffer (7Fh 00h) without modifying flash or your working group',
    sysexCopyLabel: '392-byte SysEx hex',
  },

  chrome: {
    brandBadge: 'BLO',
    brandPrefix: 'WALDORF',
    brandAccent: 'BLOFELD',
    subtitle: 'Wavetable & VA Synthesizer · Web MIDI SysEx & Patch Group Editor',
    midiInTitle: 'Connect to Blofeld MIDI OUT (for Fetch & Follow Knobs)',
    midiOutTitle: 'Connect to Blofeld MIDI IN',
    midiChannelTitle: 'MIDI Channel for Qwerty Play & Program Changes (Blofeld defaults to Channel 1)',
    initialLedDigits: 'A001',
    patchNameTitle: 'Patch name (first 16 ASCII chars stored on Blofeld; full name kept in your group file)',
    fetchBtnTitle: "Fetch any patch (A001–H128) or Blofeld's live edit buffer into the scratch patch",
    resendBtnTitle: "Re-send the scratch patch to Blofeld's live edit buffer",
    storeToBtnTitle: 'Choose any Blofeld slot (A001–H128) to save or store the scratch patch',
    followKnobsTitle: 'Animate sliders live when turning knobs on Blofeld',
    importSyxTitle: 'Import a single or multi-patch Blofeld .syx file into the scratch patch',
    initialStatusText: 'Ready · Edit Buffer live',
    sidebarAriaLabel: '16-Slot Patch Group Manager',
    eyebrow: 'PATCH GROUP (16 SLOTS)',
    filenamePlaceholder: 'blofeld-group.json',
    rangeSelectTitle: 'Switch to any 16-slot Blofeld range (A001–H128)',
    storeBankTitle: 'Store all populated slots in this 16-slot group to Blofeld flash (Option-click to Store Group To… a different range)',
    fetchBankTitle: 'Fetch all 16 slots in the current bank range from Blofeld',
    exportBankSyxTitle: 'Export populated slots in this group as a multi-patch .syx file',
    monitor: {
      byteCountText: '392 bytes',
      headerHtml: 'Scratch Patch SysEx Dump (Edit Buffer <code>7F 00</code> &middot; Checksum <code id="sysex-checksum">--</code>)',
    },
    storeDialog: {
      title: 'Store Patch to Blofeld Bank',
      subtitle: 'Writes to Blofeld flash memory (A001–H128) and updates your sidebar if inside the active 16-slot group.',
      bankLabel: 'Bank (A–H)',
      patchLabel: 'Patch (001–128)',
      hintHtml: 'Blofeld preserves all 383 patch bytes losslessly (including Osc 3, Mod Matrix, Env 3/4, and Arp) and stores the first 16 ASCII characters of the patch name.',
    },
    storeGroupDialog: {
      subtitle: 'Write all non-empty slots in this 16-slot group to any Blofeld bank range (A001–H128).',
      hintHtml: 'Paces flash writes cleanly across the selected 16-slot range.',
    },
    fetchDialog: {
      title: 'Fetch from Blofeld',
      subtitle: 'Read any preset (A001–H128) or the live Edit Buffer from Blofeld into Scratch.',
      bankLabel: 'Bank (A–H)',
      patchLabel: 'Patch (001–128)',
      selectOnlyLabel: 'Select on Blofeld',
      selectOnlyTitle: 'Send Bank Select (CC32) + Program Change to Blofeld without changing Scratch',
      editBufTitle: 'Request current Sound Mode Edit Buffer (7Fh 00h)',
    },
    archiveBrowserSubtitle: 'Audition old patches straight into the Blofeld Edit Buffer (7Fh 00h) or pull favorites into your active 16-slot patch group.',
    setupGuide: {
      title: 'Waldorf Blofeld — Global MIDI Setup',
      intro: 'Check these settings in the Blofeld Global menu (press Shift + Global):',
      actions: [
        '<strong>Global → MIDI Channel</strong> — match <strong>Channel</strong> in the top bar (or set to <code>Omni</code>).',
        '<strong>Global → Device ID</strong> — leave at <code>0</code> (or broadcast <code>7Fh</code>) so SysEx dumps and edits are accepted.',
        '<strong>Global → Ctrl Receive = On</strong> — enables live parameter edits; set <strong>Ctrl Send = SysEx</strong> (or <code>Ctl+SysEx</code>) for <strong>Follow Knobs</strong>.',
      ],
      logHint: 'Blofeld setup: Global Ctrl Receive=On · Device ID=0 · match MIDI Channel · Ctrl Send=SysEx for Follow Knobs',
    },
    stashTitle: 'Archive Group & Start Fresh 16',
    stashSubtitle: 'Saves a dated snapshot to your local Group Archive, optionally saves a backup copy to disk, and starts a fresh 16-slot patch group.',
    layout: {
      modules: [
        {
          role: 'osc',
          title: 'OSCILLATORS & MIX (WAVETABLE / VA)',
          bodyClass: 'osc-tri-layout',
          headerButton: {
            id: 'btn-one-osc-mode',
            label: '1-Osc Mode',
            title: 'Solo Osc 1 (mute Osc 2 & Noise) for clean single-oscillator shaping',
          },
          subpanels: [
            { title: 'Oscillator 1 & Noise & Glide', pillsId: 'pills-osc1', items: [{ id: 'ctrl-osc1' }] },
            { title: 'Oscillator 2', pillsId: 'pills-osc2', items: [{ id: 'ctrl-osc2' }] },
          ],
        },
        {
          role: 'amp',
          title: 'AMPLIFIER & VOICE',
          tag: 'AMP ENV · UNISONO',
          subpanels: [
            {
              title: 'Amp Envelope (Env 2)',
              pillsId: 'pills-env2',
              envSvgId: 'svg-env2',
              items: [{ id: 'ctrl-env2' }, { kind: 'divider' }, { id: 'ctrl-amp' }],
            },
          ],
        },
        {
          role: 'lfo',
          title: 'LFO 1 & MOD LANES',
          tag: 'LFO 1 · HARDWIRED MODS',
          subpanels: [
            { title: 'LFO 1', pillsId: 'pills-lfo1', items: [{ id: 'ctrl-lfo1' }] },
            { title: 'Dedicated Mod Lanes (Source → Target)', items: [{ id: 'ctrl-mod', layout: 'grid2' }] },
          ],
        },
        {
          role: 'filter',
          title: 'FILTER 1 & FILTER ENV (ENV 1)',
          tag: 'PPG / LP / BP / COMB & DRIVE',
          bodyClass: 'filter-layout',
          subpanels: [
            { title: 'Filter 1 & Drive', pillsId: 'pills-filter1', items: [{ id: 'ctrl-filter1' }] },
            { title: 'Filter Envelope (Env 1)', pillsId: 'pills-env1', envSvgId: 'svg-env1', items: [{ id: 'ctrl-env1' }] },
          ],
        },
        {
          role: 'fx',
          title: 'EFFECTS (FX 1 & FX 2)',
          span: true,
          tag: 'CHORUS · FLANGER · PHASER · DRIVE · DELAY · REVERB',
          bodyClass: 'deep-grid-2',
          subpanels: [
            {
              title: 'Effect 1 (Insert / Modulation & Drive)',
              items: [
                { id: 'ctrl-fx1-head' },
                { kind: 'divider' },
                { id: 'ctrl-fx1-params', layout: 'grid2' },
                { kind: 'note', id: 'fx1-bypass-note', className: 'fx-bypass-note', text: 'Effect 1 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
            {
              title: 'Effect 2 (Mod, Drive, Delay & Reverb)',
              items: [
                { id: 'ctrl-fx2-head' },
                { kind: 'divider' },
                { id: 'ctrl-fx2-params', layout: 'grid2' },
                { kind: 'note', id: 'fx2-bypass-note', className: 'fx-bypass-note', text: 'Effect 2 bypassed — choose an algorithm above to edit its parameters.' },
              ],
            },
          ],
        },
      ],
      deepDive: {
        summary: 'Deep Dive — Full Blofeld Engine (Osc 3, Filter 2, LFOs 1–3, Envs 1–4, Mod Matrix, Arp)',
        badgeId: 'deep-summary-badge',
        badgeInitial: 'All parameters neutral',
        tabs: [
          {
            id: 'tab-dd-osc',
            label: 'Oscillators & Mixer',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Oscillator 1 Extras', items: [{ id: 'ctrl-dd-osc1' }] },
              { title: 'Oscillator 2 Extras', items: [{ id: 'ctrl-dd-osc2' }] },
              { title: 'Oscillator 3 (Full)', items: [{ id: 'ctrl-dd-osc3' }] },
              { title: 'Mixer Balances, Ring Mod, Glide & Voice', items: [{ id: 'ctrl-dd-mix' }] },
            ],
          },
          {
            id: 'tab-dd-filter',
            label: 'Filters & Amp',
            gridClass: 'deep-grid-3',
            subpanels: [
              { title: 'Filter 1 Extras', items: [{ id: 'ctrl-dd-filter1' }] },
              { title: 'Filter 2 (Full)', items: [{ id: 'ctrl-dd-filter2' }] },
              { title: 'Filter Routing & Amp Extras', items: [{ id: 'ctrl-dd-routing' }] },
            ],
          },
          {
            id: 'tab-dd-lfo',
            label: 'LFOs (1–3)',
            gridClass: 'deep-grid-3',
            subpanels: [
              { title: 'LFO 1 Advanced', items: [{ id: 'ctrl-dd-lfo1' }] },
              { title: 'LFO 2 (Full)', items: [{ id: 'ctrl-dd-lfo2' }] },
              { title: 'LFO 3 (Full)', items: [{ id: 'ctrl-dd-lfo3' }] },
            ],
          },
          {
            id: 'tab-dd-env',
            label: 'Envelopes (1–4)',
            gridClass: 'deep-grid-2',
            subpanels: [
              { title: 'Filter Envelope (Env 1) Advanced', items: [{ id: 'ctrl-dd-env1' }] },
              { title: 'Amp Envelope (Env 2) Advanced', items: [{ id: 'ctrl-dd-env2' }] },
              { title: 'Envelope 3 (Assignable)', envSvgId: 'svg-env3', items: [{ id: 'ctrl-dd-env3' }] },
              { title: 'Envelope 4 (Assignable)', envSvgId: 'svg-env4', items: [{ id: 'ctrl-dd-env4' }] },
            ],
          },
          {
            id: 'tab-dd-mod',
            buttonId: 'tab-btn-mod',
            label: 'Mod Matrix & Modifiers',
            blocks: [
              {
                kind: 'table',
                headerClass: 'mod-matrix-header',
                columns: ['Slot', 'Source', 'Amount (−64 .. +63)', 'Destination', ''],
                rowsId: 'mod-matrix-rows',
                rowsClass: 'mod-matrix-rows',
              },
              { kind: 'heading', text: 'Math Modifiers (M1–M4)' },
              { kind: 'container', id: 'modifier-grid', className: 'modifier-grid' },
            ],
          },
          {
            id: 'tab-dd-arp',
            buttonId: 'tab-btn-arp',
            label: 'Arpeggiator',
            blocks: [
              { kind: 'subpanel', title: 'Arpeggiator Global Controls', items: [{ id: 'ctrl-dd-arp', layout: 'grid2' }] },
              { kind: 'heading', text: '16-Step User Pattern (Active when Pattern = User)' },
              {
                kind: 'table',
                headerClass: 'step-grid-header',
                columns: ['Step', 'Type', 'Glide', 'Accent', 'Length', 'Timing'],
                rowsId: 'arp-step-rows',
                rowsClass: 'step-grid-rows',
              },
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
        statusMessage: `Exported SysEx group (${bytes.length} bytes) -> ${filename}`,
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
      for (let i = 0; i < patch.bytes.length; i++) {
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
      const bytes = encodePatchSysEx(patch, bank, num, { toEditBuffer: false });
      const slug = sanitizeFilename(patch.name || 'blofeld-patch');
      return { bytes, filename: `blofeld-${formatSlotCode(bank, num)}-${slug}.syx` };
    },
    encodePreviewSyx: (patch) => {
      const bytes = encodePatchSysEx(patch, 0, 0, { toEditBuffer: true });
      return {
        bytes,
        byteCountText: `${bytes.length} bytes`,
        checksumText: toHex([bytes[390]]),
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
      `Byte #${p.byte}: ${p.name}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' · Double-click to reset' : ''}`,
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
        const compKey = COMPANION_DISPLAY[key];
        ctx.paramControls.syncOne(compKey, getParamValue(ctx.state.patch, PARAM_BY_KEY.get(compKey)));
      }
      if (key === 'effect1type' || key === 'effect2type' || key === 'unisono') {
        refreshFxVisibility(ctx, { syncVisible: true });
      }
      if (key === 'arpeggiatorpatternlength') {
        syncArpStepGrid(ctx.displayedPatch());
      }
      refreshHeroPillsAndSummary(ctx);
    },
  },

  envelopes: [
    {
      elementId: 'svg-env1',
      max: 127,
      color: '#38bdf8',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('envelope1attack')),
        getParamValue(p, PARAM_BY_KEY.get('envelope1decay')),
        getParamValue(p, PARAM_BY_KEY.get('envelope1sustain')),
        getParamValue(p, PARAM_BY_KEY.get('envelope1release')),
      ],
    },
    {
      elementId: 'svg-env2',
      max: 127,
      color: '#4ade80',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('envelope2attack')),
        getParamValue(p, PARAM_BY_KEY.get('envelope2decay')),
        getParamValue(p, PARAM_BY_KEY.get('envelope2sustain')),
        getParamValue(p, PARAM_BY_KEY.get('envelope2release')),
      ],
    },
    {
      elementId: 'svg-env3',
      max: 127,
      color: '#ff9f24',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('envelope3attack')),
        getParamValue(p, PARAM_BY_KEY.get('envelope3decay')),
        getParamValue(p, PARAM_BY_KEY.get('envelope3sustain')),
        getParamValue(p, PARAM_BY_KEY.get('envelope3release')),
      ],
    },
    {
      elementId: 'svg-env4',
      max: 127,
      color: '#a78bfa',
      getADSR: (p) => [
        getParamValue(p, PARAM_BY_KEY.get('envelope4attack')),
        getParamValue(p, PARAM_BY_KEY.get('envelope4decay')),
        getParamValue(p, PARAM_BY_KEY.get('envelope4sustain')),
        getParamValue(p, PARAM_BY_KEY.get('envelope4release')),
      ],
    },
  ],

  initTemplates: [
    { buttonId: 'btn-init-saw', label: 'Init Saw', title: 'Clean 1-Oscillator Sawtooth init', create: () => createInitPatch('saw') },
    { buttonId: 'btn-init-wt', buttonLabel: 'Init WT', label: 'Init Wavetable', title: 'Dual-oscillator PPG Wavetable init', create: () => createInitPatch('wavetable') },
    { buttonId: 'btn-init-pad', label: 'Init Pad', title: 'Warm detuned Wavetable + Chorus + Reverb Pad', create: () => createInitPatch('pad') },
  ],

  oneOscMode: {
    buttonId: 'btn-one-osc-mode',
    apply: (ctx) => {
      for (const key of ['osc2level', 'noiselevel']) {
        ctx.onParamEdit(key, 0, { isFinal: true });
      }
      ctx.setActionStatus('1-Osc Mode: muted Osc 2 & Noise', 'ok');
    },
  },

  randomize: () => {
    const randInt = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
    const patch = createInitPatch('saw');
    patch.name = `RND ${String(randInt(100, 999))}`;
    const set = (key, val) => setParamValue(patch, PARAM_BY_KEY.get(key), val);

    set('osc1shape', Math.random() < 0.3 ? randInt(1, 4) : randInt(5, 72));
    set('osc1pulsewidth', randInt(8, 120));
    set('osc1octave', [3, 4, 4, 5][randInt(0, 3)]);
    set('osc1level', randInt(90, 127));
    set('osc2shape', Math.random() < 0.3 ? randInt(1, 4) : randInt(5, 72));
    set('osc2pulsewidth', randInt(8, 120));
    set('osc2octave', [3, 4, 4, 5][randInt(0, 3)]);
    set('osc2semitone', [64, 64, 64, 71][randInt(0, 3)]);
    set('osc2detune', randInt(54, 74));
    set('osc2level', randInt(40, 120));
    set('noiselevel', Math.random() < 0.7 ? 0 : randInt(6, 36));
    set('oscglide', 0);
    set('filter1type', [1, 1, 2, 11][randInt(0, 3)]);
    set('filter1cutoff', randInt(32, 112));
    set('filter1resonance', randInt(0, 58));
    set('filter1drive', Math.random() < 0.6 ? 0 : randInt(10, 48));
    set('filter1envamount', randInt(44, 108));
    set('envelope1attack', randInt(0, 36));
    set('envelope1decay', randInt(24, 88));
    set('envelope1sustain', randInt(10, 90));
    set('envelope1release', randInt(18, 72));
    set('envelope2attack', randInt(0, 28));
    set('envelope2decay', randInt(28, 86));
    set('envelope2sustain', randInt(55, 127));
    set('envelope2release', randInt(18, 72));
    set('amplifiervolume', 112);
    set('lfo1shape', randInt(0, 3));
    set('lfo1speed', randInt(20, 74));
    set('osc1pwmsource', 1);
    set('osc1pwmamount', Math.random() < 0.4 ? 64 : randInt(48, 88));
    set('oscpitchsource', 1);
    set('oscpitchamount', Math.random() < 0.7 ? 64 : randInt(58, 70));
    set('filter1modsource', 1);
    set('filter1modamount', Math.random() < 0.5 ? 64 : randInt(46, 84));
    set('effect1type', Math.random() < 0.4 ? 0 : [1, 2, 3][randInt(0, 2)]);
    set('effect1mix', randInt(20, 56));
    set('effect2type', Math.random() < 0.35 ? 0 : [6, 7, 8][randInt(0, 2)]);
    set('effect2mix', randInt(16, 48));
    writeNameToBytes(patch.bytes, patch.name);

    return {
      patch,
      originLabel: `Random · ${patch.name}`,
      statusMsg: `Generated musical random patch "${patch.name}"`,
    };
  },

  midi: {
    editThrottleMs: 22,
    groupStoreDelayMs: 260,
    groupFetchTimeoutMs: 1000,
    groupFetchDelayMs: 180,
    groupFetchRetries: 2,
    groupFetchRetryDelayMs: 250,

    onLiveParamEdit: (ctx, key, val, { isFinal, fromBadge }) => {
      const def = PARAM_BY_KEY.get(key);
      if (!def) return;
      ctx.scheduleLiveEdit(
        `p:${def.key}`,
        () => encodeParamSysEx(ctx.state.patch, def),
        `SNDP #${def.byte} ${def.shortName} = ${formatParamValue(def, val, ctx.state.patch)}`,
        val,
        isFinal || fromBadge
      );
    },

    sendLiveScratch: (ctx, patchObj, { label = '', quiet = false } = {}) => {
      if (!ctx.state.midiOut) {
        if (!quiet) ctx.ensureMidiOut();
        return false;
      }
      const sysex = encodePatchSysEx(patchObj, 0, 0, { toEditBuffer: true });
      const desc = label
        ? `SNDD Edit Buffer (7F 00) — ${label}`
        : `SNDD Edit Buffer (7F 00) "${patchObj.name || 'Init'}"`;
      if (!ctx.sendRawMidi(sysex, desc)) return false;
      ctx.clearEditThrottle();
      if (!quiet) ctx.setActionStatus(`Sent "${patchObj.name || 'patch'}" to Blofeld Edit Buffer`, 'ok');
      return true;
    },

    storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isGroupStore }) => {
      if (addr.bank < 0 || addr.bank >= NUM_BANKS || addr.patchNum < 0 || addr.patchNum >= PATCHES_PER_BANK) {
        return false;
      }
      const code = formatSlotCode(addr.bank, addr.patchNum);
      const sysex = encodePatchSysEx(hwPatch, addr.bank, addr.patchNum, { toEditBuffer: false });
      const prefix = isGroupStore ? 'Group Store ->' : 'Store SNDD ->';
      return ctx.sendRawMidi(
        sysex,
        `${prefix} ${code} ${isEmpty ? '(empty/Init)' : `"${name || 'Init'}"`}`
      );
    },

    requestSingleFetch: (ctx, { bank, patchNum }) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (Blofeld MIDI OUT) to Fetch', 'error');
        return;
      }
      const code = formatSlotCode(bank, patchNum);
      ctx.sendRawMidi(encodeRequestPatch(bank, patchNum), `SNDR Request ${code}`);
      ctx.setActionStatus(`Waiting for ${code} from Blofeld…`);
      ctx.startPendingFetchTimer(code, 2500);
    },

    requestEditBufferFetch: (ctx) => {
      if (!ctx.ensureMidiOut()) return;
      if (!ctx.state.midiIn) {
        ctx.setActionStatus('Select a MIDI In port (Blofeld MIDI OUT) to Fetch Edit Buffer', 'error');
        return;
      }
      ctx.sendRawMidi(encodeRequestEditBuffer(), 'SNDR Request Edit Buffer (7F 00)');
      ctx.setActionStatus('Waiting for Edit Buffer from Blofeld…');
      ctx.startPendingFetchTimer('Edit Buffer', 2500);
    },

    selectOnSynth: (ctx, { bank, patchNum }) => {
      const msgs = encodeBankAndProgramChange(ctx.state.channel, bank, patchNum);
      ctx.sendRawMidi(msgs[0], `Bank Select CC32 = ${BANK_LETTERS[bank]}`);
      ctx.sendRawMidi(msgs[1], `Program Change -> ${formatSlotCode(bank, patchNum)}`);
      ctx.setActionStatus(`Selected ${formatSlotCode(bank, patchNum)} on Blofeld (Scratch unchanged)`, 'ok');
    },

    requestGroupSlot: (ctx, addr) => {
      ctx.sendRawMidi(encodeRequestPatch(addr.bank, addr.patchNum), `Group Fetch Req ${addr.code}`);
    },

    matchGroupFetchReply: (decoded, addr) =>
      Boolean(decoded && !decoded.isEditBuffer && decoded.bank === addr.bank && decoded.patchNum === addr.patchNum),

    extractFetchedSlot: (decoded, addr) => ({
      empty: false,
      patch: decoded.patch,
      name: decoded.patch.name || `Patch ${addr.code}`,
    }),

    onMidiMessage: (ctx, event) => {
      const data = event.data;
      if (!data || data.length === 0 || data[0] >= 0xf8) return false;

      if (data[0] === 0xf0) {
        const sndd = decodePatchSysEx(data);
        if (sndd) {
          const cksumNote = sndd.checksumOk ? '' : ' [checksum mismatch]';
          const code = formatSlotCode(sndd.bank, sndd.patchNum);
          const label = sndd.isEditBuffer
            ? `Edit Buffer "${sndd.patch.name}"${cksumNote}`
            : `Patch ${code} "${sndd.patch.name}"${cksumNote}`;
          ctx.logMidi('rx', `Received SNDD ${label}`, data);

          if (ctx.resolveGroupFetch(sndd)) return true;

          const origin = sndd.isEditBuffer
            ? { kind: 'editbuf', bank: null, patchNum: null, label: `Edit Buffer${sndd.patch.name ? ' · ' + sndd.patch.name : ''}` }
            : { kind: 'ram', bank: sndd.bank, patchNum: sndd.patchNum, label: `${code}${sndd.patch.name ? ' · ' + sndd.patch.name : ''}` };

          ctx.handleFetchedPatch({
            patch: sndd.patch,
            origin,
            isLiveSlot: sndd.isEditBuffer,
            checksumOk: sndd.checksumOk,
            statusMsg: `Fetched ${label} into Scratch`,
          });
          return true;
        }

        const sndp = decodeParamSysEx(data);
        if (sndp) {
          return handleIncomingSNDP(ctx, sndp);
        }

        ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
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
      buildModMatrix(ctx);
      buildModifiers(ctx);
      buildArpStepGrid(ctx);
    },
    syncCustomControls: (ctx, active) => {
      refreshFxVisibility(ctx, { active });
      syncModMatrix(active);
      syncModifiers(active);
      syncArpStepGrid(active);
      refreshHeroPillsAndSummary(ctx, active);
    },
  },
});

engine.boot();
