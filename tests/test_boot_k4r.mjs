// Full DOM-mocked boot(), 10H Parameter Send, 23H Mute Dump, Hero Pills & Compare A/B test for K4r/app.js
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

const html = read(`${root}/K4r/index.html`);
registerHtml(html);

const containerIds = [
  'ctrl-s1', 'ctrl-s2', 'ctrl-voice', 'ctrl-dca1', 'ctrl-dca2',
  'hdr-s1-mute', 'hdr-s2-mute', 'hdr-s3-mute', 'hdr-s4-mute',
  'ctrl-vib', 'ctrl-lfo', 'ctrl-dcf1', 'ctrl-dcf1-env',
  'ctrl-dd-s3', 'ctrl-dd-s4', 'ctrl-dd-dca3', 'ctrl-dd-dca4',
  'ctrl-dd-dcf2', 'ctrl-dd-dcf2-env',
  'ctrl-dd-s1-extra', 'ctrl-dd-s2-extra', 'ctrl-dd-s3-extra', 'ctrl-dd-s4-extra',
  'ctrl-dd-autobend', 'ctrl-dd-pres', 'ctrl-dd-dcf1-extra',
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
let midiInPort = { id: 'in-1', name: 'Kawai K4r', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'Kawai K4r',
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

await import('../K4r/app.js');

await Promise.resolve();
await Promise.resolve();
await Promise.resolve();

let totalControls = 0;
for (const cid of containerIds) {
  totalControls += (elementsById.get(cid)?.children?.length || 0);
}

// 142 parameters minus 4 inline keytrack toggles = 138 rendered controls (incl. 4 header-corner mute toggles)
if (totalControls !== 138) {
  throw new Error(`Expected 138 rendered controls (142 params incl. 4 inline toggles), got ${totalControls}`);
}

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');

if (slotList.children.length !== 16) throw new Error(`Expected 16 sidebar slots, got ${slotList.children.length}`);
if (ramSelect.children.length !== 4) throw new Error(`Expected 4 bank ranges (A–D), got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 40 00 23 00 04 00 00')) {
  throw new Error(`Unexpected K4r SysEx preview header: ${sysexPreview.textContent.slice(0, 32)}`);
}

// Verify 0 Hero Status Pills on Init Saw
for (const pid of ['pills-s1', 'pills-s2', 'pills-dca1', 'pills-dca2', 'pills-vib', 'pills-lfo', 'pills-dcf1']) {
  if (elementsById.get(pid).children.length !== 0) {
    throw new Error(`Expected 0 pills in ${pid} on Init Saw, got ${elementsById.get(pid).children.length}`);
  }
}

// Verify live 10H Parameter Send on DCF 1 Cutoff slider edit
const sentBeforeEdit = sentMidi.length;
const f1Cut = elementsById.get('param-f1cutoff');
f1Cut.value = '64';
f1Cut.dispatchEvent({ type: 'change' });
if (sentMidi.length !== sentBeforeEdit + 1) {
  throw new Error(`Expected 10H Param Send on f1cutoff edit, got ${sentMidi.length - sentBeforeEdit} msgs`);
}
const lastParamMsg = sentMidi[sentMidi.length - 1];
if (lastParamMsg.length !== 10 || lastParamMsg[3] !== 0x10 || lastParamMsg[6] !== 55 || lastParamMsg[8] !== 64) {
  throw new Error(`Unexpected 10H msg for f1cutoff=64: ${JSON.stringify(lastParamMsg)}`);
}

// Verify Init Saw dimming: S1 + DCA1 active (not dimmed), S2 + DCA2 muted (dimmed)
const spS1 = elementsById.get('subpanel-s1');
const spDca1 = elementsById.get('subpanel-dca1');
const spS2 = elementsById.get('subpanel-s2');
const spDca2 = elementsById.get('subpanel-dca2');
if (spS1.classList.contains('subpanel-muted') || spDca1.classList.contains('subpanel-muted')) {
  throw new Error('Init Saw S1 + DCA1 should NOT be dimmed');
}
if (!spS2.classList.contains('subpanel-muted') || !spDca2.classList.contains('subpanel-muted')) {
  throw new Error('Init Saw S2 + DCA2 should be dimmed when muted');
}

// Verify s14 Source Mute corner toggle unmutes S2, undims S2+DCA2, and sends 140-byte 23H Edit Buffer Dump
const s2MuteBtn = elementsById.get('param-s2mute');
if (!s2MuteBtn || !s2MuteBtn.classList.contains('subpanel-toggle-btn')) {
  throw new Error('Expected subpanel header toggle button #param-s2mute');
}
const sentBeforeMute = sentMidi.length;
s2MuteBtn.dispatchEvent({ type: 'click' });
if (sentMidi.length !== sentBeforeMute + 1) {
  throw new Error('Expected 23H Edit Buffer Dump on s2mute toggle');
}
const muteMsg = sentMidi[sentMidi.length - 1];
if (muteMsg.length !== 140 || muteMsg[3] !== 0x23 || muteMsg[8 + 14] !== 0x0c) {
  throw new Error(`Expected 140B 23H Edit Buffer Dump with s14=0x0C on S2 unmute, got len=${muteMsg.length} func=0x${muteMsg[3]?.toString(16)} s14=0x${muteMsg[8 + 14]?.toString(16)}`);
}
if (spS2.classList.contains('subpanel-muted') || spDca2.classList.contains('subpanel-muted')) {
  throw new Error('Unmuting S2 should undim S2 + DCA2');
}

// Verify Fixed Key pitch row is dimmed on Init Saw, and clicking Fixed Key toggle undims it + sends 10H param 38 = 0 + shows FIX C4 pill
const s1ExtraContainer = elementsById.get('ctrl-dd-s1-extra');
const s1FixRow = s1ExtraContainer.children[1]; // [0]=delay, [1]=fix+keytrack
if (!s1FixRow.classList.contains('param-dimmed')) {
  throw new Error('Expected S1 Fixed Key row to be dimmed when Fixed Key is OFF on Init Saw');
}
const s1KeytrackBtn = elementsById.get('param-s1keytrack');
const sentBeforeFix = sentMidi.length;
s1KeytrackBtn.dispatchEvent({ type: 'click' });
if (s1FixRow.classList.contains('param-dimmed')) {
  throw new Error('Turning Fixed Key ON should undim the S1 Fixed Key pitch row');
}
const fixMsg = sentMidi[sentBeforeFix];
if (!fixMsg || fixMsg.length !== 10 || fixMsg[3] !== 0x10 || fixMsg[6] !== 38 || fixMsg[8] !== 0) {
  throw new Error(`Expected 10H param 38 = 0 when Fixed Key turned ON, got ${JSON.stringify(fixMsg)}`);
}
const s1Pills = elementsById.get('pills-s1').children.map((c) => c.textContent);
if (!s1Pills.includes('FIX C4')) {
  throw new Error(`Expected FIX C4 pill when S1 Fixed Key ON, got ${JSON.stringify(s1Pills)}`);
}

// Verify Hero Status Pill lights up when Auto-Bend becomes active
const abTime = elementsById.get('param-abtime');
const abDep = elementsById.get('param-abdepth');
abTime.value = '30';
abTime.dispatchEvent({ type: 'change' });
abDep.value = '70';
abDep.dispatchEvent({ type: 'change' });
const vibPills = elementsById.get('pills-vib').children.map((c) => c.textContent);
if (!vibPills.includes('A.BEND')) {
  throw new Error(`Expected A.BEND pill in pills-vib, got ${JSON.stringify(vibPills)}`);
}

// Verify incoming 42H Write Protect error displays error status
midiInPort.onmidimessage({
  data: new Uint8Array([0xf0, 0x40, 0x00, 0x42, 0x00, 0x04, 0xf7]),
});
const actionStatus = elementsById.get('action-status');
if (!actionStatus.textContent.includes('Protect')) {
  throw new Error(`Expected Protect warning in action-status, got "${actionStatus.textContent}"`);
}

// Verify Compare A/B sends 140B 23H Edit Buffer and restores original values & clears pills
const sentBeforeCmp = sentMidi.length;
const btnCompare = elementsById.get('btn-compare-scratch');
btnCompare.dispatchEvent({ type: 'click' });
if (Number(f1Cut.value) !== 100) {
  throw new Error(`Compare Orig expected f1cutoff=100, got ${f1Cut.value}`);
}
if (elementsById.get('pills-vib').children.length !== 0) {
  throw new Error('Compare Orig should clear A.BEND pill');
}
if (sentMidi.length !== sentBeforeCmp + 1 || sentMidi[sentMidi.length - 1].length !== 140) {
  throw new Error('Compare Orig should send 140B 23H Edit Buffer Dump');
}

print(`K4R BOOT, 10H PARAM SEND, 23H MUTE DUMP, HERO PILLS & COMPARE PASSED: renderedRows=${totalControls} (142 params), sidebarSlots=${slotList.children.length}, bankRanges=${ramSelect.children.length}`);
