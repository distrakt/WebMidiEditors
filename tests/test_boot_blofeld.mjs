// Full DOM-mocked boot(), Follow Knobs (SNDP) & Compare A/B test for Blofeld/app.js
const root = '.';
const elementsById = new Map();

function makeEl(tag, id = '') {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const children = [];
  const styleProps = {};
  let _innerHTML = '';
  const node = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    checked: false,
    disabled: false,
    textContent: '',
    get innerHTML() { return _innerHTML; },
    set innerHTML(v) {
      _innerHTML = String(v);
      if (v === '') children.length = 0;
      else if (node.id === 'editor-root' && typeof v === 'string' && v.includes('<')) {
        registerHtml(v);
      }
    },
    title: '',
    type: '',
    min: '',
    max: '',
    step: '',
    role: '',
    draggable: false,
    open: false,
    dataset: {},
    children,
    style: {
      setProperty(k, v) { styleProps[k] = v; },
      width: '',
    },
    classList: {
      add(...c) { c.forEach((x) => classes.add(x)); },
      remove(...c) { c.forEach((x) => classes.delete(x)); },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c); else classes.add(c);
        } else if (force) classes.add(c); else classes.delete(c);
      },
      contains(c) { return classes.has(c); },
    },
    set className(v) {
      classes.clear();
      String(v).split(/\s+/).filter(Boolean).forEach((c) => classes.add(c));
    },
    get className() { return Array.from(classes).join(' '); },
    appendChild(child) {
      children.push(child);
      if (child.id) elementsById.set(child.id, child);
      return child;
    },
    append(...items) { items.forEach((c) => node.appendChild(c)); },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
    },
    get lastElementChild() { return children[children.length - 1] || makeEl('span'); },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
    removeEventListener(ev, fn) {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent(ev) { for (const fn of listeners[ev.type] || []) fn(ev); },
    querySelector(sel) {
      if (sel === '.status-text') return makeEl('span');
      if (sel === '.param-num') return makeEl('span');
      if (sel.startsWith('[data-role=') || sel.startsWith('[data-action=')) return makeEl('button');
      return null;
    },
    querySelectorAll() { return []; },
    showModal() { node.open = true; },
    close() { node.open = false; },
    focus() {},
    blur() {},
    select() {},
    scrollIntoView() {},
    click() {},
    replaceWith() {},
    _listeners: listeners,
  };
  if (id) elementsById.set(id, node);
  return node;
}

function registerHtml(srcHtml) {
  for (const m of srcHtml.matchAll(/<([a-zA-Z0-9-]+)[^>]*\bid="([^"]+)"/g)) {
    makeEl(m[1], m[2]);
  }
}

const html = read(`${root}/Blofeld/index.html`);
registerHtml(html);

const containerIds = [
  'ctrl-osc1', 'ctrl-osc2', 'ctrl-lfo1', 'ctrl-mod',
  'ctrl-filter1', 'ctrl-env1', 'ctrl-env2', 'ctrl-amp',
  'ctrl-fx1-head', 'ctrl-fx1-params', 'ctrl-fx2-head', 'ctrl-fx2-params',
  'ctrl-dd-osc1', 'ctrl-dd-osc2', 'ctrl-dd-osc3', 'ctrl-dd-mix',
  'ctrl-dd-filter1', 'ctrl-dd-filter2', 'ctrl-dd-routing',
  'ctrl-dd-lfo1', 'ctrl-dd-lfo2', 'ctrl-dd-lfo3',
  'ctrl-dd-env1', 'ctrl-dd-env2', 'ctrl-dd-env3', 'ctrl-dd-env4',
  'ctrl-dd-arp',
];

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.performance = { now: () => Date.now() };
globalThis.setTimeout = () => 1;
globalThis.clearTimeout = () => {};

const sentMidi = [];
let midiInPort = { id: 'in-1', name: 'Blofeld', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'Blofeld',
  send(bytes) { sentMidi.push(Array.from(bytes)); },
};

globalThis.window = { name: '', addEventListener() {} };
globalThis.document = {
  body: makeEl('body'),
  activeElement: null,
  hidden: false,
  getElementById(id) { return elementsById.get(id) || null; },
  createElement(tag) { return makeEl(tag); },
  querySelector(sel) {
    if (sel.includes('chk-kbd-play')) return makeEl('label');
    return null;
  },
  querySelectorAll() { return []; },
  addEventListener() {},
};
globalThis.navigator = {
  requestMIDIAccess: async () => ({
    inputs: new Map([[midiInPort.id, midiInPort]]),
    outputs: new Map([[midiOutPort.id, midiOutPort]]),
    onstatechange: null,
  }),
};

