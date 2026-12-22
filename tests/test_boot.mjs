// Run with: jsc -m tests/test_boot.mjs -- <Max|Matrix1000>
const which = arguments[0] || 'Matrix1000';
const root = '.';
const htmlPath = `${root}/${which}/index.html`;
const appPath = `../${which}/app.js`;
const html = readFile(htmlPath);

class FakeClassList {
  constructor(el) { this.el = el; this.set = new Set(); }
  add(...cs) { cs.forEach(c => this.set.add(c)); }
  remove(...cs) { cs.forEach(c => this.set.delete(c)); }
  toggle(c, force) {
    if (force === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); }
    else if (force) this.set.add(c); else this.set.delete(c);
  }
  contains(c) { return this.set.has(c); }
}

class FakeElement {
  constructor(tag = 'div', attrs = {}) {
    this.tagName = tag.toUpperCase();
    this.attrs = { ...attrs };
    this.id = attrs.id || '';
    this.className = attrs.class || '';
    this.classList = new FakeClassList(this);
    if (this.className) this.className.split(/\s+/).forEach(c => c && this.classList.add(c));
    this.dataset = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        this.dataset[camel] = v;
      }
    }
    this.children = [];
    this.style = { setProperty() {}, removeProperty() {} };
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.textContent = '';
    this._innerHTML = '';
    this.open = false;
    this._listeners = {};
  }
  appendChild(c) { this.children.push(c); return c; }
  append(...cs) { cs.forEach(c => this.children.push(c)); }
  get options() { return this.children; }
  set innerHTML(v) {
    this._innerHTML = v;
    if (v === '') this.children = [];
    else if (this.id === 'editor-root' && typeof v === 'string' && v.includes('<')) {
      registerHtml(v);
    }
  }
  get innerHTML() { return this._innerHTML || ''; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
  removeEventListener() {}
  focus() {}
  blur() {}
  click() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  querySelector(sel) {
    const mRole = sel.match(/^\[data-role="([^"]+)"\]$/);
    if (mRole) return this.children.find(c => c.attrs?.['data-role'] === mRole[1]) || new FakeElement('span');
    const mAct = sel.match(/^\[data-action="([^"]+)"\]$/);
    if (mAct) return this.children.find(c => c.attrs?.['data-action'] === mAct[1]) || new FakeElement('button');
    return new FakeElement('span');
  }
  querySelectorAll() { return []; }
}

const byId = new Map();
const bySecGroup = new Map();
const allEls = [];

function registerHtml(srcHtml) {
  const tagRe = /<([a-zA-Z0-9-]+)([^>]*)>/g;
  let m;
  while ((m = tagRe.exec(srcHtml)) !== null) {
    const tag = m[1];
    const attrStr = m[2];
    const attrs = {};
    const attrRe = /([a-zA-Z0-9-]+)="([^"]*)"/g;
    let am;
    while ((am = attrRe.exec(attrStr)) !== null) attrs[am[1]] = am[2];
    const el = new FakeElement(tag, attrs);
    allEls.push(el);
    if (attrs.id) byId.set(attrs.id, el);
    if (attrs['data-section'] && attrs['data-group']) {
      bySecGroup.set(`${attrs['data-section']}|${attrs['data-group']}`, el);
    }
  }
  const unsavedDlg = byId.get('unsaved-dialog');
  if (unsavedDlg) {
    for (const el of allEls) {
      if (el.attrs['data-role'] || el.attrs['data-action']) unsavedDlg.appendChild(el);
    }
  }
}

registerHtml(html);

const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => storage.has(k) ? storage.get(k) : null,
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.navigator = { clipboard: { writeText: async () => {} } };
globalThis.setTimeout = () => 0;
globalThis.clearTimeout = () => {};
globalThis.indexedDB = undefined;
globalThis.document = {
  getElementById: (id) => {
    if (!byId.has(id)) throw new Error(`DOM MISSING ID: #${id}`);
    return byId.get(id);
  },
  createElement: (tag) => new FakeElement(tag),
  createElementNS: (_ns, tag) => new FakeElement(tag),
  querySelector: (sel) => {
    const mSG = sel.match(/^\[data-section="([^"]+)"\]\[data-group="([^"]+)"\]$/);
    if (mSG) {
      const key = `${mSG[1]}|${mSG[2]}`;
      if (!bySecGroup.has(key)) throw new Error(`DOM MISSING CONTAINER: ${sel}`);
      return bySecGroup.get(key);
    }
    if (sel === '.kbd-toggle') return allEls.find(e => e.classList.contains('kbd-toggle')) || null;
    return null;
  },
  querySelectorAll: () => [],
  addEventListener: () => {},
  activeElement: null,
};

