/**
 * Kawai XD-5 — Drum Kit & Output Patch Editor Driver (Phase 2)
 *
 * Manages 15 writable Internal Drum Kits (K01–K15) + K16 reserved live Scratch,
 * interactive 88-key drum map (A-1–C7), selected-key 5-param live 10H inspector,
 * active-keys table, inline Output Patch (Submix A–H -> Pan / I1–I6), and
 * live Single <-> Kit switching via createMultiModeEditor.
 */

import {
  TOTAL_KITS,
  KIT_SCRATCH_SLOT,
  KIT_KEYS,
  KIT_FIRST_MIDI_NOTE,
  RAW_KIT_BYTES,
  KIT_SYSEX_LENGTH,
  SUBMIX_CHANNELS,
  KIT_COMMON_PARAMETERS,
  KIT_PARAM_VOLUME,
  KIT_PARAM_OUTPATCH,
  KIT_PARAM_SINGLE,
  KIT_PARAM_PITCH,
  KIT_PARAM_TUNE,
  KIT_PARAM_LEVEL,
  KIT_PARAM_SUBMIX,
  formatSlotIndex,
  formatFixedKey,
  formatSigned50,
  formatKitCode,
  formatKitKeyNote,
  formatKitKeyMidiNote,
  formatOutputRouting,
  computeKitChecksum,
  computeOutputChecksum,
  getKitKey,
  setKitKeyField,
  createInitKit,
  cloneKit,
  writeNameToBytes,
  encodeKitParamSysEx,
  encodeKitSysEx,
  encodeRequestKit,
  encodeKitProgramChange,
  decodeKitSysEx,
  createInitOutputPatch,
  encodeOutputParamSysEx,
  encodeOutputPatchSysEx,
  encodeRequestOutputPatch,
  decodeOutputPatchSysEx,
  decodeWriteStatusSysEx,
  toHex,
} from './xd5-midi.js';
import * as kitBankStoreMod from './kit-bank-store.js';

const { KIT_GROUP_SIZE, createEmptyKitSlot, sanitizeFilename } = kitBankStoreMod;

const SUBMIX_COLORS = [
  '#e85a4a', // A
  '#ff9f24', // B
  '#2fd67b', // C
  '#48b8f0', // D
  '#a78bfa', // E
  '#f472b6', // F
  '#eab308', // G
  '#38bdf8', // H
];

const BLACK_SEMITONES = new Set([1, 3, 6, 8, 10]);

const KEY_FIELDS = [
  {
    field: 'single',
    label: 'Single Voice',
    badge: 'P57',
    paramNo: KIT_PARAM_SINGLE,
    min: 0,
    max: 63,
    bipolar: false,
    title: 'Single percussion voice (A-1–D-16) assigned to this key',
  },
  {
    field: 'pitch',
    label: 'Pitch Note',
    badge: 'P58',
    paramNo: KIT_PARAM_PITCH,
    min: 0,
    max: 115,
    bipolar: false,
    title: 'Playback pitch note (C-2–G7) triggered for this key',
  },
  {
    field: 'tune',
    label: 'Fine Tune',
    badge: 'P59',
    paramNo: KIT_PARAM_TUNE,
    min: 0,
    max: 100,
    bipolar: true,
    title: 'Fine tuning offset (−50 to +50) for this key',
  },
  {
    field: 'level',
    label: 'Key Level',
    badge: 'P60',
    paramNo: KIT_PARAM_LEVEL,
    min: 0,
    max: 100,
    bipolar: false,
    title: 'Output level (0 = muted/silent, 1–100 = active) for this key',
  },
  {
    field: 'submix',
    label: 'Submix Bus',
    badge: 'P61',
    paramNo: KIT_PARAM_SUBMIX,
    min: 0,
    max: 7,
    bipolar: false,
    title: 'Submix bus A–H (routed to Stereo Pan or Individual Outs I1–I6 via Output Patch)',
  },
];

const KIT_COMMON_BY_KEY = new Map(KIT_COMMON_PARAMETERS.map((p) => [p.key, p]));