await import('../Blofeld/app.js');

await Promise.resolve();
await Promise.resolve();
await Promise.resolve();

let totalControls = 0;
for (const cid of containerIds) {
  totalControls += (elementsById.get(cid)?.children?.length || 0);
}

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');

if (totalControls !== 204) throw new Error(`Expected 204 rendered rows (208 params incl. 4 inline toggles), got ${totalControls}`);
const glideBtn = elementsById.get('param-oscglide');
if (!glideBtn || !glideBtn.classList.contains('inline-toggle-btn')) {
  throw new Error('Expected inline Glide toggle button #param-oscglide');
}
const lfo1ClkBtn = elementsById.get('param-lfo1clocked');
if (!lfo1ClkBtn || !lfo1ClkBtn.classList.contains('inline-toggle-btn')) {
  throw new Error('Expected inline LFO 1 Clocked toggle button #param-lfo1clocked');
}
if (elementsById.get('mod-matrix-rows').children.length !== 16) {
  throw new Error('Expected 16 Mod Matrix rows');
}
if (elementsById.get('modifier-grid').children.length !== 4) {
  throw new Error('Expected 4 Modifier cards');
}
if (elementsById.get('arp-step-rows').children.length !== 16) {
  throw new Error('Expected 16 Arp Step rows');
}
for (const pid of ['pills-osc1', 'pills-osc2', 'pills-env2', 'pills-lfo1', 'pills-filter1', 'pills-env1']) {
  if (elementsById.get(pid).children.length !== 0) {
    throw new Error(`Expected 0 pills in ${pid} on Init Saw, got ${elementsById.get(pid).children.length}`);
  }
}
const ctrlAmp = elementsById.get('ctrl-amp');
const unisonoDetuneRow = ctrlAmp.children[ctrlAmp.children.length - 1];
if (!unisonoDetuneRow.classList.contains('hidden')) {
  throw new Error('Unisono Detune should be hidden when Unisono = Off');
}
if (slotList.children.length !== 16) throw new Error(`Expected 16 sidebar slots, got ${slotList.children.length}`);
if (!slotList.children[0].classList.contains('bank-slot-row') || !slotList.children[0].classList.contains('active')) {
  throw new Error(`Expected sidebar slot 0 to have classes bank-slot-row + active, got "${slotList.children[0].className}"`);
}
const docDot = elementsById.get('bank-doc-dot');
if (!docDot.classList.contains('doc-dot') || !docDot.classList.contains('dirty')) {
  throw new Error(`Expected big doc-dot dirty on unsaved group, got "${docDot.className}"`);
}
const synthStrip = elementsById.get('bank-synth-strip');
const synthStripText = elementsById.get('bank-synth-strip-text');
if (!synthStrip.classList.contains('differs') || synthStripText.textContent !== '3 not in synth') {
  throw new Error(`Expected synth strip "3 not in synth" differs, got "${synthStrip.className}" / "${synthStripText.textContent}"`);
}
if (ramSelect.children.length !== 64) throw new Error(`Expected 64 RAM groups, got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 3E 13 7F 10 7F 00')) {
  throw new Error(`Unexpected SysEx preview header: ${sysexPreview.textContent.slice(0, 30)}`);
}

// Verify Follow Knobs via incoming 10-byte SNDP (Filter 1 Cutoff byte 78 = 42, no MIDI echo back!)
const sentBefore = sentMidi.length;
midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x00, 78, 42, 0xF7]),
});
const cutoffSlider = elementsById.get('param-filter1cutoff');
if (Number(cutoffSlider.value) !== 42) {
  throw new Error(`Follow Knobs expected Filter 1 Cutoff = 42, got ${cutoffSlider.value}`);
}
if (sentMidi.length !== sentBefore) {
  throw new Error('Follow Knobs echoed MIDI back out');
}

const getSlotDots = (rowIdx) => {
  const dotsWrap = slotList.children[rowIdx].children[2].children[1];
  return {
    compBtn: dotsWrap.children[0],
    compDot: dotsWrap.children[0].children[0],
    synthBtn: dotsWrap.children[1],
    synthDot: dotsWrap.children[1].children[0],
  };
};
const d0Dirty = getSlotDots(0);
if (!d0Dirty.compDot.classList.contains('needs-action') || !d0Dirty.synthDot.classList.contains('needs-action')) {
  throw new Error(`Expected both slot 0 dots red (needs-action) after edit, got "${d0Dirty.compDot.className}" / "${d0Dirty.synthDot.className}"`);
}
const d1Init = getSlotDots(1);
if (!d1Init.compDot.classList.contains('disk-unsaved') || !d1Init.synthDot.classList.contains('needs-action')) {
  throw new Error(`Expected slot 1 disk-unsaved + needs-action, got "${d1Init.compDot.className}" / "${d1Init.synthDot.className}"`);
}
const sentBeforeSlot1 = sentMidi.length;
d1Init.synthBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
const d1AfterSynth = getSlotDots(1);
if (!d1AfterSynth.synthDot.classList.contains('synced') || !d1AfterSynth.compDot.classList.contains('disk-unsaved')) {
  throw new Error(`Expected slot 1 synced on right & disk-unsaved on left after clicking Synth dot, got "${d1AfterSynth.compDot.className}" / "${d1AfterSynth.synthDot.className}"`);
}
if (sentMidi.length !== sentBeforeSlot1 + 1 || sentMidi[sentBeforeSlot1].length !== 392) {
  throw new Error('Clicking red Synth dot should transmit one 392B SNDD');
}
if (synthStripText.textContent !== '2 of 3 not in synth') {
  throw new Error(`Expected synth strip "2 of 3 not in synth", got "${synthStripText.textContent}"`);
}

// Verify dynamic FX 2 visibility
const fx2Container = elementsById.get('ctrl-fx2-params');
const fx2BypassNote = elementsById.get('fx2-bypass-note');
const countVisible = (c) => c.children.filter((ch) => !ch.classList.contains('hidden')).length;
if (countVisible(fx2Container) !== 0 || fx2BypassNote.classList.contains('hidden')) {
  throw new Error(`Expected FX2 bypassed on Init Saw (visible=${countVisible(fx2Container)}, noteHidden=${fx2BypassNote.classList.contains('hidden')})`);
}

midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x01, 16, 8, 0xF7]),
});
if (countVisible(fx2Container) !== 7 || !fx2BypassNote.classList.contains('hidden')) {
  throw new Error(`Expected 7 visible FX2 Reverb controls, got ${countVisible(fx2Container)}`);
}

midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x01, 16, 7, 0xF7]),
});
if (countVisible(fx2Container) !== 5) {
  throw new Error(`Expected 5 visible FX2 Clk Delay controls, got ${countVisible(fx2Container)}`);
}

midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x00, 58, 0x10, 0xF7]),
});
if (unisonoDetuneRow.classList.contains('hidden')) {
  throw new Error('Unisono Detune should become visible when Unisono = Dual');
}

midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x00, 97, 1, 0xF7]),
});
midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x00, 117, 1, 0xF7]),
});
const f1Pills = elementsById.get('pills-filter1').children.map((c) => c.textContent);
if (!f1Pills.includes('F2 ON') || !f1Pills.includes('SERIAL')) {
  throw new Error(`Expected F2 ON & SERIAL pills, got ${JSON.stringify(f1Pills)}`);
}

midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x02, 5, 1, 0xF7]),
});
midiInPort.onmidimessage({
  data: new Uint8Array([0xF0, 0x3E, 0x13, 0x00, 0x20, 0x00, 0x02, 7, 96, 0xF7]),
});
if (!elementsById.get('deep-summary-badge').textContent.includes('Mod Matrix (1)')) {
  throw new Error(`Expected Mod Matrix (1) in deep summary badge, got "${elementsById.get('deep-summary-badge').textContent}"`);
}

const btnCompare = elementsById.get('btn-compare-scratch');
if (btnCompare.disabled) throw new Error('Compare button should be enabled after edit');
btnCompare.dispatchEvent({ type: 'click' });
if (Number(cutoffSlider.value) !== 110) {
  throw new Error(`Compare Orig expected Filter 1 Cutoff = 110, got ${cutoffSlider.value}`);
}
if (countVisible(fx2Container) !== 0 || fx2BypassNote.classList.contains('hidden')) {
  throw new Error('Compare Orig should restore FX2 bypassed visibility');
}
if (elementsById.get('pills-filter1').children.length !== 0) {
  throw new Error('Compare Orig should clear non-default Filter 1 pills');
}
if (sentMidi.length !== sentBefore + 2 || sentMidi[sentMidi.length - 1].length !== 392) {
  throw new Error('Compare Orig should send 392B SNDD Edit Buffer');
}

print(`BLOFELD BOOT, FOLLOW-KNOBS, DYNAMIC FX, HERO PILLS & DEEP DIVE PASSED: renderedRows=${totalControls} (208 params + 16 Mod + 4 Modf + 16 Arp), sidebarSlots=${slotList.children.length}, ramGroups=${ramSelect.children.length}, chOpts=${chSelect.children.length}`);
