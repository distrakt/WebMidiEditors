// Full DOM-mocked boot(), 10H Parameter Send, D-16 Scratch 20H Dump, Dimming & Compare A/B test for XD5/app.js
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
      paddingBottom: '',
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
    _queryCache: {},
    querySelector(sel) {
      if (node._queryCache[sel]) return node._queryCache[sel];
      if (sel === '.status-text') return (node._queryCache[sel] = makeEl('span'));
      if (sel === '.param-num') return (node._queryCache[sel] = makeEl('span'));
      if (sel.startsWith('[data-role=') || sel.startsWith('[data-action=')) {
        return (node._queryCache[sel] = makeEl('button'));
      }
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
  for (const m of srcHtml.matchAll(/<([a-zA-Z0-9-]+)([^>]*)>/g)) {
    const tag = m[1];
    const attrs = m[2];
    const idMatch = attrs.match(/\bid="([^"]+)"/);
    const el = idMatch ? makeEl(tag, idMatch[1]) : null;
    if (el) {
      const clsMatch = attrs.match(/\bclass="([^"]+)"/);
      if (clsMatch) el.className = clsMatch[1];
      const modeMatch = attrs.match(/\bdata-mode-id="([^"]+)"/);
      if (modeMatch) el.dataset.modeId = modeMatch[1];
    }
  }
  const modeSwitch = elementsById.get('mode-switch');
  if (modeSwitch) {
    const modeBtns = [];
    for (const m of srcHtml.matchAll(/<button[^>]*class="mode-switch-btn[^"]*"[^>]*data-mode-id="([^"]+)"/g)) {
      const b = makeEl('button');
      b.dataset.modeId = m[1];
      modeBtns.push(b);
      modeSwitch.appendChild(b);
    }
    modeSwitch.querySelectorAll = (sel) => (sel === '.mode-switch-btn' ? modeBtns : []);
  }
}

const html = read(`${root}/XD5/index.html`);
registerHtml(html);

const containerIds = [
  'hdr-s1-mute', 'hdr-s2-mute', 'hdr-s3-mute', 'hdr-s4-mute',
  'ctrl-s1', 'ctrl-s2', 'ctrl-dca1', 'ctrl-dca2',
  'ctrl-voice', 'ctrl-abend-main', 'ctrl-abend-src',
  'ctrl-dcf1', 'ctrl-dcf1-env',
  'ctrl-dd-s3', 'ctrl-dd-s4', 'ctrl-dd-dca3', 'ctrl-dd-dca4',
  'ctrl-dd-s3-extra', 'ctrl-dd-s4-extra', 'ctrl-dd-dcf2', 'ctrl-dd-dcf2-env',
  'ctrl-dd-s1-extra', 'ctrl-dd-s2-extra', 'ctrl-dd-extra-common',
];

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.performance = { now: () => Date.now() };
const pendingTimers = new Map();
let nextTimerId = 1;
globalThis.setTimeout = (fn) => {
  const id = nextTimerId++;
  pendingTimers.set(id, fn);
  return id;
};
globalThis.clearTimeout = (id) => {
  pendingTimers.delete(id);
};

const sentMidi = [];
let midiInPort = { id: 'in-1', name: 'Kawai XD-5', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'Kawai XD-5',
  send(bytes) { sentMidi.push(Array.from(bytes)); },
};

const windowListeners = {};
globalThis.window = {
  name: '',
  addEventListener(ev, fn) { (windowListeners[ev] ||= []).push(fn); },
  dispatchEvent(ev) { for (const fn of windowListeners[ev.type] || []) fn(ev); },
};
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

await import('../XD5/app.js');

for (let i = 0; i < 10; i++) await Promise.resolve();

let totalControls = 0;
for (const cid of containerIds) {
  totalControls += (elementsById.get(cid)?.children?.length || 0);
}

// 94 Single params minus 4 inline keytrack toggles = 90 rendered rows/buttons
if (totalControls !== 90) {
  throw new Error(`Expected 90 rendered controls (94 params incl. 4 inline toggles), got ${totalControls}`);
}

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');

