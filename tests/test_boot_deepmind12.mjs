// Full DOM-mocked boot(), App Notify (00H/10H), 14-bit NRPN Live Edit & Follow Knobs,
// Dynamic 4-Slot FX, Hero Pills & Compare A/B test for DeepMind12/app.js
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

const html = read(`${root}/DeepMind12/index.html`);
registerHtml(html);

const containerIds = [
  'ctrl-osc1', 'ctrl-osc2', 'ctrl-env-vca', 'ctrl-amp',
  'ctrl-lfo1', 'ctrl-lfo2', 'ctrl-vcf', 'ctrl-env-vcf',
  'ctrl-fx-global', 'ctrl-fx1-head', 'ctrl-fx2-head', 'ctrl-fx3-head', 'ctrl-fx4-head',
  'ctrl-dd-env-mod', 'ctrl-dd-env-vca', 'ctrl-dd-env-vcf',
  'ctrl-dd-seq', 'ctrl-dd-arp',
  'ctrl-dd-osc-extra', 'ctrl-dd-vcf-extra', 'ctrl-dd-drift-extra',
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
let midiInPort = { id: 'in-1', name: 'DeepMind12', onmidimessage: null };
let midiOutPort = {
  id: 'out-1',
  name: 'DeepMind12',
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

await import('../DeepMind12/app.js');

await Promise.resolve();
await Promise.resolve();
await Promise.resolve();

// 1. Verify rendered control counts
let totalControls = 0;
for (const cid of containerIds) {
  totalControls += (elementsById.get(cid)?.children?.length || 0);
}
if (totalControls !== 121) throw new Error(`Expected 121 rendered param controls, got ${totalControls}`);

for (let s = 1; s <= 4; s++) {
  const fxParams = elementsById.get(`ctrl-fx${s}-params`);
  if (!fxParams || fxParams.children.length !== 12) {
    throw new Error(`Expected 12 reusable FX param rows in slot ${s}, got ${fxParams?.children?.length}`);
  }
  const vis = fxParams.children.filter((c) => !c.classList.contains('hidden')).length;
  if (vis !== 0) throw new Error(`Expected FX slot ${s} bypassed on Init Saw (0 visible), got ${vis}`);
  if (elementsById.get(`fx${s}-bypass-note`).classList.contains('hidden')) {
    throw new Error(`Expected FX slot ${s} bypass note visible on Init Saw`);
  }
}

if (elementsById.get('mod-matrix-rows').children.length !== 8) {
  throw new Error('Expected 8 Mod Matrix rows');
}
if (elementsById.get('seq-step-rows').children.length !== 32) {
  throw new Error('Expected 32 Control Sequencer step rows');
}

for (const pid of ['pills-osc1', 'pills-osc2', 'pills-vca', 'pills-lfo1', 'pills-lfo2', 'pills-vcf', 'pills-vcfenv']) {
  if (elementsById.get(pid).children.length !== 0) {
    throw new Error(`Expected 0 pills in ${pid} on Init Saw, got ${elementsById.get(pid).children.length}`);
  }
}

const slotList = elementsById.get('bank-slot-list');
const ramSelect = elementsById.get('ram-group-select');
const chSelect = elementsById.get('midi-channel');
const sysexPreview = elementsById.get('sysex-hex-preview');
if (slotList.children.length !== 16) throw new Error(`Expected 16 sidebar slots, got ${slotList.children.length}`);
if (ramSelect.children.length !== 64) throw new Error(`Expected 64 RAM groups, got ${ramSelect.children.length}`);
if (chSelect.children.length !== 16) throw new Error(`Expected 16 MIDI channels, got ${chSelect.children.length}`);
if (!sysexPreview.textContent.startsWith('F0 00 20 32 20 00 04 06')) {
  throw new Error(`Unexpected SysEx preview header: ${sysexPreview.textContent.slice(0, 32)}`);
}

// 2. Verify App Notify (00H) was sent on connect, and 10H response is accepted
const appNotifySent = sentMidi.some((m) => m.length === 9 && m[0] === 0xf0 && m[4] === 0x20 && m[6] === 0x00);
if (!appNotifySent) throw new Error('Expected App Notify (00H) to be transmitted on MIDI Out connect');
midiInPort.onmidimessage({
  data: new Uint8Array([0xf0, 0x00, 0x20, 0x32, 0x20, 0x02, 0x10, 0x01, 0x00, 0x01, 0x00, 0x05, 0xf7]),
});

// 3. Verify live 14-bit NRPN TX when editing VCF Cutoff (NRPN #39 = 200 -> MSB=1, LSB=72)
const cutoffSlider = elementsById.get('param-vcffreq');
const sentBeforeEdit = sentMidi.length;
cutoffSlider.value = '200';
cutoffSlider.dispatchEvent({ type: 'change' });
const nrpnSent = sentMidi.slice(sentBeforeEdit);
if (nrpnSent.length !== 4) throw new Error(`Expected 4 CC frames for 14-bit NRPN, got ${nrpnSent.length}`);
if (nrpnSent[0][1] !== 99 || nrpnSent[0][2] !== 0 || nrpnSent[1][1] !== 98 || nrpnSent[1][2] !== 39 ||
    nrpnSent[2][1] !== 6 || nrpnSent[2][2] !== 1 || nrpnSent[3][1] !== 38 || nrpnSent[3][2] !== 72) {
  throw new Error(`Unexpected 14-bit NRPN frames: ${JSON.stringify(nrpnSent)}`);
}

// 4. Verify incoming 14-bit NRPN (Follow Knobs) without MIDI echo
function sendIncomingNrpn(nrpnId, rawVal) {
  midiInPort.onmidimessage({ data: new Uint8Array([0xb0, 99, (nrpnId >> 7) & 0x7f]) });
  midiInPort.onmidimessage({ data: new Uint8Array([0xb0, 98, nrpnId & 0x7f]) });
  midiInPort.onmidimessage({ data: new Uint8Array([0xb0, 6, (rawVal >> 7) & 0x7f]) });
  midiInPort.onmidimessage({ data: new Uint8Array([0xb0, 38, rawVal & 0x7f]) });
}

const sentBeforeFollow = sentMidi.length;
const ledIn = elementsById.get('led-midi-in');
ledIn.classList.remove('active', 'ignored');
sendIncomingNrpn(346, 0x08); // Voice allocation bitmask (undocumented telemetry) -> blue .ignored blink
if (!ledIn.classList.contains('ignored') || ledIn.classList.contains('active')) {
  throw new Error('Expected DeepMind NRPN #346 voice telemetry to blink From Synth LED blue (.ignored)');
}
ledIn.classList.remove('active', 'ignored');
sendIncomingNrpn(39, 92); // VCF Cutoff -> 92 (used Follow Knobs -> green .active blink)
if (!ledIn.classList.contains('active') || ledIn.classList.contains('ignored')) {
  throw new Error('Expected DeepMind NRPN #39 Follow Knobs to blink From Synth LED green (.active)');
}
if (Number(cutoffSlider.value) !== 92) throw new Error(`Follow Knobs expected VCF Cutoff 92, got ${cutoffSlider.value}`);
if (sentMidi.length !== sentBeforeFollow) throw new Error('Follow Knobs echoed MIDI back out');

// FX1 Type -> hw byte 17 (Chorus-D: UI index 29, 7 params)
sendIncomingNrpn(166, 17);
const fx1Visible = elementsById.get('ctrl-fx1-params').children.filter((c) => !c.classList.contains('hidden')).length;
if (fx1Visible !== 7 || !elementsById.get('fx1-bypass-note').classList.contains('hidden')) {
  throw new Error(`Expected 7 visible params for Chorus-D (hw 17), got ${fx1Visible}`);
}
if (Number(elementsById.get('param-fx1type').value) !== 29) {
  throw new Error(`Expected FX1 slider UI index 29 for Chorus-D (hw 17), got ${elementsById.get('param-fx1type').value}`);
}

// Voice Drift (#88 = 40) lights DRIFT pill on VCA
sendIncomingNrpn(88, 40);
const vcaPills = elementsById.get('pills-vca').children.map((c) => c.textContent);
if (!vcaPills.includes('DRIFT')) throw new Error(`Expected DRIFT pill in pills-vca, got ${JSON.stringify(vcaPills)}`);

// Mod Matrix Bus 1 (#93=6 LFO1, #94=17 VCF Freq, #95=192 +64) updates deep summary badge
sendIncomingNrpn(93, 6);
sendIncomingNrpn(94, 17);
sendIncomingNrpn(95, 192);
if (!elementsById.get('deep-summary-badge').textContent.includes('Mod (1)')) {
  throw new Error(`Expected Mod (1) in deep summary badge, got "${elementsById.get('deep-summary-badge').textContent}"`);
}

// 5. Compare A/B sends 289B Edit Buffer Dump (04H) with detected Device ID (2) & restores clean state
const btnCompare = elementsById.get('btn-compare-scratch');
if (btnCompare.disabled) throw new Error('Compare button should be enabled after edits');
const sentBeforeCompare = sentMidi.length;
btnCompare.dispatchEvent({ type: 'click' });
if (Number(cutoffSlider.value) !== 255) {
  throw new Error(`Compare Orig expected VCF Cutoff 255, got ${cutoffSlider.value}`);
}
if (elementsById.get('ctrl-fx1-params').children.filter((c) => !c.classList.contains('hidden')).length !== 0) {
  throw new Error('Compare Orig should restore FX1 bypassed visibility');
}
if (elementsById.get('pills-vca').children.length !== 0) {
  throw new Error('Compare Orig should clear DRIFT pill');
}
const cmpSyx = sentMidi[sentBeforeCompare];
if (!cmpSyx || cmpSyx.length !== 289 || cmpSyx[5] !== 2 || cmpSyx[6] !== 0x04) {
  throw new Error(`Compare Orig expected 289B 04H with DevID 2, got len=${cmpSyx?.length}, dev=${cmpSyx?.[5]}, cmd=${cmpSyx?.[6]}`);
}

print(`DEEPMIND 12 BOOT, APP NOTIFY, 14-BIT NRPN, DYNAMIC 4-SLOT FX, HERO PILLS & COMPARE PASSED: renderedControls=${totalControls} (+ 4x12 FX + 8 Mod + 32 Seq), sidebarSlots=${slotList.children.length}, ramGroups=${ramSelect.children.length}`);
