// Full DOM-mocked boot() + Follow Knobs test for Pro800/app.js
const root = '.';
const elementsById = new Map();
const containers = new Map();

function makeEl(tag, id = '') {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const children = [];
  const styleProps = {};
  const node = {
    tagName: tag.toUpperCase(),
    id,
    value: '',
    checked: false,
    disabled: false,
    textContent: '',
    _innerHTML: '',
    get innerHTML() { return node._innerHTML; },
    set innerHTML(v) {
      node._innerHTML = String(v);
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
    addEventListener(ev, fn) {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener(ev, fn) {
      if (listeners[ev]) listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent(ev) {
      for (const fn of listeners[ev.type] || []) fn(ev);
    },
    querySelector(sel) {
      if (sel === '.status-text') return makeEl('span');
      if (sel.startsWith('[data-role=') || sel.startsWith('[data-action=')) return makeEl('button');
      return null;
    },
    querySelectorAll() { return []; },
    showModal() { node.open = true; },
    close() { node.open = false; },
    focus() {},
    blur() {},
    select() {},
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
  for (const m of srcHtml.matchAll(/data-section="([^"]+)"\s+data-group="([^"]+)"/g)) {
    const key = `${m[1]}::${m[2]}`;
    containers.set(key, makeEl('div'));
  }
}

const html = read(`${root}/Pro800/index.html`);
registerHtml(html);

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.performance = { now: () => Date.now() };
const rafQueue = [];
globalThis.requestAnimationFrame = (fn) => {
  rafQueue.push(fn);
  return rafQueue.length;
};
globalThis.setTimeout = () => 1;
globalThis.clearTimeout = () => {};

const sentMidi = [];
let midiInPort = { id: 'in-1', name: 'PRO-800', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'PRO-800',
  send(bytes) { sentMidi.push(Array.from(bytes)); },
};

globalThis.window = {
  name: '',
  addEventListener() {},
};
globalThis.document = {
  body: makeEl('body'),
  activeElement: null,
  hidden: false,
  getElementById(id) { return elementsById.get(id) || null; },
  createElement(tag) { return makeEl(tag); },
  querySelector(sel) {
    const m = sel.match(/\[data-section="([^"]+)"\]\[data-group="([^"]+)"\]/);
    if (m) return containers.get(`${m[1]}::${m[2]}`) || null;
    if (sel === 'label[for="chk-kbd-play"]') return makeEl('label');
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

await import('../Pro800/app.js');

await Promise.resolve();
await Promise.resolve();
await Promise.resolve();

let totalControls = 0;
for (const [, c] of containers) totalControls += c.children.length;

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');

if (totalControls !== 64) throw new Error(`Expected 64 rendered controls, got ${totalControls}`);
if (slotList.children.length !== 20) throw new Error(`Expected 20 sidebar slots, got ${slotList.children.length}`);
if (ramSelect.children.length !== 20) throw new Error(`Expected 20 RAM groups, got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 00 20 32 00 01 24 00 78 0F 03')) {
  throw new Error(`Unexpected SysEx preview header: ${sysexPreview.textContent.slice(0, 40)}`);
}

// Verify Follow Knobs: incoming CC 15 (VCF Cutoff MSB=64) scales 7-bit cleanly & never echoes back!
const sentBefore = sentMidi.length;
midiInPort.onmidimessage({ data: new Uint8Array([0xB0, 15, 64]) });
while (rafQueue.length) rafQueue.shift()();
const cutoffInput = elementsById.get('param-vcfCutoff');
const expectedMsbOnly = Math.round((64 * 16383) / 127);
if (Number(cutoffInput.value) !== expectedMsbOnly) {
  throw new Error(`Follow Knobs 7-bit MSB expected ${expectedMsbOnly}, got ${cutoffInput.value}`);
}
// Incoming Pro-800 11-bit LSB (CC 87=32) applies (u16 & 0xF000) | (32 << 5) -> 0x8400 -> 8448
midiInPort.onmidimessage({ data: new Uint8Array([0xB0, 87, 32]) });
while (rafQueue.length) rafQueue.shift()();

if (sentMidi.length !== sentBefore) {
  throw new Error('Follow Knobs echoed MIDI back out!');
}
if (Number(cutoffInput.value) !== 8448) {
  throw new Error(`Follow Knobs 11-bit LSB expected 8448, got ${cutoffInput.value}`);
}

// Verify CC 80 Subdivision guard: standalone CC 80 without recent CC 8 must NOT alter Osc A Freq
const freqABefore = elementsById.get('param-freqA').value;
midiInPort.onmidimessage({ data: new Uint8Array([0xB0, 80, 0x06]) });
while (rafQueue.length) rafQueue.shift()();
if (elementsById.get('param-freqA').value !== freqABefore) {
  throw new Error('Standalone CC 80 altered Osc A Freq!');
}

// Verify Firmware 1.4.6 version response handling
midiInPort.onmidimessage({ data: new Uint8Array([0xF0, 0x00, 0x20, 0x32, 0x00, 0x01, 0x24, 0x00, 0x09, 0x00, 0x01, 0x04, 0x06, 0xF7]) });
if (elementsById.get('fw-label').textContent !== 'FW 1.4.6') {
  throw new Error(`Expected FW 1.4.6 label, got ${elementsById.get('fw-label').textContent}`);
}

// Verify Follow Knobs toggle persists in localStorage
const chkFollow = elementsById.get('chk-follow-knobs');
chkFollow.checked = false;
chkFollow.dispatchEvent({ type: 'change' });
const savedPrefs = JSON.parse(storage.get('behringer-pro800-editor-prefs-v1'));
if (savedPrefs.followKnobs !== false) {
  throw new Error('followKnobs pref was not persisted!');
}

// Verify unified filename bar & two-column Option C dot matrix
const docDot = elementsById.get('bank-doc-dot');
const nameInput = elementsById.get('bank-name-input');
const synthStrip = elementsById.get('bank-synth-strip-text');
if (!docDot || !docDot.classList.contains('dirty')) {
  throw new Error('Expected dirty big doc-dot on unlinked group');
}
if (!nameInput || nameInput.value !== 'pro800-a00-a19.json' || !nameInput.classList.contains('unlinked')) {
  throw new Error(`Expected unlinked pro800-a00-a19.json filename, got "${nameInput?.value}" (${nameInput?.className})`);
}
if (synthStrip.textContent !== '3 not in synth') {
  throw new Error(`Expected "3 not in synth" strip text, got "${synthStrip.textContent}"`);
}

// Verify clickable red Synth dot stores single slot to Pro-800
const row0 = slotList.children[0];
const meta0 = row0.children[2];
const dotsWrap0 = meta0.children[1];
const synthDotBtn0 = dotsWrap0.children[1];
const sentBeforeSingle = sentMidi.length;
synthDotBtn0.dispatchEvent({ type: 'click', stopPropagation() {} });
if (sentMidi.length !== sentBeforeSingle + 1 || sentMidi[sentMidi.length - 1].length !== 210) {
  throw new Error(`Expected 1 single-slot 210B SysEx store, got ${sentMidi.length - sentBeforeSingle} messages`);
}
if (elementsById.get('bank-synth-strip-text').textContent !== '2 of 3 not in synth') {
  throw new Error(`Expected "2 of 3 not in synth" after single store, got "${elementsById.get('bank-synth-strip-text').textContent}"`);
}

print(`PRO-800 BOOT & FOLLOW-KNOBS PASSED: totalControls=${totalControls}, sidebarSlots=${slotList.children.length}, ramGroups=${ramSelect.children.length}, chOpts=${chSelect.children.length}`);