export function createKitDriver({ getSingleName }) {
  let kitCtx = null;
  let selectedKey = 36 - KIT_FIRST_MIDI_NOTE; // Default C1 (MIDI 36, Kick)
  let followPlayedKey = true;
  let showAllKeys = false;
  let copiedKeyData = null;
  let auditionTimer = null;
  let pointerGlissActive = false;
  let pointerHeldKey = null;
  let pointerHeldChannel = null;
  let auditionBtnHeldKey = null;
  let auditionBtnHeldChannel = null;
  const outputPatches = Array.from({ length: 16 }, () => createInitOutputPatch());
  const keyStash = new Map(); // `${keyIndex}:${field}` -> stashed edited value

  const dom = {
    pianoKeys: [],
    keyFieldEls: new Map(),
    outSliders: [],
    selectedBadge: null,
    btnAuditionKey: null,
    chkFollowKey: null,
    btnCopyKey: null,
    btnPasteKey: null,
    btnMuteKey: null,
    btnEditSingle: null,
    btnFilterActive: null,
    btnFilterAll: null,
    keyTableBody: null,
    activeCountBadge: null,
    outPatchLabel: null,
    btnFetchOut: null,
    btnStoreOut: null,
    storeSlotSelect: null,
    fetchPresetSelect: null,
  };

  function getActiveChannel() {
    return kitCtx?.state?.channel || Number(document.getElementById('midi-channel')?.value) || 1;
  }

  function isWritableKitOrigin(origin) {
    return (
      origin?.kind === 'ram' &&
      typeof origin.slotIndex === 'number' &&
      origin.slotIndex >= 0 &&
      origin.slotIndex < KIT_SCRATCH_SLOT
    );
  }

  function formatSingleOption(slotIdx) {
    const code = formatSlotIndex(slotIdx);
    const name = getSingleName?.(slotIdx) || '';
    return name ? `${code} · ${name}` : code;
  }

  function formatKeyFieldValue(field, val) {
    if (field === 'single') return formatSingleOption(val);
    if (field === 'pitch') return `${formatFixedKey(val)} (${val})`;
    if (field === 'tune') return formatSigned50(val);
    if (field === 'submix') return `Submix ${SUBMIX_CHANNELS[val] || 'A'}`;
    return String(val);
  }

  function sendKeyAudition(keyIndex) {
    if (!kitCtx?.state?.midiOut) return;
    const ch = getActiveChannel();
    const midiNote = formatKitKeyMidiNote(keyIndex);
    kitCtx.sendRawMidi(
      [0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x64],
      `Kit Audition ${formatKitKeyNote(keyIndex)} (${midiNote}) Ch ${ch}`
    );
    highlightKeyPlaying(keyIndex, true);
    if (auditionTimer) clearTimeout(auditionTimer);
    auditionTimer = setTimeout(() => {
      auditionTimer = null;
      highlightKeyPlaying(keyIndex, false);
      if (kitCtx?.state?.midiOut) {
        kitCtx.sendRawMidi([0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x00]);
      }
    }, 150);
  }

  function highlightKeyPlaying(keyIndex, on) {
    const btn = dom.pianoKeys[keyIndex];
    if (btn) btn.classList.toggle('playing', Boolean(on));
  }

  function selectKey(keyIndex, { audition = false } = {}) {
    const clamped = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
    selectedKey = clamped;
    if (kitCtx) {
      syncKitCustomUi(kitCtx, kitCtx.displayedPatch());
    }
    if (audition) sendKeyAudition(selectedKey);
  }

  function releasePointerKey() {
    if (pointerHeldKey === null) return;
    const keyIdx = pointerHeldKey;
    const ch = pointerHeldChannel ?? getActiveChannel();
    pointerHeldKey = null;
    pointerHeldChannel = null;
    highlightKeyPlaying(keyIdx, false);
    if (kitCtx?.state?.midiOut) {
      const midiNote = formatKitKeyMidiNote(keyIdx);
      kitCtx.sendRawMidi(
        [0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x00],
        `Kit Note Off ${formatKitKeyNote(keyIdx)} (${midiNote}) Ch ${ch}`
      );
    }
    kitCtx?.syncHeldMidiLeds?.();
  }

  function pressPointerKey(keyIndex) {
    const clamped = Math.max(0, Math.min(KIT_KEYS - 1, Number(keyIndex) || 0));
    if (pointerHeldKey === clamped) return;
    releasePointerKey();
    selectKey(clamped, { audition: false });
    pointerHeldKey = clamped;
    const ch = getActiveChannel();
    pointerHeldChannel = ch;
    highlightKeyPlaying(clamped, true);
    if (kitCtx?.state?.midiOut) {
      const midiNote = formatKitKeyMidiNote(clamped);
      kitCtx.sendRawMidi(
        [0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x64],
        `Kit Note On ${formatKitKeyNote(clamped)} (${midiNote}) Ch ${ch}`
      );
    }
    kitCtx?.syncHeldMidiLeds?.();
  }

  function endPointerGliss() {
    pointerGlissActive = false;
    releasePointerKey();
  }

  function releaseAuditionBtnNote() {
    if (auditionBtnHeldKey === null) return;
    const keyIdx = auditionBtnHeldKey;
    const ch = auditionBtnHeldChannel ?? getActiveChannel();
    auditionBtnHeldKey = null;
    auditionBtnHeldChannel = null;
    dom.btnAuditionKey?.classList.remove('active');
    highlightKeyPlaying(keyIdx, false);
    if (kitCtx?.state?.midiOut) {
      const midiNote = formatKitKeyMidiNote(keyIdx);
      kitCtx.sendRawMidi([0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x00]);
    }
    kitCtx?.syncHeldMidiLeds?.();
  }

  function pressAuditionBtnNote() {
    if (auditionBtnHeldKey !== null) return;
    if (!kitCtx?.ensureMidiOut()) return;
    const keyIdx = selectedKey;
    const ch = getActiveChannel();
    auditionBtnHeldKey = keyIdx;
    auditionBtnHeldChannel = ch;
    dom.btnAuditionKey?.classList.add('active');
    highlightKeyPlaying(keyIdx, true);
    const midiNote = formatKitKeyMidiNote(keyIdx);
    kitCtx.sendRawMidi(
      [0x90 | ((ch - 1) & 0x0f), midiNote & 0x7f, 0x64],
      `Kit Audition ${formatKitKeyNote(keyIdx)} (${midiNote}) Ch ${ch}`
    );
    kitCtx?.syncHeldMidiLeds?.();
  }

  function wirePianoKeyEvents(btn, keyIndex) {
    btn.addEventListener('pointerdown', (e) => {
      if (e && typeof e.button === 'number' && e.button !== 0) return;
      e?.preventDefault?.();
      pointerGlissActive = true;
      pressPointerKey(keyIndex);
    });
    btn.addEventListener('pointerenter', () => {
      if (pointerGlissActive) pressPointerKey(keyIndex);
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        pressPointerKey(keyIndex);
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        releasePointerKey();
      }
    });
  }

  function buildPianoStrip() {
    const strip = document.getElementById('kit-piano-strip');
    if (!strip) return;
    strip.innerHTML = '';
    dom.pianoKeys = new Array(KIT_KEYS);

    // Count white keys (52 for A-1..C7) to compute exact black-key positions
    let whiteCount = 0;
    const whitePositions = new Array(KIT_KEYS);
    for (let i = 0; i < KIT_KEYS; i++) {
      const midi = KIT_FIRST_MIDI_NOTE + i;
      const isBlack = BLACK_SEMITONES.has(midi % 12);
      whitePositions[i] = { isBlack, whiteIndex: whiteCount };
      if (!isBlack) whiteCount++;
    }

    const whiteWidthPct = 100 / whiteCount;
    const blackWidthPct = whiteWidthPct * 0.64;

    // First append all white keys in flex flow
    for (let i = 0; i < KIT_KEYS; i++) {
      const { isBlack } = whitePositions[i];
      if (isBlack) continue;
      const midi = KIT_FIRST_MIDI_NOTE + i;
      const noteLabel = formatKitKeyNote(i);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-white';
      btn.dataset.keyIndex = String(i);
      const showOct = midi % 12 === 0 || i === 0;
      btn.innerHTML = `<span class="key-sub-dot"></span>${showOct ? `<span class="key-oct-label">${noteLabel}</span>` : ''}`;
      wirePianoKeyEvents(btn, i);
      strip.appendChild(btn);
      dom.pianoKeys[i] = btn;
    }

    // Then overlay all black keys absolutely positioned between white keys
    for (let i = 0; i < KIT_KEYS; i++) {
      const { isBlack, whiteIndex } = whitePositions[i];
      if (!isBlack) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'key-black';
      btn.dataset.keyIndex = String(i);
      btn.style.left = `${(whiteIndex * whiteWidthPct - blackWidthPct / 2).toFixed(4)}%`;
      btn.style.width = `${blackWidthPct.toFixed(4)}%`;
      btn.innerHTML = '<span class="key-sub-dot"></span>';
      wirePianoKeyEvents(btn, i);
      strip.appendChild(btn);
      dom.pianoKeys[i] = btn;
    }

    strip.addEventListener('pointerleave', () => {
      if (pointerGlissActive) releasePointerKey();
    });
    strip.addEventListener('dragstart', (e) => e.preventDefault());
  }

  function buildKeyInspector() {
    const host = document.getElementById('kit-key-inspector');
    if (!host) return;
    host.innerHTML = '';
    dom.keyFieldEls.clear();

    for (const def of KEY_FIELDS) {
      const row = document.createElement('div');
      row.className = 'param-slider-row';
      row.title = def.title;

      const labelRow = document.createElement('div');
      labelRow.className = 'param-label-row';

      const nameEl = document.createElement('label');
      nameEl.className = 'param-name';
      nameEl.htmlFor = `kit-key-${def.field}`;

      const badge = document.createElement('span');
      badge.className = 'param-num';
      badge.textContent = def.badge;
      badge.title = `${def.badge} — click when amber to revert this key parameter to original`;

      const nameSpan = document.createElement('span');
      nameSpan.textContent = def.label;
      nameEl.append(badge, nameSpan);

      const valOut = document.createElement('span');
      valOut.className = 'param-value';

      labelRow.append(nameEl, valOut);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = `max-slider${def.bipolar ? ' bipolar' : ''}`;
      slider.id = `kit-key-${def.field}`;
      slider.min = String(def.min);
      slider.max = String(def.max);
      slider.step = '1';

      const applyField = (rawVal, isFinal, { fromBadge = false } = {}) => {
        if (!kitCtx || kitCtx.state.comparingOriginal) return;
        const { value, changed } = setKitKeyField(kitCtx.state.patch, selectedKey, def.field, rawVal);
        if (!fromBadge) keyStash.delete(`${selectedKey}:${def.field}`);
        if (changed) {
          kitCtx.markScratchChanged();
        }
        syncKitCustomUi(kitCtx, kitCtx.displayedPatch());
        const ch = getActiveChannel();
        kitCtx.scheduleLiveEdit(
          `kit:${selectedKey}:${def.field}`,
          () => encodeKitParamSysEx(ch, def.paramNo, selectedKey, value),
          `10H Key ${formatKitKeyNote(selectedKey)} ${def.label} = ${formatKeyFieldValue(def.field, value)}`,
          value,
          isFinal
        );
      };

      slider.addEventListener('input', () => applyField(Number(slider.value), false));
      slider.addEventListener('change', () => applyField(Number(slider.value), true));
      slider.addEventListener('dblclick', () => {
        const defVal =
          def.field === 'pitch' ? 60 : def.field === 'tune' ? 50 : def.field === 'level' ? 95 : 0;
        applyField(defVal, true);
      });

      badge.addEventListener('click', (e) => {
        if (!kitCtx || kitCtx.state.comparingOriginal) return;
        if (!badge.classList.contains('modified') && !badge.classList.contains('reverted')) return;
        e.preventDefault();
        e.stopPropagation();
        const k = `${selectedKey}:${def.field}`;
        const cur = getKitKey(kitCtx.state.patch, selectedKey)[def.field];
        const clean = getKitKey(kitCtx.state.cleanPatch, selectedKey)[def.field];
        if (cur !== clean) {
          keyStash.set(k, cur);
          applyField(clean, true, { fromBadge: true });
          kitCtx.setActionStatus(`Reverted ${formatKitKeyNote(selectedKey)} ${def.label}`);
        } else if (keyStash.has(k)) {
          const stashed = keyStash.get(k);
          keyStash.delete(k);
          applyField(stashed, true, { fromBadge: true });
          kitCtx.setActionStatus(`Restored ${formatKitKeyNote(selectedKey)} ${def.label}`);
        }
      });

      row.append(labelRow, slider);
      host.appendChild(row);
      dom.keyFieldEls.set(def.field, { row, badge, slider, valOut, min: def.min, max: def.max });
    }
  }

  function buildOutputStrip() {
    const grid = document.getElementById('kit-out-strip');
    if (!grid) return;
    grid.innerHTML = '';
    dom.outSliders = [];

    for (let s = 0; s < 8; s++) {
      const subName = SUBMIX_CHANNELS[s];
      const cell = document.createElement('div');
      cell.className = 'param-slider-row';
      cell.title = `Submix ${subName} routing: L7–Center–R7 stereo pan (0–14) or Individual Out I1–I6 (15–20)`;

      const labelRow = document.createElement('div');
      labelRow.className = 'param-label-row';

      const nameEl = document.createElement('label');
      nameEl.className = 'param-name';
      nameEl.htmlFor = `kit-out-sub-${s}`;

      const dot = document.createElement('span');
      dot.className = 'param-num';
      dot.textContent = subName;
      dot.style.borderColor = SUBMIX_COLORS[s];
      dot.style.color = SUBMIX_COLORS[s];
      const title = document.createElement('span');
      title.textContent = `Sub ${subName}`;
      nameEl.append(dot, title);

      const valOut = document.createElement('span');
      valOut.className = 'param-value';

      labelRow.append(nameEl, valOut);

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'max-slider';
      slider.id = `kit-out-sub-${s}`;
      slider.min = '0';
      slider.max = '20';
      slider.step = '1';

      const onSlide = (isFinal) => {
        if (!kitCtx) return;
        const outIdx = kitCtx.displayedPatch().bytes[11] & 0x0f;
        const outObj = outputPatches[outIdx];
        const v = Math.max(0, Math.min(20, Number(slider.value) || 0));
        outObj.bytes[s] = v;
        outObj.bytes[8] = computeOutputChecksum(outObj.bytes);
        slider.style.setProperty('--pct', `${(v / 20) * 100}%`);
        valOut.textContent = formatOutputRouting(v);
        const ch = getActiveChannel();
        kitCtx.scheduleLiveEdit(
          `out:${outIdx}:${s}`,
          () => encodeOutputParamSysEx(ch, s, v),
          `10H Out ${outIdx + 1} Submix ${subName} = ${formatOutputRouting(v)}`,
          v,
          isFinal
        );
      };

      slider.addEventListener('input', () => onSlide(false));
      slider.addEventListener('change', () => onSlide(true));
      slider.addEventListener('dblclick', () => {
        slider.value = '7';
        onSlide(true);
      });

      cell.append(labelRow, slider);
      grid.appendChild(cell);
      dom.outSliders.push({ slider, valOut });
    }
  }

  function syncOutputStrip(activeKit) {
    const outIdx = (activeKit?.bytes?.[11] ?? 0) & 0x0f;
    const outObj = outputPatches[outIdx];
    if (dom.outPatchLabel) {
      dom.outPatchLabel.textContent = `OUTPUT PATCH ${outIdx + 1}`;
    }
    for (let s = 0; s < 8; s++) {
      const pair = dom.outSliders[s];
      if (!pair) continue;
      const v = Math.max(0, Math.min(20, outObj.bytes[s] ?? 7));
      pair.slider.value = String(v);
      pair.slider.style.setProperty('--pct', `${(v / 20) * 100}%`);
      pair.valOut.textContent = formatOutputRouting(v);
    }
  }

  function syncKitCustomUi(ctx, activeKit) {
    if (!activeKit?.bytes) return;
    const comparing = ctx.state.comparingOriginal;
    const keyData = getKitKey(activeKit, selectedKey);
    const cleanKeyData = getKitKey(ctx.state.cleanPatch, selectedKey);
    const midiNote = formatKitKeyMidiNote(selectedKey);
    const noteLabel = formatKitKeyNote(selectedKey);

    if (dom.selectedBadge) {
      dom.selectedBadge.textContent =
        `${noteLabel} (#${midiNote}) · ${formatSingleOption(keyData.single)}` +
        (keyData.level === 0 ? ' [Muted]' : '');
    }

    if (dom.btnEditSingle) {
      dom.btnEditSingle.textContent = `Edit ${formatSlotIndex(keyData.single)} →`;
      dom.btnEditSingle.title = `Flip to Single mode and load ${formatSingleOption(keyData.single)}`;
    }
    if (dom.btnPasteKey) {
      dom.btnPasteKey.disabled = !copiedKeyData || comparing;
    }
    if (dom.btnMuteKey) {
      dom.btnMuteKey.textContent = keyData.level === 0 ? 'Unmute Key' : 'Mute Key';
      dom.btnMuteKey.disabled = comparing;
    }

    // Update 5 Selected Key inspector sliders & 3-state A/B badges
    for (const def of KEY_FIELDS) {
      const refs = dom.keyFieldEls.get(def.field);
      if (!refs) continue;
      const v = keyData[def.field];
      const cleanV = cleanKeyData[def.field];
      const liveV = getKitKey(ctx.state.patch, selectedKey)[def.field];
      const stashKey = `${selectedKey}:${def.field}`;

      refs.slider.value = String(v);
      refs.slider.disabled = comparing;
      const span = refs.max - refs.min;
      const pct = span === 0 ? 0 : ((v - refs.min) / span) * 100;
      refs.slider.style.setProperty('--pct', `${pct}%`);
      refs.valOut.textContent = formatKeyFieldValue(def.field, v);

      const isMod = !comparing && v !== cleanV;
      const isRev = comparing ? liveV !== cleanV : !isMod && keyStash.has(stashKey);
      refs.badge.classList.toggle('modified', isMod);
      refs.badge.classList.toggle('reverted', isRev);
    }

    // Update 88-key piano visual markers
    let activeCount = 0;
    for (let i = 0; i < KIT_KEYS; i++) {
      const k = getKitKey(activeKit, i);
      if (k.level > 0) activeCount++;
      const btn = dom.pianoKeys[i];
      if (!btn) continue;
      btn.classList.toggle('selected', i === selectedKey);
      btn.classList.toggle('key-silent', k.level === 0);
      const dot = btn.querySelector?.('.key-sub-dot');
      if (dot) {
        dot.style.background = k.level > 0 ? SUBMIX_COLORS[k.submix] : 'transparent';
      }
      btn.title =
        `${formatKitKeyNote(i)} (MIDI ${formatKitKeyMidiNote(i)}) — ` +
        `${formatSingleOption(k.single)} · Pitch ${formatFixedKey(k.pitch)} · Lvl ${k.level} · Sub ${SUBMIX_CHANNELS[k.submix]}`;
    }

    if (dom.activeCountBadge) {
      dom.activeCountBadge.textContent = `${activeCount} / 88 active`;
    }

    // Update Active Keys table
    if (dom.keyTableBody) {
      dom.keyTableBody.innerHTML = '';
      for (let i = 0; i < KIT_KEYS; i++) {
        const k = getKitKey(activeKit, i);
        if (!showAllKeys && k.level === 0 && i !== selectedKey) continue;
        const tr = document.createElement('tr');
        tr.className = `${i === selectedKey ? 'selected' : ''}${k.level === 0 ? ' silent' : ''}`.trim();
        tr.innerHTML =
          `<td>${formatKitKeyNote(i)} <span style="opacity:0.55">(${formatKitKeyMidiNote(i)})</span></td>` +
          `<td class="col-single">${formatSingleOption(k.single)}</td>` +
          `<td>${formatFixedKey(k.pitch)}</td>` +
          `<td>${formatSigned50(k.tune)}</td>` +
          `<td>${k.level}</td>` +
          `<td style="color:${SUBMIX_COLORS[k.submix]};font-weight:700">${SUBMIX_CHANNELS[k.submix]}</td>`;
        tr.addEventListener('click', () => selectKey(i, { audition: true }));
        dom.keyTableBody.appendChild(tr);
      }
    }

    syncOutputStrip(activeKit);
  }

  function bindKitDom(ctx) {
    dom.selectedBadge = document.getElementById('kit-selected-badge');
    dom.btnAuditionKey = document.getElementById('kit-btn-audition-key');
    dom.chkFollowKey = document.getElementById('kit-chk-follow-key');
    dom.btnCopyKey = document.getElementById('kit-btn-copy-key');
    dom.btnPasteKey = document.getElementById('kit-btn-paste-key');
    dom.btnMuteKey = document.getElementById('kit-btn-mute-key');
    dom.btnEditSingle = document.getElementById('kit-btn-edit-single');
    dom.btnFilterActive = document.getElementById('kit-btn-filter-active');
    dom.btnFilterAll = document.getElementById('kit-btn-filter-all');
    dom.keyTableBody = document.getElementById('kit-key-table-body');
    dom.activeCountBadge = document.getElementById('kit-active-count');
    dom.outPatchLabel = document.getElementById('kit-out-patch-label');
    dom.btnFetchOut = document.getElementById('kit-btn-fetch-out');
    dom.btnStoreOut = document.getElementById('kit-btn-store-out');

    dom.btnAuditionKey?.addEventListener('pointerdown', (e) => {
      e?.preventDefault?.();
      pressAuditionBtnNote();
    });
    dom.btnAuditionKey?.addEventListener('pointerleave', releaseAuditionBtnNote);
    dom.btnAuditionKey?.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        pressAuditionBtnNote();
      }
    });
    dom.btnAuditionKey?.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') releaseAuditionBtnNote();
    });

    window.addEventListener('pointerup', () => {
      endPointerGliss();
      releaseAuditionBtnNote();
    });
    window.addEventListener('pointercancel', () => {
      endPointerGliss();
      releaseAuditionBtnNote();
    });
    window.addEventListener('blur', () => {
      endPointerGliss();
      releaseAuditionBtnNote();
    });
    dom.chkFollowKey?.addEventListener('change', () => {
      followPlayedKey = Boolean(dom.chkFollowKey.checked);
    });
    dom.btnCopyKey?.addEventListener('click', () => {
      copiedKeyData = getKitKey(ctx.displayedPatch(), selectedKey);
      if (dom.btnPasteKey) dom.btnPasteKey.disabled = ctx.state.comparingOriginal;
      ctx.setActionStatus(`Copied key ${formatKitKeyNote(selectedKey)}`, 'ok');
    });
    dom.btnPasteKey?.addEventListener('click', () => {
      if (!copiedKeyData || ctx.state.comparingOriginal) return;
      const ch = getActiveChannel();
      for (const def of KEY_FIELDS) {
        const val = copiedKeyData[def.field];
        setKitKeyField(ctx.state.patch, selectedKey, def.field, val);
        keyStash.delete(`${selectedKey}:${def.field}`);
        if (ctx.state.midiOut) {
          ctx.sendRawMidi(encodeKitParamSysEx(ch, def.paramNo, selectedKey, val));
        }
      }
      ctx.markScratchChanged();
      syncKitCustomUi(ctx, ctx.displayedPatch());
      ctx.setActionStatus(`Pasted drum mapping onto ${formatKitKeyNote(selectedKey)}`, 'ok');
    });
    dom.btnMuteKey?.addEventListener('click', () => {
      if (ctx.state.comparingOriginal) return;
      const cur = getKitKey(ctx.state.patch, selectedKey);
      const nextLvl = cur.level === 0 ? 95 : 0;
      setKitKeyField(ctx.state.patch, selectedKey, 'level', nextLvl);
      keyStash.delete(`${selectedKey}:level`);
      ctx.markScratchChanged();
      if (ctx.state.midiOut) {
        ctx.sendRawMidi(
          encodeKitParamSysEx(getActiveChannel(), KIT_PARAM_LEVEL, selectedKey, nextLvl),
          `10H Key ${formatKitKeyNote(selectedKey)} Level = ${nextLvl}`
        );
      }
      syncKitCustomUi(ctx, ctx.displayedPatch());
    });
    dom.btnEditSingle?.addEventListener('click', () => {
      const k = getKitKey(ctx.displayedPatch(), selectedKey);
      ctx.switchMode?.('single', {
        loadSingleSlot: k.single,
        fromKitNote: formatKitKeyNote(selectedKey),
      });
    });

    const updateFilterButtons = () => {
      dom.btnFilterActive?.classList.toggle('active', !showAllKeys);
      dom.btnFilterAll?.classList.toggle('active', showAllKeys);
      syncKitCustomUi(ctx, ctx.displayedPatch());
    };
    dom.btnFilterActive?.addEventListener('click', () => {
      showAllKeys = false;
      updateFilterButtons();
    });
    dom.btnFilterAll?.addEventListener('click', () => {
      showAllKeys = true;
      updateFilterButtons();
    });

    dom.btnFetchOut?.addEventListener('click', () => {
      if (!ctx.ensureMidiOut()) return;
      const outIdx = ctx.displayedPatch().bytes[11] & 0x0f;
      const req = encodeRequestOutputPatch(outIdx, { channel: getActiveChannel() });
      ctx.sendRawMidi(req, `00H Request Output Patch ${outIdx + 1}`);
      ctx.setActionStatus(`Requested Output Patch ${outIdx + 1} from XD-5…`);
    });
    dom.btnStoreOut?.addEventListener('click', () => {
      if (!ctx.ensureMidiOut()) return;
      const outIdx = ctx.displayedPatch().bytes[11] & 0x0f;
      const frame = encodeOutputPatchSysEx(outputPatches[outIdx], outIdx, { channel: getActiveChannel() });
      ctx.sendRawMidi(frame, `20H Store Output Patch ${outIdx + 1} (18B)`);
      ctx.setActionStatus(`Stored Output Patch ${outIdx + 1} to XD-5`, 'ok');
    });
  }

  return {
    meta: {
      windowName: 'webmidi-editor-xd5',
      synthName: 'XD-5',
      hostSynthName: 'Kawai XD-5',
      filePrefix: 'xd5-kits',
      defaultGroupLabel: 'XD-5 Kits',
      prefsStorageKey: 'kawai-xd5-editor-prefs-v1',
      defaultChannel: 1,
      portNameMatch: /kawai|xd-?5/i,
      supportsRanges: false,
      supportsStoreToRange: false,
      supportsFollowKnobs: false,
      persistScratchDebounceMs: 250,
      logCompactThreshold: 18,
      nameInputId: 'kit-name-input',
      syxInvalidMessage: 'No valid Kawai XD-5 Kit SysEx dumps found (20H/21H/22H)',
      auditionTooltip:
        'Send to Kawai XD-5 borrowed Kit Scratch slot K16 (20H + PC 79) without overwriting K01–K15 or your group',
      sysexCopyLabel: '462-byte Kit SysEx hex',
      groupStoreSuccessNote: ' (requires INT PROTECT = OFF)',
    },

    chrome: {
      brandBadge: 'XD-5',
      brandPrefix: 'KAWAI',
      brandAccent: 'XD-5',
      subtitle: 'Drum Kit & Output Patch Editor · 88-Key Map + Submix A–H',
      initialLedDigits: 'K01',
      patchNameLabel: 'Kit Name',
      patchNameTitle: 'Kit name (first 10 ASCII chars stored on XD-5; full name kept in your group file)',
      fetchBtnTitle: 'Fetch any Internal Kit (K01–K16) from XD-5 into the kit scratch patch',
      resendBtnTitle: 'Re-send the scratch kit to XD-5 borrowed Kit Scratch slot K16 (20H + PC 79)',
      storeToBtnTitle: 'Choose any writable Internal Kit slot (K01–K15) to save or store this kit',
      randomizeTitle: 'Generate a random drum kit mapping across keys C1–C4 into the scratch kit',
      importSyxTitle: 'Import a Kawai XD-5 Kit (.syx 20H) or 16-Kit Block / All dump (21H/22H)',
      initialStatusText: 'Ready · Kit live edits via 10H + K16 Scratch',
      sidebarAriaLabel: 'Drum Kit Group Manager',
      eyebrow: 'DRUM KITS (K01–K15)',
      filenamePlaceholder: 'xd5-kits-1-15.json',
      reservedNote: {
        text: 'Slot K16 reserved as live Kit Scratch',
        title: 'XD-5 has no dedicated Edit Buffer dump (23H), so Kit Resend, Compare, Init, and Audition use borrowed slot K16 (PC 79)',
      },
      storeBankTitle: 'Store all populated Kits (K01–K15) to XD-5 Internal memory',
      fetchBankTitle: 'Fetch Kits K01–K15 from XD-5',
      exportBankSyxTitle: 'Export populated Kits as concatenated 462-byte Kawai XD-5 .syx dumps',
      monitor: {
        byteCountText: '462 bytes',
        headerHtml:
          'Scratch Kit SysEx Dump (K16 Scratch <code>20H</code> &middot; Checksum <code>k452</code> = <code id="sysex-checksum">--</code>)',
      },
      storeDialog: {
        picker: '1d',
        slotLabel: 'Destination Kit Slot (K01–K15)',
        title: 'Store Kit to XD-5 Internal Memory',
        subtitle: 'Writes to XD-5 Internal Kit K01–K15 (K16 is reserved as live Scratch) and updates your sidebar.',
        hintHtml:
          'Ensure <strong>INT PROTECT = OFF</strong> and <strong>RCV EXCL = ON</strong> on the XD-5. Stores all 453 Kit bytes losslessly.',
      },
      fetchDialog: {
        picker: '1d',
        slotLabel: 'Internal Kit on XD-5 (K01–K16)',
        title: 'Fetch Drum Kit from XD-5',
        subtitle: 'Read any Internal Drum Kit (K01–K16, including K16 Scratch) into Kit Scratch.',
        selectOnlyLabel: 'Select Kit on XD-5',
        selectOnlyTitle: 'Send Program Change (64–79) to select this Kit on XD-5 without changing Scratch',
      },
      archiveBrowserSubtitle:
        'Audition Kits via borrowed Scratch slot K16 or pull Kits from .json / .syx dumps into K01–K15.',
      layout: {
        modules: [
          {
            role: 'fx',
            span: true,
            titleId: 'mod-kit-map-title',
            title: '88-KEY DRUM MAP (A-1 – C7)',
            tag: 'CLICK KEY TO SELECT & AUDITION',
            html: `<div class="subpanel subpanel-span">
              <div class="keymap-bar">
                <div class="keymap-bar-group">
                  <span id="kit-selected-badge" class="keymap-selected-badge">C1 (#36) · A-1</span>
                  <button type="button" id="kit-btn-audition-key" class="btn btn-mini btn-audition" title="Audition the selected key on XD-5">&#9834; Audition Key</button>
                  <label class="dialog-check-row" style="font-size:11px;cursor:pointer;" title="Automatically select any key you strike on your MIDI Keyboard or Qwerty Play">
                    <input type="checkbox" id="kit-chk-follow-key" checked />
                    <span>Follow Played Key</span>
                  </label>
                </div>
                <div class="keymap-bar-group">
                  <button type="button" id="kit-btn-copy-key" class="btn btn-mini" title="Copy the selected key's 5 drum settings">Copy Key</button>
                  <button type="button" id="kit-btn-paste-key" class="btn btn-mini" title="Paste copied drum settings onto the selected key" disabled>Paste Key</button>
                  <button type="button" id="kit-btn-mute-key" class="btn btn-mini" title="Toggle selected key Level between 0 (muted) and 95">Mute Key</button>
                  <button type="button" id="kit-btn-edit-single" class="btn btn-mini btn-primary" title="Flip to Single mode with this key's assigned Single loaded">Edit A-1 &rarr;</button>
                </div>
              </div>
              <div class="key-strip-wrap">
                <div id="kit-piano-strip" class="key-strip" role="listbox" aria-label="88-Key XD-5 Drum Map"></div>
              </div>
            </div>`,
          },
          {
            role: 'osc',
            titleId: 'mod-kit-inspector-title',
            title: 'SELECTED KEY PARAMETERS',
            tag: 'LIVE 10H · P57–P61',
            subpanels: [
              {
                title: 'Voice Assignment, Pitch, Tune, Level & Submix',
                items: [{ kind: 'container', id: 'kit-key-inspector', className: 'param-list param-list-half' }],
              },
            ],
          },
          {
            role: 'filter',
            titleId: 'mod-kit-common-title',
            title: 'KIT COMMON & MAPPED KEYS',
            tag: 'P55–P56 · ACTIVE MAP',
            subpanels: [
              {
                title: 'Kit Volume & Output Patch',
                items: [{ id: 'ctrl-kit-common' }],
              },
              {
                title: 'Mapped Keys',
                items: [
                  {
                    kind: 'html',
                    html: `<div class="keymap-bar" style="margin-bottom:6px;">
                      <span id="kit-active-count" class="module-note" style="margin:0;">0 / 88 active</span>
                      <div class="seg-group">
                        <button type="button" id="kit-btn-filter-active" class="seg-btn active">Active</button>
                        <button type="button" id="kit-btn-filter-all" class="seg-btn">All 88</button>
                      </div>
                    </div>
                    <div class="keymap-table-wrap">
                      <table class="keymap-table">
                        <thead>
                          <tr><th>Key</th><th>Single</th><th>Pitch</th><th>Tune</th><th>Lvl</th><th>Sub</th></tr>
                        </thead>
                        <tbody id="kit-key-table-body"></tbody>
                      </table>
                    </div>`,
                  },
                ],
              },
            ],
          },
          {
            role: 'amp',
            span: true,
            titleId: 'mod-kit-out-title',
            title: 'OUTPUT PATCH — SUBMIX A–H ROUTING (PAN / INDIVIDUAL OUTS I1–I6)',
            tag: 'LIVE 10H P62 · 18B 20H',
            html: `<div class="subpanel subpanel-span">
              <div class="keymap-bar">
                <span id="kit-out-patch-label" class="keymap-selected-badge">OUTPUT PATCH 1</span>
                <div class="keymap-bar-group">
                  <button type="button" id="kit-btn-fetch-out" class="btn btn-mini btn-secondary" title="Fetch this Output Patch (1–16) from XD-5">Fetch Out</button>
                  <button type="button" id="kit-btn-store-out" class="btn btn-mini btn-primary" title="Store this Output Patch (18B 20H) to XD-5">Store Out</button>
                </div>
              </div>
              <div id="kit-out-strip" class="submix-grid"></div>
            </div>`,
          },
        ],
      },
    },

    bankStore: {
      module: kitBankStoreMod,
      getSlotKeys: () => Array.from({ length: KIT_GROUP_SIZE }, (_, i) => i),
      getSlot: (bank, key) => bank.slots[key],
      setSlot: (bank, key, slotObj) => {
        bank.slots[key] = slotObj;
      },
      makeBlankSlot: () => createEmptyKitSlot(),
      getSlotPatch: (slot) => slot.patch,
      setSlotPatch: (slot, patch) => {
        slot.patch = patch;
      },
      getSyxExportInfo: (bank, bytes) => {
        const count = bytes.length / KIT_SYSEX_LENGTH;
        const filename = `${sanitizeFilename(bank.name || 'xd5-kits').replace(/\.json$/i, '')}.syx`;
        return {
          filename,
          statusMessage: `Exported ${filename} (${count} Kits, ${bytes.length} bytes)`,
        };
      },
    },

    addressing: {
      getRangeInfo: () => ({ id: 0, label: 'Kits K01–K15', shortLabel: '1-15' }),
      getSlotMeta: (_bank, key) => {
        const code = formatKitCode(key);
        return {
          code,
          numText: code,
          archiveNumText: code,
          addr: { slotIndex: key, code },
        };
      },
      isWritableOrigin: isWritableKitOrigin,
      originToGroupSlotKey: (_bank, origin) =>
        isWritableKitOrigin(origin) ? origin.slotIndex : null,
      originToAddress: (origin) => ({ slotIndex: origin.slotIndex }),
      addressToGroupSlotKey: (_bank, addr) =>
        addr.slotIndex >= 0 && addr.slotIndex < KIT_GROUP_SIZE ? addr.slotIndex : null,
      formatOriginCode: (origin) => formatKitCode(origin.slotIndex),
      addressToOrigin: (addr, name) => {
        const code = formatKitCode(addr.slotIndex);
        return {
          kind: 'ram',
          slotIndex: addr.slotIndex,
          label: name ? `${code} · ${name}` : code,
        };
      },
      makeNonRamOrigin: (kind, label) => ({ kind, slotIndex: null, label }),
      formatOriginLed: (origin) => {
        if (origin?.kind === 'ram' && typeof origin.slotIndex === 'number') {
          return { digits: formatKitCode(origin.slotIndex), badge: 'KIT', badgeClass: 'ram' };
        }
        if (origin?.kind === 'scratch') {
          return { digits: 'K16', badge: 'SCR', badgeClass: 'scratch' };
        }
        return { digits: 'K16', badge: 'SCR', badgeClass: 'scratch' };
      },
      getDefaultInitialOrigin: (bank) => {
        const firstPop = bank.slots.findIndex((s) => s && !s.empty);
        if (firstPop >= 0) {
          return {
            patch: cloneKit(bank.slots[firstPop].patch),
            origin: { kind: 'ram', slotIndex: firstPop, label: formatKitCode(firstPop) },
          };
        }
        return {
          patch: createInitKit('std'),
          origin: { kind: 'init', slotIndex: null, label: 'Init Kit' },
        };
      },
    },

    patch: {
      separateName: false,
      createDefault: () => createInitKit('std'),
      clone: cloneKit,
      getName: (kit) => kit.name || '',
      setName: (kit, name) => {
        kit.name = String(name ?? '').slice(0, 10);
        writeNameToBytes(kit.bytes, kit.name);
        kit.bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(kit.bytes);
      },
      isModified: (a, b) => {
        if (!a?.bytes || !b?.bytes) return false;
        if ((a.name || '').trimEnd() !== (b.name || '').trimEnd()) return true;
        for (let i = 0; i < RAW_KIT_BYTES - 1; i++) {
          if (a.bytes[i] !== b.bytes[i]) return true;
        }
        return false;
      },
      encodePreviewSyx: (kit) => {
        const bytes = encodeKitSysEx(kit, KIT_SCRATCH_SLOT, { channel: getActiveChannel() });
        const ck = computeKitChecksum(kit.bytes);
        return {
          bytes,
          byteCountText: `${bytes.length} bytes`,
          checksumText: `${toHex([ck])}H`,
        };
      },
      encodeSingleSyx: (kit, origin, name) => {
        const slotIdx = isWritableKitOrigin(origin) ? origin.slotIndex : 0;
        const copy = cloneKit(kit);
        copy.name = name || copy.name || 'XD5 Kit';
        const bytes = encodeKitSysEx(copy, slotIdx, { channel: getActiveChannel() });
        const filename = `${sanitizeFilename(copy.name)}.syx`;
        return { bytes, filename, statusMsg: `Exported ${filename} (462 bytes)` };
      },
      onSingleSyxImported: (decoded, fileName) => {
        const kit = cloneKit(decoded.kit || decoded.patch);
        const label = `Import ${fileName.replace(/\.syx$/i, '').slice(0, 18)}`;
        return {
          patch: kit,
          origin: { kind: 'import', slotIndex: null, label },
          statusMsg: `Imported Kit "${kit.name || fileName}" into Scratch`,
        };
      },
    },

    params: {
      list: KIT_COMMON_PARAMETERS,
      getId: (p) => p.key,
      getDomId: (p) => `kit-ctrl-${p.key}`,
      getContainer: () => document.getElementById('ctrl-kit-common'),
      getBadgeText: (p) => `P${p.paramNo}`,
      getCompactBadgeText: (p) => `P${p.paramNo}`,
      getTooltip: (p) => `P${p.paramNo} · ${p.name} — ${p.description}`,
      formatValue: (p, val) => (p.options ? p.options[val] ?? String(val) : String(val)),
      getDefaultValue: (p, defKit) => defKit.bytes[p.byte] & 0x7f,
      getValue: (kit, key) => {
        const p = KIT_COMMON_BY_KEY.get(key);
        return p ? kit.bytes[p.byte] & 0x7f : 0;
      },
      setValue: (kit, key, val) => {
        const p = KIT_COMMON_BY_KEY.get(key);
        if (!p) return { value: 0, changed: false };
        const clamped = Math.max(p.min, Math.min(p.max, Math.round(Number(val) || 0)));
        const prev = kit.bytes[p.byte] & 0x7f;
        kit.bytes[p.byte] = clamped;
        kit.bytes[RAW_KIT_BYTES - 1] = computeKitChecksum(kit.bytes);
        return { value: clamped, changed: prev !== clamped };
      },
    },

    initTemplates: [
      {
        buttonId: 'btn-init-kit-std',
        buttonLabel: 'Init Kit',
        label: 'Init Kit',
        title: 'Load a GM-style starter Drum Kit mapping (MIDI 35–60) into Kit Scratch',
        create: () => createInitKit('std'),
      },
      {
        buttonId: 'btn-init-kit-blank',
        buttonLabel: 'Blank Kit',
        label: 'Blank Kit',
        title: 'Load a minimal Blank Kit (only C1 Kick active) into Kit Scratch',
        create: () => createInitKit('blank'),
      },
    ],

    randomize: () => {
      const kit = createInitKit('blank');
      kit.name = 'Rnd Kit';
      writeNameToBytes(kit.bytes, kit.name);
      const rand = (lo, hi) => lo + Math.floor(Math.random() * (hi - lo + 1));
      for (let midi = 35; midi <= 59; midi++) {
        const idx = midi - KIT_FIRST_MIDI_NOTE;
        setKitKeyField(kit, idx, 'single', rand(0, 31));
        setKitKeyField(kit, idx, 'pitch', rand(52, 68));
        setKitKeyField(kit, idx, 'tune', rand(42, 58));
        setKitKeyField(kit, idx, 'level', rand(78, 100));
        setKitKeyField(kit, idx, 'submix', rand(0, 7));
      }
      return {
        patch: kit,
        originLabel: 'Random Kit',
        statusMsg: 'Generated random 25-key drum kit into Scratch',
      };
    },

    midi: {
      editThrottleMs: 28,
      groupStoreDelayMs: 220,
      groupFetchTimeoutMs: 2400,
      groupFetchDelayMs: 120,
      groupFetchRetries: 2,
      groupFetchRetryDelayMs: 240,

      sendLiveScratch: (ctx, kit, { label = 'Kit Scratch', quiet = false } = {}) => {
        if (!ctx.state.midiOut) return false;
        const ch = getActiveChannel();
        const frame = encodeKitSysEx(kit, KIT_SCRATCH_SLOT, { channel: ch });
        const ok1 = ctx.sendRawMidi(frame, quiet ? null : `20H Kit Scratch (K16) — ${label || kit.name || 'Kit'}`);
        if (quiet && ok1) ctx.logMidi('tx', `20H K16 Kit Scratch (${label})`, frame);
        const ok2 = ctx.sendRawMidi(
          encodeKitProgramChange(ch, KIT_SCRATCH_SLOT),
          quiet ? null : `Program Change -> Kit K16 Scratch (PC 79)`
        );
        return ok1 && ok2;
      },

      onLiveParamEdit: (ctx, key, value, { isFinal }) => {
        const p = KIT_COMMON_BY_KEY.get(key);
        if (!p) return;
        const ch = getActiveChannel();
        ctx.scheduleLiveEdit(
          `kit-common:${key}`,
          () => encodeKitParamSysEx(ch, p.paramNo, 0, value),
          `10H P${p.paramNo} ${p.name} = ${p.options ? p.options[value] : value}`,
          String(value),
          isFinal
        );
      },

      storeSlotToHardware: (ctx, addr, hwPatch, { name, isEmpty, isGroupStore } = {}) => {
        if (!ctx.state.midiOut) return false;
        const ch = getActiveChannel();
        const frame = encodeKitSysEx(hwPatch, addr.slotIndex, { channel: ch });
        const code = formatKitCode(addr.slotIndex);
        const prefix = isGroupStore ? 'Group Store 20H ->' : 'Store 20H ->';
        const ok = ctx.sendRawMidi(
          frame,
          `${prefix} Kit ${code} ${isEmpty ? '(empty/Init)' : `"${name || hwPatch.name || 'Kit'}"`}`
        );
        if (ok && !isGroupStore) {
          ctx.sendRawMidi(
            encodeKitProgramChange(ch, addr.slotIndex),
            `Program Change -> Kit ${code} (PC ${64 + addr.slotIndex})`
          );
        }
        return ok;
      },

      selectOnSynth: (ctx, target) => {
        const ch = getActiveChannel();
        ctx.sendRawMidi(
          encodeKitProgramChange(ch, target.slotIndex),
          `Select Kit ${target.label} (PC ${64 + target.slotIndex})`
        );
        ctx.setActionStatus(`Selected Kit ${target.label} on XD-5 (Scratch unchanged)`, 'ok');
      },

      requestSingleFetch: (ctx, target) => {
        if (!ctx.ensureMidiOut()) return;
        if (!ctx.state.midiIn) {
          ctx.setActionStatus('Select a From Synth port (XD-5 MIDI OUT) to Fetch', 'error');
          return;
        }
        const req = encodeRequestKit(target.slotIndex, { channel: getActiveChannel() });
        ctx.sendRawMidi(req, `00H Request Kit ${target.label}`);
        ctx.setActionStatus(`Waiting for Kit ${target.label} from XD-5…`);
        ctx.startPendingFetchTimer(`Kit ${target.label}`, 2600);
      },

      requestGroupSlot: (ctx, addr) => {
        const code = addr.code || formatKitCode(addr.slotIndex);
        const req = encodeRequestKit(addr.slotIndex, { channel: getActiveChannel() });
        ctx.sendRawMidi(req, `Group Fetch Req Kit ${code}`);
      },

      matchGroupFetchReply: (decoded, addr) =>
        Boolean(decoded && decoded.kitIndex === addr.slotIndex),

      extractFetchedSlot: (decoded, addr) => ({
        empty: false,
        patch: decoded.kit,
        name: decoded.kit.name || formatKitCode(addr.slotIndex),
      }),

      onMidiMessage: (ctx, event) => {
        const data = event?.data;
        if (!data || data.length === 0 || data[0] >= 0xf8) return false;
        if (data[0] === 0xf0) {
          const ack = decodeWriteStatusSysEx(data);
          if (ack) {
            ctx.logMidi(ack.kind === 'ok' ? 'rx' : 'err', `XD-5 ${ack.message}`, data);
            if (ack.kind === 'protect' || ack.kind === 'error' || ack.kind === 'nocard') {
              ctx.setActionStatus(ack.message, 'error');
            }
            return true;
          }

          const outDecoded = decodeOutputPatchSysEx(data);
          if (outDecoded) {
            outputPatches[outDecoded.outIndex] = outDecoded.outputPatch;
            syncOutputStrip(ctx.displayedPatch());
            ctx.logMidi('rx', `Received 20H Output Patch ${outDecoded.outIndex + 1} (18B)`, data);
            ctx.setActionStatus(
              `Fetched Output Patch ${outDecoded.outIndex + 1}`,
              outDecoded.checksumOk ? 'ok' : 'error'
            );
            return true;
          }

          const kitDecoded = decodeKitSysEx(data);
          if (kitDecoded) {
            const code = formatKitCode(kitDecoded.kitIndex);
            ctx.logMidi(
              'rx',
              `Received 20H Kit ${code} "${kitDecoded.kit.name}"${kitDecoded.checksumOk ? '' : ' [BAD CHECKSUM]'}`,
              data
            );
            if (ctx.resolveGroupFetch(kitDecoded)) return true;
            const isScratch = kitDecoded.kitIndex === KIT_SCRATCH_SLOT;
            const origin = isScratch
              ? { kind: 'scratch', slotIndex: null, label: `Fetched K16${kitDecoded.kit.name ? ' · ' + kitDecoded.kit.name : ''}` }
              : { kind: 'ram', slotIndex: kitDecoded.kitIndex, label: `${code}${kitDecoded.kit.name ? ' · ' + kitDecoded.kit.name : ''}` };
            ctx.handleFetchedPatch({
              patch: kitDecoded.kit,
              origin,
              isLiveSlot: isScratch,
              checksumOk: kitDecoded.checksumOk,
              statusMsg: `Fetched Kit ${code} "${kitDecoded.kit.name || 'Untitled'}"`,
            });
            return true;
          }

          ctx.logMidi('rx', `SysEx (${data.length} bytes)`, data);
          return false;
        }
        return false;
      },
    },

    dialogs: {
      populateStaticSelects: (ctx, el) => {
        dom.storeSlotSelect = ctx.byId('store-slot-select');
        dom.fetchPresetSelect = ctx.byId('fetch-preset-select');
        if (dom.storeSlotSelect) {
          dom.storeSlotSelect.innerHTML = '';
          for (let i = 0; i < KIT_GROUP_SIZE; i++) {
            const opt = document.createElement('option');
            opt.value = String(i);
            opt.textContent = formatKitCode(i);
            dom.storeSlotSelect.appendChild(opt);
          }
        }
        if (dom.fetchPresetSelect) {
          dom.fetchPresetSelect.innerHTML = '';
          for (let i = 0; i < TOTAL_KITS; i++) {
            const opt = document.createElement('option');
            opt.value = String(i);
            opt.textContent = i === KIT_SCRATCH_SLOT ? `${formatKitCode(i)} (Scratch)` : formatKitCode(i);
            dom.fetchPresetSelect.appendChild(opt);
          }
        }
      },
      prepareStoreDialog: (ctx) => {
        const idx = isWritableKitOrigin(ctx.state.origin) ? ctx.state.origin.slotIndex : 0;
        if (dom.storeSlotSelect) dom.storeSlotSelect.value = String(idx);
      },
      readStoreDialogTarget: () => {
        const idx = Math.max(0, Math.min(KIT_GROUP_SIZE - 1, Number(dom.storeSlotSelect?.value) || 0));
        return { addr: { slotIndex: idx } };
      },
      prepareFetchDialog: (ctx) => {
        const idx = isWritableKitOrigin(ctx.state.origin) ? ctx.state.origin.slotIndex : 0;
        if (dom.fetchPresetSelect) dom.fetchPresetSelect.value = String(idx);
      },
      readFetchDialogTarget: () => {
        const idx = Math.max(0, Math.min(TOTAL_KITS - 1, Number(dom.fetchPresetSelect?.value) || 0));
        return { slotIndex: idx, label: formatKitCode(idx) };
      },
    },

    ui: {
      buildCustomControls: (ctx) => {
        kitCtx = ctx;
        buildPianoStrip();
        buildKeyInspector();
        buildOutputStrip();
        bindKitDom(ctx);
      },
      syncCustomControls: (ctx, active) => {
        syncKitCustomUi(ctx, active);
      },
      onNotePlayed: (ctx, note, vel) => {
        const keyIndex = note - KIT_FIRST_MIDI_NOTE;
        if (keyIndex < 0 || keyIndex >= KIT_KEYS) return;
        highlightKeyPlaying(keyIndex, vel > 0);
        if (vel > 0 && followPlayedKey && keyIndex !== selectedKey) {
          selectedKey = keyIndex;
          syncKitCustomUi(ctx, ctx.displayedPatch());
        }
      },
      hasActiveNotes: () => pointerHeldKey !== null || auditionBtnHeldKey !== null,
      onModeLeave: () => {
        endPointerGliss();
        releaseAuditionBtnNote();
      },
      onModeEnter: (ctx) => {
        syncKitCustomUi(ctx, ctx.displayedPatch());
        if (ctx.state.midiOut) {
          const ch = getActiveChannel();
          const targetIdx =
            isWritableKitOrigin(ctx.state.origin) && !ctx.state.scratchDirty
              ? ctx.state.origin.slotIndex
              : KIT_SCRATCH_SLOT;
          ctx.sendRawMidi(
            encodeKitProgramChange(ch, targetIdx),
            `Switch XD-5 to Kit ${formatKitCode(targetIdx)} (PC ${64 + targetIdx})`
          );
        }
      },
    },
  };
}