if (slotList.children.length !== 16) throw new Error(`Expected 16 sidebar slots in Bank A, got ${slotList.children.length}`);
if (ramSelect.children.length !== 4) throw new Error(`Expected 4 bank ranges (A–D), got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 40 00 20 00 06 00 3F')) {
  throw new Error(`Unexpected XD-5 D-16 Scratch SysEx preview header: ${sysexPreview.textContent.slice(0, 32)}`);
}
if (!elementsById.get('mode-face-single') || !elementsById.get('mode-face-kit')) {
  throw new Error('Expected Single & Kit megadiv faces in DOM');
}
if (!elementsById.get('mode-face-single').classList.contains('active') || !elementsById.get('mode-face-kit').classList.contains('inactive')) {
  throw new Error('Expected Single face active and Kit face inactive on boot');
}
const setupDlg = elementsById.get('setup-guide-dialog');
const chkDontShow = elementsById.get('chk-setup-dont-show');
if (!setupDlg?.open || chkDontShow?.checked !== false) {
  throw new Error('Expected XD-5 Setup Guide modal to auto-open on To Synth connect with checkbox unchecked');
}
elementsById.get('btn-setup-close').dispatchEvent({ type: 'click' });
if (setupDlg.open) throw new Error('Expected XD-5 Setup Guide modal to close on Got It');

// Verify 0 Hero Status Pills on Init Kick
for (const pid of ['pills-s1', 'pills-s2', 'pills-dca1', 'pills-dca2', 'pills-dcf1']) {
  if (elementsById.get(pid).children.length !== 0) {
    throw new Error(`Expected 0 pills in ${pid} on Init Kick, got ${elementsById.get(pid).children.length}`);
  }
}

// Verify live 10H Parameter Send on DCF 1 Cutoff edit
const sentBeforeEdit = sentMidi.length;
const f1Cut = elementsById.get('param-f1cutoff');
f1Cut.value = '60';
f1Cut.dispatchEvent({ type: 'change' });
if (sentMidi.length !== sentBeforeEdit + 1) {
  throw new Error(`Expected 10H Param Send on f1cutoff edit, got ${sentMidi.length - sentBeforeEdit}`);
}
const lastParamMsg = sentMidi[sentMidi.length - 1];
if (lastParamMsg.length !== 10 || lastParamMsg[3] !== 0x10 || lastParamMsg[5] !== 0x06 || lastParamMsg[6] !== 35 || lastParamMsg[8] !== 60) {
  throw new Error(`Unexpected 10H msg for f1cutoff=60: ${JSON.stringify(lastParamMsg)}`);
}

// Verify Init Kick dimming: S1+DCA1 & S2+DCA2 active, S3+DCA3 & S4+DCA4 muted
if (elementsById.get('subpanel-s1').classList.contains('subpanel-muted') || elementsById.get('subpanel-s2').classList.contains('subpanel-muted')) {
  throw new Error('Init Kick S1 & S2 should NOT be dimmed');
}
if (!elementsById.get('subpanel-s3').classList.contains('subpanel-muted') || !elementsById.get('subpanel-dca3').classList.contains('subpanel-muted')) {
  throw new Error('Init Kick S3 & DCA3 should be dimmed');
}

// Verify s14 Mute toggle mutes S2, dims S2+DCA2, and sends 104B 20H to D-16 + PC 63
const sentBeforeMute = sentMidi.length;
elementsById.get('param-s2mute').dispatchEvent({ type: 'click' });
if (!elementsById.get('subpanel-s2').classList.contains('subpanel-muted') || !elementsById.get('subpanel-dca2').classList.contains('subpanel-muted')) {
  throw new Error('Expected S2 + DCA2 dimmed after muting S2');
}
const muteMsgs = sentMidi.slice(sentBeforeMute);
if (muteMsgs.length !== 2 || muteMsgs[0].length !== 104 || muteMsgs[0][3] !== 0x20 || muteMsgs[0][7] !== 63 || muteMsgs[1][0] !== 0xc0 || muteMsgs[1][1] !== 63) {
  throw new Error(`Expected 104B 20H D-16 + PC 63 on mute toggle, got ${JSON.stringify(muteMsgs.map((m) => m.length))}`);
}

// Verify Compare A/B sends 104B 20H to D-16 + PC 63
const btnCompare = elementsById.get('btn-compare-scratch');
if (btnCompare.disabled) throw new Error('Compare button should be enabled after edits');
const sentBeforeCompare = sentMidi.length;
btnCompare.dispatchEvent({ type: 'click' });
const cmpMsgs = sentMidi.slice(sentBeforeCompare);
if (cmpMsgs.length < 2 || cmpMsgs[0].length !== 104 || cmpMsgs[0][7] !== 63) {
  throw new Error(`Compare expected 104B 20H D-16 dump, got ${JSON.stringify(cmpMsgs.map((m) => m.length))}`);
}

// Verify Kit megadiv booted cleanly: 15 Kit slots (K01-K15), 88 piano keys, 462B K16 Scratch preview
const kitSlotList = elementsById.get('kit-bank-slot-list');
const kitPiano = elementsById.get('kit-piano-strip');
const kitSyxPreview = elementsById.get('kit-sysex-hex-preview');
if (kitSlotList.children.length !== 15) {
  throw new Error(`Expected 15 Kit sidebar slots (K01-K15), got ${kitSlotList.children.length}`);
}
if (kitPiano.children.length !== 88) {
  throw new Error(`Expected 88 interactive piano keys in Kit map, got ${kitPiano.children.length}`);
}
if (!kitSyxPreview.textContent.startsWith('F0 40 00 20 00 06 00 4F')) {
  throw new Error(`Unexpected XD-5 K16 Kit Scratch SysEx preview header: ${kitSyxPreview.textContent.slice(0, 32)}`);
}

// Flip Single -> Kit via topbar mode switcher
const modeBtns = elementsById.get('mode-switch').querySelectorAll('.mode-switch-btn');
const kitModeBtn = modeBtns.find((b) => b.dataset.modeId === 'kit');
const sentBeforeFlip = sentMidi.length;
kitModeBtn.dispatchEvent({ type: 'click' });
if (!elementsById.get('mode-face-kit').classList.contains('active') || !elementsById.get('mode-face-single').classList.contains('inactive')) {
  throw new Error('Expected Kit face active and Single face inactive after flipping to Kit');
}
const flipMsgs = sentMidi.slice(sentBeforeFlip);
if (flipMsgs.length < 1 || flipMsgs[0][0] !== 0xc0 || flipMsgs[0][1] < 64 || flipMsgs[0][1] > 79) {
  throw new Error(`Expected Kit PC (64..79) on flip to Kit, got ${JSON.stringify(flipMsgs)}`);
}

// Live 10H Key Level edit in Kit mode
const sentBeforeKitEdit = sentMidi.length;
const keyLevelSlider = elementsById.get('kit-key-level');
keyLevelSlider.value = '77';
keyLevelSlider.dispatchEvent({ type: 'change' });
const lastKitEdit = sentMidi[sentMidi.length - 1];
if (sentMidi.length <= sentBeforeKitEdit || lastKitEdit.length !== 10 || lastKitEdit[3] !== 0x10 || lastKitEdit[6] !== 60 || lastKitEdit[8] !== 77) {
  throw new Error(`Expected Kit 10H P60 Level=77, got ${JSON.stringify(lastKitEdit)}`);
}

// Live 10H Kit Common Volume edit (P55)
const sentBeforeKitVol = sentMidi.length;
const kitVolSlider = elementsById.get('kit-ctrl-kitVolume');
kitVolSlider.value = '82';
kitVolSlider.dispatchEvent({ type: 'change' });
const lastKitVol = sentMidi[sentMidi.length - 1];
if (sentMidi.length <= sentBeforeKitVol || lastKitVol.length !== 10 || lastKitVol[3] !== 0x10 || lastKitVol[6] !== 55 || lastKitVol[8] !== 82) {
  throw new Error(`Expected Kit Common 10H P55 Vol=82, got ${JSON.stringify(lastKitVol)}`);
}

// Verify Kit Resend sends 462B 20H K16 Scratch + PC 79
const sentBeforeKitResend = sentMidi.length;
elementsById.get('kit-btn-resend').dispatchEvent({ type: 'click' });
const kitResendMsgs = sentMidi.slice(sentBeforeKitResend);
if (kitResendMsgs.length !== 2 || kitResendMsgs[0].length !== 462 || kitResendMsgs[0][3] !== 0x20 || kitResendMsgs[0][7] !== 79 || kitResendMsgs[1][1] !== 79) {
  throw new Error(`Expected 462B 20H K16 + PC 79 on Kit Resend, got ${JSON.stringify(kitResendMsgs.map((m) => m.length))}`);
}

// Verify Kit Store -> K01 sends 462B 20H to sub2=64 (K01) + PC 64
const sentBeforeKitStore = sentMidi.length;
elementsById.get('kit-btn-store-origin').dispatchEvent({ type: 'click' });
const kitStoreMsgs = sentMidi.slice(sentBeforeKitStore);
if (kitStoreMsgs.length !== 2 || kitStoreMsgs[0].length !== 462 || kitStoreMsgs[0][3] !== 0x20 || kitStoreMsgs[0][7] !== 64 || kitStoreMsgs[1][1] !== 64) {
  throw new Error(`Expected 462B 20H K01 + PC 64 on Kit Store, got ${JSON.stringify(kitStoreMsgs.map((m) => [m.length, m[7]]))}`);
}

// Verify Kit Fetch <- Synth guards unsaved group, sends 9B 00H Kit Request (sub2=64), and accepts 462B 20H reply
const { createInitKit, encodeKitSysEx } = await import('../XD5/xd5-midi.js');
const sentBeforeKitFetch = sentMidi.length;
elementsById.get('kit-btn-fetch-bank').dispatchEvent({ type: 'click' });
for (let i = 0; i < 4; i++) await Promise.resolve();
const kitUnsavedDlg = elementsById.get('kit-unsaved-dialog');
if (kitUnsavedDlg?.open) {
  kitUnsavedDlg.querySelector('[data-action="discard"]').dispatchEvent({ type: 'click' });
}
for (let i = 0; i < 6; i++) await Promise.resolve();
const kitFetchMsgs = sentMidi.slice(sentBeforeKitFetch);
if (kitFetchMsgs.length < 1 || kitFetchMsgs[0].length !== 9 || kitFetchMsgs[0][3] !== 0x00 || kitFetchMsgs[0][7] !== 64) {
  throw new Error(`Expected 9B 00H Kit K01 Request on Fetch <- Synth, got ${JSON.stringify(kitFetchMsgs)}`);
}
// Cancel after K01 and deliver a simulated 462B 20H reply for K01 so bulk fetch exits cleanly
elementsById.get('kit-btn-fetch-bank').dispatchEvent({ type: 'click' });
const fakeKit = createInitKit('std');
fakeKit.name = 'HW Kit 1';
midiInPort.onmidimessage({ data: encodeKitSysEx(fakeKit, 0, { channel: 1 }) });
for (let i = 0; i < 4; i++) await Promise.resolve();
// Flush the inter-slot sleep timer so bulk fetch exits its loop cleanly
for (const [id, fn] of Array.from(pendingTimers)) {
  pendingTimers.delete(id);
  fn();
}
for (let i = 0; i < 8; i++) await Promise.resolve();
if (elementsById.get('kit-name-input').value !== 'HW Kit 1') {
  throw new Error(`Expected fetched Kit K01 name "HW Kit 1", got "${elementsById.get('kit-name-input').value}"`);
}

// Verify piano pointerdown + mouse glissando (pointerenter releases prev note & triggers next; pointerup releases)
const pianoBtnsByKey = new Map();
for (const b of kitPiano.children) {
  if (b.dataset?.keyIndex !== undefined) pianoBtnsByKey.set(Number(b.dataset.keyIndex), b);
}
const sentBeforeGliss = sentMidi.length;
const ledOut = elementsById.get('led-midi-out');
pianoBtnsByKey.get(15).dispatchEvent({ type: 'pointerdown', button: 0, preventDefault() {} }); // C1 = MIDI 36
if (!ledOut.classList.contains('held')) throw new Error('Expected To Synth LED .held while piano key is pressed');
pianoBtnsByKey.get(17).dispatchEvent({ type: 'pointerenter' }); // D1 = MIDI 38
if (!ledOut.classList.contains('held')) throw new Error('Expected To Synth LED .held during mouse glissando');
window.dispatchEvent({ type: 'pointerup' });
if (ledOut.classList.contains('held')) throw new Error('Expected To Synth LED .held cleared on pointerup');
const glissMsgs = sentMidi.slice(sentBeforeGliss);
if (
  glissMsgs.length !== 4 ||
  glissMsgs[0][0] !== 0x90 || glissMsgs[0][1] !== 36 || glissMsgs[0][2] !== 0x64 ||
  glissMsgs[1][0] !== 0x90 || glissMsgs[1][1] !== 36 || glissMsgs[1][2] !== 0x00 ||
  glissMsgs[2][0] !== 0x90 || glissMsgs[2][1] !== 38 || glissMsgs[2][2] !== 0x64 ||
  glissMsgs[3][0] !== 0x90 || glissMsgs[3][1] !== 38 || glissMsgs[3][2] !== 0x00
) {
  throw new Error(`Expected mouse glissando NoteOn36 -> NoteOff36 -> NoteOn38 -> NoteOff38, got ${JSON.stringify(glissMsgs)}`);
}

// Live 10H Output Patch Submix A routing edit
const sentBeforeOutEdit = sentMidi.length;
const outSub0 = elementsById.get('kit-out-sub-0');
outSub0.value = '15'; // Ind I1 (verified HW range 15..20)
outSub0.dispatchEvent({ type: 'change' });
const lastOutEdit = sentMidi[sentMidi.length - 1];
if (sentMidi.length <= sentBeforeOutEdit || lastOutEdit.length !== 10 || lastOutEdit[6] !== 62 || lastOutEdit[7] !== 0 || lastOutEdit[8] !== 15) {
  throw new Error(`Expected Output 10H P62 Sub A=15, got ${JSON.stringify(lastOutEdit)}`);
}

// Clicking "Edit A-1 ->" flips back to Single mode
elementsById.get('kit-btn-edit-single').dispatchEvent({ type: 'click' });
if (!elementsById.get('mode-face-single').classList.contains('active') || !elementsById.get('mode-face-kit').classList.contains('inactive')) {
  throw new Error('Expected Single face active after clicking Edit Single -> from Kit');
}

print(`XD-5 SINGLE + KIT MULTI-MODE BOOT, 10H PARAM SEND, D-16/K16 SCRATCH, 88-KEY MAP, OUTPUT PATCH & FLIP PASSED: singleRows=${totalControls}, singleSlots=${slotList.children.length}, kitSlots=${kitSlotList.children.length}, kitKeys=${kitPiano.children.length}`);