if (typeof setUnhandledRejectionCallback === 'function') {
  setUnhandledRejectionCallback((p) => {
    p.catch((e) => print('UNHANDLED REJECTION:', e, '\n', e?.stack));
  });
}

try {
  await import(appPath);
  await Promise.resolve();
  await Promise.resolve();
} catch (err) {
  print('IMPORT/BOOT ERROR:', err, err?.stack);
  throw err;
}

let totalControls = 0;
for (const [, container] of bySecGroup.entries()) {
  totalControls += container.children.length;
}
const sidebarSlots = byId.get('bank-slot-list').children.length;
const chOpts = byId.get('midi-channel').children.length;
print(`BOOT OK [${which}]: totalControls=${totalControls}, sidebarSlots=${sidebarSlots}, chOpts=${chOpts}`);

if (which === 'Max') {
  const docDot = byId.get('bank-doc-dot');
  const synthStrip = byId.get('bank-synth-strip');
  const synthStripText = byId.get('bank-synth-strip-text');
  const nameInput = byId.get('bank-name-input');
  if (!docDot.className.includes('dirty')) throw new Error(`Expected MAX doc-dot dirty, got ${docDot.className}`);
  if (nameInput.value !== 'max-80-98.json' || !nameInput.classList.contains('unlinked')) {
    throw new Error(`Expected unlinked max-80-98.json filename, got "${nameInput.value}"`);
  }
  if (!synthStrip.className.includes('differs') || synthStripText.textContent !== '1 not in synth') {
    throw new Error(`Expected "1 not in synth", got "${synthStrip.className}" / "${synthStripText.textContent}"`);
  }
  const slot0Dots = byId.get('bank-slot-list').children[0].children[2].children[1];
  const compDot = slot0Dots.children[0].children[0];
  const synthDot = slot0Dots.children[1].children[0];
  if (!compDot.classList.contains('disk-unsaved') || !synthDot.classList.contains('needs-action')) {
    throw new Error('Expected MAX slot 80 disk-unsaved + needs-action');
  }
  print(`  MAX details: doc="${nameInput.value}", strip="${synthStripText.textContent}"`);
}

if (which === 'Matrix1000') {
  const modRows = byId.get('mod-matrix-rows').children.length;
  const ramOpts = byId.get('ram-group-select').children.length;
  const docDot = byId.get('bank-doc-dot');
  const synthStrip = byId.get('bank-synth-strip');
  const synthStripText = byId.get('bank-synth-strip-text');
  const nameInput = byId.get('bank-name-input');
  if (!docDot.className.includes('dirty')) throw new Error(`Expected M1000 doc-dot dirty, got ${docDot.className}`);
  if (!nameInput.value.endsWith('.json') || !nameInput.classList.contains('unlinked')) {
    throw new Error(`Expected unlinked .json filename, got "${nameInput.value}"`);
  }
  if (!synthStrip.className.includes('differs') || synthStripText.textContent !== '3 not in synth') {
    throw new Error(`Expected "3 not in synth", got "${synthStrip.className}" / "${synthStripText.textContent}"`);
  }
  const slot0Dots = byId.get('bank-slot-list').children[0].children[2].children[1];
  const compDot = slot0Dots.children[0].children[0];
  const synthDot = slot0Dots.children[1].children[0];
  if (!compDot.classList.contains('disk-unsaved') || !synthDot.classList.contains('needs-action')) {
    throw new Error('Expected M1000 slot 0 disk-unsaved + needs-action');
  }
  print(`  Matrix1000 details: modRows=${modRows}, ramOpts=${ramOpts}, doc="${nameInput.value}", strip="${synthStripText.textContent}"`);
}
