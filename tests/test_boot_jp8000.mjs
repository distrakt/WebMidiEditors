// Full DOM-mocked boot(), 2-Packet DT1 TX/RX, Dynamic OSC1 Labels, Upper/Lower Toggle,
// Follow Knobs (DT1 + MODE 2 CC), Hero Pills & Compare A/B test for JP8000/app.js
import { encodePatchSysExPackets, createInitPatch } from '../JP8000/jp8000-midi.js';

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
    parentNode: null,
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
      child.parentNode = node;
      children.push(child);
      if (child.id) elementsById.set(child.id, child);
      return child;
    },
    append(...items) { items.forEach((c) => node.appendChild(c)); },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
    },
    get firstElementChild() { return children[0] || null; },
    get lastElementChild() { return children[children.length - 1] || makeEl('span'); },
    closest(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : '';
      let cur = node;
      while (cur) {
        if (cls && cur.classList.contains(cls)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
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
      if (sel === '.param-name') {
        for (const c of children) {
          if (c.classList.contains('param-name')) return c;
          const deep = c.querySelector?.('.param-name');
          if (deep) return deep;
        }
        return null;
      }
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

const html = read(`${root}/JP8000/index.html`);
registerHtml(html);

const containerIds = [
  'ctrl-osc1', 'ctrl-osc2', 'ctrl-osc-common',
  'ctrl-env-amp', 'ctrl-amp', 'ctrl-voice',
  'ctrl-lfo1', 'ctrl-lfo2', 'ctrl-filter', 'ctrl-env-filt',
  'ctrl-fx-tone', 'ctrl-fx-chorus', 'ctrl-fx-delay',
  'ctrl-dd-vel-head', 'ctrl-dd-rib-head',
];

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.performance = { now: () => Date.now() };
const timers = [];
globalThis.setTimeout = (fn) => { timers.push(fn); return timers.length; };
globalThis.clearTimeout = () => {};

const sentMidi = [];
let midiInPort = { id: 'in-1', name: 'JP-8000', onmidimessage: null };
let kbdInPort = { id: 'kbd-1', name: 'Master Keyboard', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'JP-8000',
  send(bytes) { sentMidi.push(Array.from(bytes)); },
};

const winListeners = {};
const docListeners = {};
let mockHasFocus = true;

globalThis.window = {
  name: '',
  addEventListener(ev, fn) { (winListeners[ev] ||= []).push(fn); },
  dispatchEvent(ev) { for (const fn of winListeners[ev.type] || []) fn(ev); },
};
globalThis.document = {
  body: makeEl('body'),
  activeElement: null,
  hidden: false,
  hasFocus: () => mockHasFocus,
  getElementById(id) { return elementsById.get(id) || null; },
  createElement(tag) { return makeEl(tag); },
  querySelector(sel) {
    if (sel.includes('chk-kbd-play')) return makeEl('label');
    return null;
  },
  querySelectorAll() { return []; },
  addEventListener(ev, fn) { (docListeners[ev] ||= []).push(fn); },
  dispatchEvent(ev) { for (const fn of docListeners[ev.type] || []) fn(ev); },
};
globalThis.navigator = {
  requestMIDIAccess: async () => ({
    inputs: new Map([[midiInPort.id, midiInPort], [kbdInPort.id, kbdInPort]]),
    outputs: new Map([[midiOutPort.id, midiOutPort]]),
    onstatechange: null,
  }),
};

await import('../JP8000/app.js');

await Promise.resolve();
await Promise.resolve();
await Promise.resolve();

// 1. Verify rendered control counts (60 params with 1 inline Glide toggle = 59 rendered rows)
let totalControls = 0;
for (const cid of containerIds) {
  totalControls += (elementsById.get(cid)?.children?.length || 0);
}
if (totalControls !== 59) throw new Error(`Expected 59 rendered param rows (60 params incl. 1 inline toggle), got ${totalControls}`);
if (elementsById.get('vel-assign-grid').children.length !== 40) throw new Error('Expected 40 Velocity Assign sliders');
if (elementsById.get('rib-assign-grid').children.length !== 40) throw new Error('Expected 40 Ribbon Assign sliders');
if (elementsById.get('pills-voice').children.length !== 0) throw new Error('Expected 0 voice pills on Init Saw');

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');
if (slotList.children.length !== 16) throw new Error(`Expected 16 sidebar slots, got ${slotList.children.length}`);
if (ramSelect.children.length !== 8) throw new Error(`Expected 8 RAM groups, got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 41 10 00 06 12 01 00 40 00')) {
  throw new Error(`Unexpected SysEx preview header: ${sysexPreview.textContent.slice(0, 36)}`);
}

// 2. Verify live 13B DT1 TX on editing Cutoff (0x29 = 96), and Part: Lower toggle (01 00 42 29)
const cutoffSlider = elementsById.get('param-cutoff');
const sentBeforeEdit = sentMidi.length;
cutoffSlider.value = '96';
cutoffSlider.dispatchEvent({ type: 'change' });
const dt1Sent = sentMidi[sentBeforeEdit];
if (!dt1Sent || dt1Sent.length !== 13 || dt1Sent[5] !== 0x12 || dt1Sent[8] !== 0x40 || dt1Sent[9] !== 0x29 || dt1Sent[10] !== 96) {
  throw new Error(`Expected 13B Upper DT1 for Cutoff=96, got ${JSON.stringify(dt1Sent)}`);
}

elementsById.get('btn-part-toggle').dispatchEvent({ type: 'click' });
if (elementsById.get('btn-part-toggle').textContent !== 'Part: Lower') {
  throw new Error('Part toggle did not switch to Lower');
}
const sentBeforeLower = sentMidi.length;
cutoffSlider.value = '80';
cutoffSlider.dispatchEvent({ type: 'change' });
const dt1Lower = sentMidi[sentBeforeLower];
if (!dt1Lower || dt1Lower[8] !== 0x42 || dt1Lower[9] !== 0x29 || dt1Lower[10] !== 80) {
  throw new Error(`Expected Lower DT1 (01 00 42 29) for Cutoff=80, got ${JSON.stringify(dt1Lower)}`);
}
// Switch back to Upper for remaining checks
elementsById.get('btn-part-toggle').dispatchEvent({ type: 'click' });

// 3. Verify Follow Knobs via factory MODE 2 CC 74 (Cutoff=55) & DT1 without MIDI echo
const sentBeforeFollow = sentMidi.length;
midiInPort.onmidimessage({ data: new Uint8Array([0xb0, 74, 55]) });
if (Number(cutoffSlider.value) !== 55) throw new Error(`MODE 2 CC74 Follow Knobs expected 55, got ${cutoffSlider.value}`);
if (sentMidi.length !== sentBeforeFollow) throw new Error('Follow Knobs echoed MIDI back out');

// Incoming DT1 changing OSC1 Wave (0x1E) to 0 (Super Saw) updates dynamic Ctrl 1 label to "Detune"
midiInPort.onmidimessage({ data: new Uint8Array([0xf0, 0x41, 0x10, 0x00, 0x06, 0x12, 0x01, 0x00, 0x40, 0x1e, 0x00, 0x21, 0xf7]) });
const ctrl1Label = elementsById.get('param-osc1ctrl1').closest('.param-slider-row').querySelector('.param-name').lastElementChild.textContent;
if (ctrl1Label !== 'Detune') throw new Error(`Expected dynamic OSC1 Ctrl 1 label "Detune" for Super Saw, got "${ctrl1Label}"`);

// Incoming DT1 setting Velocity Switch (01 1B = 1) lights VEL Hero pill
midiInPort.onmidimessage({ data: new Uint8Array([0xf0, 0x41, 0x10, 0x00, 0x06, 0x12, 0x01, 0x00, 0x41, 0x1b, 0x01, 0x22, 0xf7]) });
const voicePills = elementsById.get('pills-voice').children.map((c) => c.textContent);
if (!voicePills.some((t) => t.startsWith('VEL'))) {
  throw new Error(`Expected VEL pill in pills-voice, got ${JSON.stringify(voicePills)}`);
}

// 4. Verify 2-packet RQ1 reply reassembly on incoming User Patch dump
const samplePatch = createInitPatch('supersaw');
const [rxPkt1, rxPkt2] = encodePatchSysExPackets(samplePatch, 5, { toEditBuffer: false });
midiInPort.onmidimessage({ data: rxPkt1 });
midiInPort.onmidimessage({ data: rxPkt2 });
if (elementsById.get('hw-name-input').value !== 'Init SuperSaw') {
  throw new Error(`Expected 2-packet reassembled patch name "Init SuperSaw", got "${elementsById.get('hw-name-input').value}"`);
}

// 5. Verify Compare A/B sends Packet 1 (140B) + scheduled Packet 2 (123B)
cutoffSlider.value = '40';
cutoffSlider.dispatchEvent({ type: 'change' });
const btnCompare = elementsById.get('btn-compare-scratch');
if (btnCompare.disabled) throw new Error('Compare button should be enabled after edit');
const sentBeforeCompare = sentMidi.length;
const timersBeforeCompare = timers.length;
btnCompare.dispatchEvent({ type: 'click' });
if (sentMidi[sentBeforeCompare]?.length !== 140) {
  throw new Error(`Compare Orig expected 140B Packet 1 DT1, got ${sentMidi[sentBeforeCompare]?.length}`);
}
// Flush scheduled Packet 2 timer
while (timers.length > timersBeforeCompare) timers.pop()();
if (sentMidi[sentBeforeCompare + 1]?.length !== 123) {
  throw new Error(`Compare Orig expected 123B Packet 2 DT1, got ${sentMidi[sentBeforeCompare + 1]?.length}`);
}

// 6. Verify Keyboard MIDI selector, channel-remapped soft-thru, filtering, global persistence & LEDs
const kbdSelect = elementsById.get('midi-kbd-in');
const ledKbd = elementsById.get('led-midi-kbd');
const ledIn = elementsById.get('led-midi-in');
const ledOut = elementsById.get('led-midi-out');

// Keyboard must NOT auto-match synth name on boot
if (kbdSelect.value !== '') throw new Error(`Expected Keyboard unselected on boot, got "${kbdSelect.value}"`);

// Select Master Keyboard -> persists globally across all editors
kbdSelect.value = 'kbd-1';
kbdSelect.dispatchEvent({ type: 'change' });
if (storage.get('webmidi-editors-kbd-in-v1') !== 'Master Keyboard') {
  throw new Error(`Expected global kbd pref "Master Keyboard", got "${storage.get('webmidi-editors-kbd-in-v1')}"`);
}

// Switch target channel to Ch 5
chSelect.value = '5';
chSelect.dispatchEvent({ type: 'change' });

// Clear LED active state before checking blinks
ledKbd.classList.remove('active');
ledIn.classList.remove('active');
ledOut.classList.remove('active');

// Active Sensing on From Synth must NOT blink led-midi-in
midiInPort.onmidimessage({ data: new Uint8Array([0xfe]) });
if (ledIn.classList.contains('active')) throw new Error('Active Sensing (0xFE) should not blink From Synth LED');

// Note On, Poly AT, Channel AT, Pitch Bend, Mod Wheel, Sustain -> remapped to Ch 5
const sentBeforeKbd = sentMidi.length;
kbdInPort.onmidimessage({ data: new Uint8Array([0x90, 60, 100]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xa0, 60, 77]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xd0, 50]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xe0, 0x00, 0x40]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xb0, 1, 90]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xb0, 64, 127]) });
// Dropped: non-perf CC 74, Bank Select CC 0, Program Change, SysEx, Clock
kbdInPort.onmidimessage({ data: new Uint8Array([0xb0, 74, 12]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xb0, 0, 1]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xc0, 5]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xf0, 0x7e, 0xf7]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xf8]) });

const forwarded = sentMidi.slice(sentBeforeKbd);
const expected = [
  [0x94, 60, 100],
  [0xa4, 60, 77],
  [0xd4, 50],
  [0xe4, 0x00, 0x40],
  [0xb4, 1, 90],
  [0xb4, 64, 127],
];
if (JSON.stringify(forwarded) !== JSON.stringify(expected)) {
  throw new Error(`Keyboard soft-thru mismatch:\n  got:      ${JSON.stringify(forwarded)}\n  expected: ${JSON.stringify(expected)}`);
}
if (!ledKbd.classList.contains('active') || !ledOut.classList.contains('active')) {
  throw new Error('Expected Keyboard and To Synth LEDs to blink active on forwarded note');
}

// Disconnecting Keyboard while Note 60 & Sustain are held must release both on Ch 5
const sentBeforeUnplug = sentMidi.length;
kbdSelect.value = '';
kbdSelect.dispatchEvent({ type: 'change' });
if (JSON.stringify(sentMidi.slice(sentBeforeUnplug)) !== JSON.stringify([[0x84, 60, 0], [0xb4, 64, 0]])) {
  throw new Error(`Expected Note Off + Sustain Off on Keyboard disconnect, got ${JSON.stringify(sentMidi.slice(sentBeforeUnplug))}`);
}

// Window blur releases held Keyboard notes + sustain and pauses forwarding until refocus
kbdSelect.value = 'kbd-1';
kbdSelect.dispatchEvent({ type: 'change' });
kbdInPort.onmidimessage({ data: new Uint8Array([0x90, 62, 110]) });
kbdInPort.onmidimessage({ data: new Uint8Array([0xb0, 64, 127]) });
if (!ledKbd.classList.contains('held') || !ledOut.classList.contains('held')) {
  throw new Error('Expected Keyboard and To Synth LEDs to show dull-green .held while note/sustain active');
}
const sentBeforeBlur = sentMidi.length;
mockHasFocus = false;
window.dispatchEvent({ type: 'blur' });
if (JSON.stringify(sentMidi.slice(sentBeforeBlur)) !== JSON.stringify([[0x84, 62, 0], [0xb4, 64, 0]])) {
  throw new Error(`Expected Note Off + Sustain Off on window blur, got ${JSON.stringify(sentMidi.slice(sentBeforeBlur))}`);
}
if (ledKbd.classList.contains('held') || ledOut.classList.contains('held')) {
  throw new Error('Expected .held LEDs cleared after window blur');
}
const sentWhileBlurred = sentMidi.length;
kbdInPort.onmidimessage({ data: new Uint8Array([0x90, 67, 100]) });
if (sentMidi.length !== sentWhileBlurred) {
  throw new Error('Expected Keyboard note to be ignored while window is unfocused');
}
mockHasFocus = true;
window.dispatchEvent({ type: 'focus' });

// Setup Guide auto-opens on To Synth connect (default unchecked); test nag-until-refused & dismiss
const setupDlg = elementsById.get('setup-guide-dialog');
const chkDontShow = elementsById.get('chk-setup-dont-show');
const btnSetupClose = elementsById.get('btn-setup-close');
const btnOpenSetup = elementsById.get('btn-open-setup-guide');
if (!setupDlg?.open || chkDontShow.checked !== false) {
  throw new Error('Expected Setup Guide modal to auto-open on connect with checkbox unchecked');
}
// Close without checking -> still not dismissed
btnSetupClose.dispatchEvent({ type: 'click' });
if (setupDlg.open) throw new Error('Expected Setup Guide modal to close on Got It');
// Reopen via badge menu, check "Don't show", close -> persisted
btnOpenSetup.dispatchEvent({ type: 'click' });
if (!setupDlg.open || chkDontShow.checked !== false) {
  throw new Error('Expected Setup Guide modal reopened via badge menu with checkbox still unchecked');
}
chkDontShow.checked = true;
btnSetupClose.dispatchEvent({ type: 'click' });
if (setupDlg.open || !JSON.parse(storage.get('roland-jp8000-editor-prefs-v1') || '{}').setupGuideDismissed) {
  throw new Error('Expected setupGuideDismissed=true persisted after checking Don\'t show');
}

// Qwerty Play lights To Synth .held (not Keyboard .held) and releases on <select> pointerdown
const sentBeforeQwerty = sentMidi.length;
window.dispatchEvent({ type: 'keydown', key: '/', code: 'Slash', preventDefault() {} });
if (!ledOut.classList.contains('held') || ledKbd.classList.contains('held')) {
  throw new Error('Expected Qwerty Play hold to light To Synth .held only');
}
document.dispatchEvent({ type: 'pointerdown', target: kbdSelect });
const qwertySeq = sentMidi.slice(sentBeforeQwerty);
if (qwertySeq.length !== 2 || qwertySeq[0][0] !== 0x94 || qwertySeq[1][2] !== 0x00) {
  throw new Error(`Expected Qwerty Note On then Note Off on <select> pointerdown, got ${JSON.stringify(qwertySeq)}`);
}
if (ledOut.classList.contains('held')) {
  throw new Error('Expected To Synth .held cleared after Qwerty release');
}

// Shared port safety: picking From Synth port as Keyboard preserves both handlers
kbdSelect.value = 'in-1';
kbdSelect.dispatchEvent({ type: 'change' });
ledIn.classList.remove('active', 'ignored');
const sentBeforeShared = sentMidi.length;
midiInPort.onmidimessage({ data: new Uint8Array([0x90, 64, 99]) });
if (JSON.stringify(sentMidi[sentBeforeShared]) !== JSON.stringify([0x94, 64, 99])) {
  throw new Error('Shared Keyboard + From Synth port failed to forward Note On');
}
if (!ledIn.classList.contains('ignored')) {
  throw new Error('Shared port failed to trigger From Synth blue (.ignored) LED on unused Note On');
}

print(`JP-8000 BOOT, 2-PKT DT1, DYNAMIC OSC1, UPPER/LOWER, FOLLOW-KNOBS, KEYBOARD THRU & COMPARE PASSED: renderedRows=${totalControls} (60 params + 40 Vel + 40 Rib), sidebarSlots=${slotList.children.length}, ramGroups=${ramSelect.children.length}`);
