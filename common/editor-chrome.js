/**
 * Shared Synth-Agnostic Editor Chrome & Data-Driven Layout Renderer
 *
 * Builds the outer editor shell (header, MIDI bar, toolbar, utility strip,
 * Patch Group sidebar, SysEx monitor drawer, and modals) plus the data-driven
 * voice panel (<main class="synth-grid"> and optional Deep Dive drawer) from a
 * declarative driver.chrome specification.
 *
 * Strictly synth-agnostic: zero synth names or synth-specific conditionals.
 */

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSubpanelItem(item) {
  if (item.kind === 'divider') {
    return '<div class="amp-divider"></div>';
  }
  if (item.kind === 'note') {
    const idAttr = item.id ? ` id="${esc(item.id)}"` : '';
    const cls = item.className || 'module-note';
    const content = item.html !== undefined ? item.html : esc(item.text);
    return `<p class="${esc(cls)}"${idAttr}>${content}</p>`;
  }
  if (item.kind === 'html') {
    return item.html || '';
  }
  if (item.kind === 'container') {
    const idAttr = item.id ? ` id="${esc(item.id)}"` : '';
    return `<div${idAttr} class="${esc(item.className || '')}"></div>`;
  }
  // Default: kind === 'params'
  const cls =
    item.className ||
    (item.layout === 'grid2'
      ? 'param-grid-2'
      : item.layout === 'switches'
        ? 'switch-row'
        : 'param-list');
  const idAttr = item.id ? ` id="${esc(item.id)}"` : '';
  const secAttr = item.section ? ` data-section="${esc(item.section)}"` : '';
  const grpAttr = item.group ? ` data-group="${esc(item.group)}"` : '';
  return `<div class="${esc(cls)}"${idAttr}${secAttr}${grpAttr}></div>`;
}

function renderSubpanel(sp) {
  const idAttr = sp.id ? ` id="${esc(sp.id)}"` : '';
  const cls = `subpanel${sp.span ? ' subpanel-span' : ''}${sp.className ? ' ' + sp.className : ''}`;
  const hasHeaderExtras = Boolean(sp.pillsId || sp.headerSlotId || sp.envSvgId);
  const rightBits = [
    sp.pillsId ? `<div class="subpanel-pills" id="${esc(sp.pillsId)}"></div>` : '',
    sp.headerSlotId ? `<div class="subpanel-header-slot" id="${esc(sp.headerSlotId)}"></div>` : '',
    sp.envSvgId ? `<svg class="env-preview" id="${esc(sp.envSvgId)}" viewBox="0 0 180 44" aria-hidden="true"></svg>` : '',
  ]
    .filter(Boolean)
    .join('\n        ');
  const headerHtml = hasHeaderExtras
    ? `<div class="subpanel-header">
        <h3 class="subpanel-title">${esc(sp.title)}</h3>
        <div class="subpanel-header-right">
        ${rightBits}
        </div>
      </div>`
    : `<h3 class="subpanel-title">${esc(sp.title)}</h3>`;

  const bodyHtml = (sp.items || []).map(renderSubpanelItem).join('\n');
  return `<div class="${esc(cls)}"${idAttr}>
    ${headerHtml}
    ${bodyHtml}
  </div>`;
}

function renderModule(mod, idx) {
  const titleId = mod.titleId || `mod-${mod.role || idx}-title`;
  const modCls = `module module-${mod.role || 'osc'}${mod.span ? ' module-span' : ''}${mod.className ? ' ' + mod.className : ''}`;
  const rightHeader = mod.headerButton
    ? `<button id="${esc(mod.headerButton.id)}" class="btn btn-mini" title="${esc(mod.headerButton.title || '')}">${esc(mod.headerButton.label)}</button>`
    : mod.tag
      ? `<span class="module-tag">${esc(mod.tag)}</span>`
      : '';
  const bodyCls = `module-body${mod.bodyClass ? ' ' + mod.bodyClass : ''}`;
  const bodyContent = mod.html !== undefined
    ? mod.html
    : (mod.subpanels || []).map(renderSubpanel).join('\n');

  return `<section class="${esc(modCls)}" aria-labelledby="${esc(titleId)}">
    <div class="module-header">
      <h2 id="${esc(titleId)}">${esc(mod.title)}</h2>
      ${rightHeader}
    </div>
    <div class="${esc(bodyCls)}">
      ${bodyContent}
    </div>
  </section>`;
}

function renderDeepBlock(block, idx = 0) {
  if (block.kind === 'grid') {
    const inner = (block.blocks || []).map((b, i) => renderDeepBlock(b, i)).join('\n');
    return `<div class="${esc(block.className || 'deep-grid-2')}">${inner}</div>`;
  }
  if (block.kind === 'module') {
    return renderModule(block, idx);
  }
  if (block.kind === 'table') {
    const cols = (block.columns || []).map((c) => `<span>${esc(c)}</span>`).join('');
    return `<div class="${esc(block.headerClass)}">${cols}</div>
      <div id="${esc(block.rowsId)}" class="${esc(block.rowsClass || '')}"></div>`;
  }
  if (block.kind === 'heading') {
    return `<h3 class="deep-section-title">${esc(block.text)}</h3>`;
  }
  if (block.kind === 'container') {
    return `<div id="${esc(block.id)}" class="${esc(block.className || '')}"></div>`;
  }
  if (block.kind === 'subpanel') {
    return renderSubpanel(block);
  }
  if (block.kind === 'html') {
    return block.html || '';
  }
  return '';
}

const PANE_SCOPED_IDS = new Set([
  'btn-toggle-sidebar', 'led-preset-num', 'led-preset-type', 'origin-label', 'origin-dirty',
  'patch-name-input', 'btn-fetch-from', 'btn-resend', 'btn-store-origin', 'store-origin-label',
  'btn-store-to', 'btn-compare-scratch', 'btn-revert-scratch', 'btn-test-note', 'chk-kbd-play',
  'kbd-led', 'kbd-oct-label', 'btn-oct-down', 'btn-oct-up', 'follow-knobs-label',
  'chk-follow-knobs', 'follow-knobs-led', 'btn-randomize', 'btn-import-syx', 'btn-export-syx',
  'file-import-syx', 'action-status', 'workspace-layout', 'bank-sidebar', 'bank-eyebrow',
  'bank-slot-count', 'bank-doc-dot', 'bank-name-input', 'ram-group-select', 'btn-send-bank',
  'btn-fetch-bank', 'bank-synth-strip', 'bank-progress-bar', 'bank-synth-strip-text',
  'bank-progress-text', 'bank-slot-list', 'btn-clear-slot', 'btn-bank-new', 'btn-bank-open',
  'btn-bank-save', 'btn-bank-save-as', 'btn-open-browser', 'btn-bank-export-syx', 'file-open-bank',
  'synth-grid', 'deep-drawer', 'monitor-drawer', 'sysex-byte-count', 'sysex-checksum',
  'sysex-slot-label', 'btn-copy-sysex', 'sysex-hex-preview', 'btn-clear-log', 'midi-log',
  'store-dialog', 'store-form', 'store-slot-select', 'store-bank-select', 'store-patch-select',
  'store-name-input', 'store-also-synth', 'btn-store-cancel', 'btn-store-submit',
  'store-group-dialog', 'store-group-form', 'store-group-range-select', 'btn-store-group-cancel',
  'fetch-dialog', 'btn-fetch-close', 'fetch-preset-select', 'fetch-bank-select',
  'fetch-patch-select', 'btn-fetch-select-only', 'btn-fetch-editbuf', 'btn-fetch-confirm',
  'unsaved-dialog', 'bank-browser-dialog', 'btn-close-browser', 'browser-dest-slot',
  'btn-browser-open-file', 'file-browser-ref', 'browser-bank-list', 'browser-selected-title',
  'browser-selected-meta', 'btn-browser-load-whole', 'browser-patch-list',
]);

function applyPaneIdPrefix(html, idPrefix) {
  if (!idPrefix) return html;
  return html.replace(/\b(id|for)="([^"]+)"/g, (m, attr, val) =>
    PANE_SCOPED_IDS.has(val) ? `${attr}="${idPrefix}-${val}"` : m
  );
}

function renderDeepDive(deepDive) {
  if (!deepDive) return '';
  const tabs = deepDive.tabs || [];
  const tabBtns = tabs
    .map((t, i) => {
      const btnId = t.buttonId ? ` id="${esc(t.buttonId)}"` : '';
      return `<button type="button" class="deep-tab${i === 0 ? ' active' : ''}" data-tab="${esc(t.id)}" role="tab" aria-selected="${i === 0 ? 'true' : 'false'}"${btnId}>${esc(t.label)}</button>`;
    })
    .join('\n');

  const tabPanels = tabs
    .map((t, i) => {
      const panelId = t.panelId || (t.id.startsWith('tab-') ? t.id : `tab-${t.id}`);
      let inner = '';
      if (t.subpanels) {
        const subHtml = t.subpanels.map(renderSubpanel).join('\n');
        inner = t.gridClass ? `<div class="${esc(t.gridClass)}">${subHtml}</div>` : subHtml;
      }
      if (t.blocks) {
        inner += t.blocks.map(renderDeepBlock).join('\n');
      }
      if (t.html) {
        inner += t.html;
      }
      return `<div class="deep-panel${i === 0 ? ' active' : ''}" id="${esc(panelId)}" role="tabpanel">${inner}</div>`;
    })
    .join('\n');

  const badgeHtml = deepDive.badgeId
    ? `<span class="deep-summary-badge" id="${esc(deepDive.badgeId)}">${esc(deepDive.badgeInitial || '')}</span>`
    : '';

  return `<details class="deep-drawer" id="deep-drawer">
    <summary>
      <span>${esc(deepDive.summary)}</span>
      ${badgeHtml}
    </summary>
    <div class="deep-content">
      <div class="deep-tabs" role="tablist" aria-label="Deep Dive Sections">
        ${tabBtns}
      </div>
      <div class="deep-panels">
        ${tabPanels}
      </div>
    </div>
  </details>`;
}

function renderSelectOptions(options) {
  if (!options) return '';
  return options
    .map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`)
    .join('\n');
}

function renderSetupGuideDialogHtml(meta, chrome) {
  const synthName = meta.synthName;
  const filePrefix = meta.filePrefix || 'synth';
  const specFile = chrome.midiSpecFile || `${filePrefix}MidiImplementation.html`;
  const setupGuide = chrome.setupGuide || null;
  if (!setupGuide) return '';

  const setupActions = setupGuide.actions || setupGuide.steps || [];
  const setupNotes = setupGuide.notes || [];
  const setupActionsHtml = setupActions.length
    ? `<div class="setup-guide-section">
        <div class="setup-guide-heading">Check on Synth</div>
        <ul class="setup-guide-list setup-guide-actions">
          ${setupActions.map((s) => `<li>${s}</li>`).join('\n          ')}
        </ul>
      </div>`
    : '';
  const setupNotesHtml = setupNotes.length
    ? `<div class="setup-guide-section setup-guide-section-notes">
        <div class="setup-guide-heading muted">Good to Know</div>
        <ul class="setup-guide-list setup-guide-notes">
          ${setupNotes.map((s) => `<li>${s}</li>`).join('\n          ')}
        </ul>
      </div>`
    : '';

  return `<!-- SYNTH SETUP CHECKLIST DIALOG -->
  <dialog id="setup-guide-dialog" class="modal-dialog modal-compact">
    <div class="modal-shell">
      <div class="modal-header">
        <div>
          <h2>${esc(setupGuide.title || `${synthName} — Front-Panel Setup`)}</h2>
          <p class="modal-subtitle">${esc(setupGuide.intro || `Check these settings on your ${synthName} before editing or storing patches.`)}</p>
        </div>
      </div>
      <div class="stash-body">
        ${setupActionsHtml}
        ${setupNotesHtml}
        <p class="dialog-hint setup-guide-reopen">You can read this again anytime from the <strong>${esc(chrome.brandBadge)} &#9662;</strong> badge at the top left.</p>
      </div>
      <div class="modal-footer-stack">
        <div class="modal-footer-check">
          <label class="dialog-check-row">
            <input type="checkbox" id="chk-setup-dont-show" />
            <span>Don't show automatically next time</span>
          </label>
        </div>
        <div class="modal-footer-split">
          <a class="btn btn-subtle" href="./${esc(specFile)}#sec-2" target="webmidi-spec-${esc(filePrefix)}">Open MIDI Spec</a>
          <button type="button" id="btn-setup-close" class="btn btn-primary">Got It</button>
        </div>
      </div>
    </div>
  </dialog>`;
}

function renderTopbarHtml({ meta, chrome, modes = null, activeModeIndex = 0 }) {
  const synthName = meta.synthName;
  const filePrefix = meta.filePrefix || 'synth';
  const specFile = chrome.midiSpecFile || `${filePrefix}MidiImplementation.html`;
  const fwHtml = chrome.fwBadgeText
    ? ` &middot; <span id="fw-label">${esc(chrome.fwBadgeText)}</span>`
    : '';
  const setupMenuItemHtml = chrome.setupGuide
    ? `<button type="button" id="btn-open-setup-guide" class="badge-menu-item" role="menuitem">Synth Setup…</button>`
    : '';

  const modeSwitchHtml =
    modes && modes.length > 1
      ? `<div class="mode-switch" id="mode-switch" role="group" aria-label="Editor Mode">
          ${modes
            .map(
              (m, i) =>
                `<button type="button" class="mode-switch-btn${i === activeModeIndex ? ' active' : ''}" data-mode-id="${esc(m.id)}" aria-pressed="${i === activeModeIndex ? 'true' : 'false'}" title="${esc(m.title || `Switch to ${m.label} mode`)}">${esc(m.label)}</button>`
            )
            .join('\n          ')}
        </div>`
      : '';

  return `<!-- TOP BRAND & MIDI CONNECTION BAR -->
    <header class="topbar">
      <div class="brand">
        <details class="badge-menu" id="brand-badge-menu">
          <summary class="badge-menu-trigger" title="${esc(synthName)} links (All Editors, Synth Setup, MIDI Spec)">
            <span class="brand-badge" aria-hidden="true">${esc(chrome.brandBadge)}</span>
            <span class="badge-caret" aria-hidden="true">&#9662;</span>
          </summary>
          <div class="badge-menu-popover" role="menu">
            <a class="badge-menu-item" role="menuitem" href="../index.html" target="webmidi-editors-index">All Editors</a>
            ${setupMenuItemHtml}
            <a class="badge-menu-item" role="menuitem" href="./${esc(specFile)}" target="webmidi-spec-${esc(filePrefix)}">Open MIDI Spec</a>
          </div>
        </details>
        <div class="brand-text">
          <h1>${esc(chrome.brandPrefix)} <span class="accent">${esc(chrome.brandAccent)}</span></h1>
          <p class="subtitle">${esc(chrome.subtitle)}${fwHtml}</p>
        </div>
        ${modeSwitchHtml}
      </div>

      <div class="midi-bar">
        <div class="control-group">
          <label class="midi-port-label" for="midi-kbd-in"><span id="led-midi-kbd" class="midi-activity-led" aria-hidden="true"></span>Keyboard</label>
          <select id="midi-kbd-in" title="${esc(chrome.midiKbdTitle || `External MIDI keyboard controller — forwards performance messages to ${synthName} on the selected channel`)}">
            <option value="">— No Keyboard —</option>
          </select>
        </div>

        <div class="control-group">
          <label class="midi-port-label" for="midi-in"><span id="led-midi-in" class="midi-activity-led" aria-hidden="true"></span>From Synth</label>
          <select id="midi-in" title="${esc(chrome.midiInTitle || `Connect to ${synthName} MIDI OUT`)}">
            <option value="">— No Synth Input —</option>
          </select>
        </div>

        <div class="control-group">
          <label class="midi-port-label" for="midi-out"><span id="led-midi-out" class="midi-activity-led" aria-hidden="true"></span>To Synth</label>
          <select id="midi-out" title="${esc(chrome.midiOutTitle || `Connect to ${synthName} MIDI IN`)}">
            <option value="">— No Synth Output —</option>
          </select>
        </div>

        <div class="control-group compact">
          <label for="midi-channel">Channel</label>
          <select id="midi-channel" title="${esc(chrome.midiChannelTitle || `MIDI Channel for ${synthName}`)}"></select>
        </div>

        <button id="btn-refresh-midi" class="btn btn-subtle btn-icon" title="Re-scan MIDI ports" aria-label="Re-scan MIDI ports">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M13.5 8a5.5 5.5 0 1 1-1.5-3.77M12.1 1.7v2.6H9.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>

        <div id="midi-status" class="status-pill status-warn" title="Web MIDI status">
          <span class="led"></span>
          <span class="status-text">Initializing MIDI…</span>
        </div>
      </div>
    </header>

    <div id="midi-banner" class="banner hidden" role="alert"></div>`;
}

function renderWorkspacePaneHtml(driver, idPrefix = '') {
  const { meta, chrome, initTemplates = [] } = driver;
  const synthName = meta.synthName;
  const supportsRanges = meta.supportsRanges !== false;
  const supportsFollowKnobs = Boolean(meta.supportsFollowKnobs);
  const nameInputId = meta.nameInputId || 'patch-name-input';

  const extraUtilityHtml = (chrome.extraUtilityButtons || [])
    .map(
      (b) =>
        `<button id="${esc(b.id)}" class="btn btn-mini${b.className ? ' ' + esc(b.className) : ''}" title="${esc(b.title || '')}">${esc(b.label)}</button>`
    )
    .join('\n');

  const followKnobsHtml = supportsFollowKnobs
    ? `<label class="kbd-toggle" id="follow-knobs-label" for="chk-follow-knobs" title="${esc(chrome.followKnobsTitle || `Animate sliders live when turning knobs on ${synthName}`)}">
        <input type="checkbox" id="chk-follow-knobs" checked />
        <span class="kbd-led" id="follow-knobs-led"></span>
        <span>Follow Knobs</span>
      </label>`
    : '';

  const initButtonsHtml = initTemplates
    .map(
      (t) =>
        `<button id="${esc(t.buttonId)}" class="btn btn-mini" title="${esc(t.title || `Load ${t.label} into the scratch patch`)}">${esc(t.buttonLabel || t.label)}</button>`
    )
    .join('\n');

  const rangeRowHtml = supportsRanges
    ? `<div class="bank-range-row">
        <label for="ram-group-select">Range</label>
        <select id="ram-group-select" title="${esc(chrome.rangeSelectTitle || `Switch to a ${synthName} user range and fetch its patches`)}"></select>
      </div>`
    : '';

  const reservedNoteHtml = chrome.reservedNote
    ? `<div class="bank-reserved-note" title="${esc(chrome.reservedNote.title || '')}">${chrome.reservedNote.html || esc(chrome.reservedNote.text)}</div>`
    : '';

  const modulesHtml = (chrome.layout?.modules || []).map(renderModule).join('\n');
  const deepDiveHtml = renderDeepDive(chrome.layout?.deepDive);
  const extraVoiceHtml = chrome.layout?.extraHtml || '';

  const voiceColumnHtml = `<div class="editor-column">
    <main class="synth-grid" id="synth-grid">
      ${modulesHtml}
    </main>
    ${deepDiveHtml}
    ${extraVoiceHtml}
  </div>`;

  const monitorCfg = chrome.monitor || {};
  const monitorHeaderHtml =
    monitorCfg.headerHtml ||
    `Scratch Patch SysEx Dump${monitorCfg.hasChecksum ? ' &middot; Checksum <code id="sysex-checksum">--</code>' : ''}`;

  const html = `<!-- UNIFIED SCRATCH & STORE TOOLBAR -->
    <section class="toolbar" aria-label="Scratch Buffer and Store Controls">
      <div class="toolbar-left">
        <button id="btn-toggle-sidebar" class="btn btn-subtle" title="Show/hide Patch Group sidebar" aria-pressed="true">&#9776; Group</button>

        <div class="led-display" aria-live="polite">
          <span class="led-digits" id="led-preset-num">${esc(chrome.initialLedDigits || '---')}</span>
          <span class="led-badge ram" id="led-preset-type">USR</span>
        </div>

        <div class="origin-pill" title="${esc(chrome.originTitle || 'Where the current scratch patch was loaded from (edits stay in the scratch patch until you Save or Store)')}">
          <span class="origin-prefix">From</span>
          <span class="origin-label" id="origin-label">Init</span>
          <span class="origin-dirty hidden" id="origin-dirty">&#9679; Edited</span>
        </div>

        <div class="control-group">
          <label for="${esc(nameInputId)}">${esc(chrome.patchNameLabel || 'Patch Name')}</label>
          <input type="text" id="${esc(nameInputId)}" class="patch-name-input" maxlength="40" placeholder="Untitled" title="${esc(chrome.patchNameTitle || 'Patch name')}" />
        </div>

        <button id="btn-fetch-from" class="btn btn-secondary" title="${esc(chrome.fetchBtnTitle || `Fetch a patch from ${synthName} into the scratch patch`)}">Fetch…</button>
      </div>

      <div class="toolbar-right">
        <button id="btn-resend" class="btn btn-subtle" title="${esc(chrome.resendBtnTitle || `Re-send the scratch patch to ${synthName}`)}">Resend</button>
        <button id="btn-store-origin" class="btn btn-primary" title="Save scratch patch to Group slot and store to ${esc(synthName)}">
          <span id="store-origin-label">Store</span>
        </button>
        <button id="btn-store-to" class="btn btn-secondary" title="${esc(chrome.storeToBtnTitle || `Choose a writable slot on ${synthName}`)}">Store To…</button>
      </div>
    </section>

    <!-- UTILITY STRIP -->
    <section class="utility-strip" aria-label="Patch Utilities">
      <div class="utility-group">
        <button id="btn-compare-scratch" class="btn btn-mini btn-compare" title="A/B compare your edits against the loaded original patch (locks panel while comparing)" disabled>Compare</button>
        <button id="btn-revert-scratch" class="btn btn-mini" title="Discard unsaved edits to the scratch patch and revert to the loaded patch" disabled>Revert</button>
        ${extraUtilityHtml}
        <button id="btn-test-note" class="btn btn-mini btn-audition" title="Hold or click to play Middle C (C4) on ${esc(synthName)}">&#9834; Audition C4</button>
        <div class="kbd-controls">
          <label class="kbd-toggle" for="chk-kbd-play" title="Play notes with computer keyboard (/;p0...1 right-to-left). [ / ] shifts octave, Esc = All Notes Off">
            <input type="checkbox" id="chk-kbd-play" checked />
            <span class="kbd-led" id="kbd-led"></span>
            <span>Qwerty Play</span>
            <span class="kbd-oct" id="kbd-oct-label">C3</span>
          </label>
          <button id="btn-oct-down" class="btn btn-mini btn-oct" title="Octave down ([)">&#8722;</button>
          <button id="btn-oct-up" class="btn btn-mini btn-oct" title="Octave up (])">+</button>
        </div>
        ${followKnobsHtml}
      </div>

      <div class="utility-group">
        ${initButtonsHtml}
        <button id="btn-randomize" class="btn btn-mini" title="${esc(chrome.randomizeTitle || 'Generate a musical random patch into the scratch patch')}">Randomize</button>
        <button id="btn-import-syx" class="btn btn-mini" title="${esc(chrome.importSyxTitle || `Import a single or multi-patch ${synthName} .syx file`)}">Import .syx</button>
        <button id="btn-export-syx" class="btn btn-mini" title="Download the current scratch patch as a .syx file">Export .syx</button>
        <input type="file" id="file-import-syx" accept=".syx,.bin,application/octet-stream" class="hidden" />
      </div>

      <div class="toast-slot" id="action-status" aria-live="polite">${esc(chrome.initialStatusText || 'Ready · Live editing active')}</div>
    </section>

    <!-- MAIN WORKSPACE (PATCH GROUP SIDEBAR + VOICE PANEL) -->
    <div class="workspace-layout" id="workspace-layout">
      <aside class="bank-sidebar" id="bank-sidebar" aria-label="${esc(chrome.sidebarAriaLabel || 'Patch Group Manager')}">
        <div class="bank-header">
          <div class="bank-title-row">
            <span class="bank-eyebrow" id="bank-eyebrow">${esc(chrome.eyebrow || 'PATCH GROUP')}</span>
            <span class="bank-count" id="bank-slot-count">0 / 0</span>
          </div>
          <div class="bank-file-row">
            <button type="button" class="doc-dot dirty" id="bank-doc-dot" aria-label="Document save status"></button>
            <input type="text" id="bank-name-input" class="bank-name-input unlinked" maxlength="64" placeholder="${esc(chrome.filenamePlaceholder || `${meta.filePrefix}-group.json`)}" aria-label="Group filename" />
          </div>
          ${rangeRowHtml}
        </div>

        <div class="bank-hw-actions">
          <button id="btn-send-bank" class="btn btn-bank-send" title="${esc(chrome.storeBankTitle || `Store populated slots to ${synthName}`)}">Store &rarr; Synth</button>
          <button id="btn-fetch-bank" class="btn btn-secondary" title="${esc(chrome.fetchBankTitle || `Fetch slots from ${synthName}`)}">Fetch &larr; Synth</button>
        </div>

        <div class="bank-synth-strip" id="bank-synth-strip" aria-live="polite">
          <div class="bank-progress-bar" id="bank-progress-bar"></div>
          <span class="bank-synth-strip-text" id="bank-synth-strip-text"></span>
          <span class="bank-progress-text hidden" id="bank-progress-text">Syncing…</span>
        </div>

        <div class="bank-list-header" aria-hidden="true">
          <span>Slot</span>
          <span>Patch</span>
          <div class="bank-list-col-icons">
            <span class="col-icon" title="Group slot &amp; Disk file (Green = saved to disk · Green+dot = in Group slot, unsaved to disk · Red = click to save Scratch into Group slot)">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="2" y="2.5" width="12" height="8.5" rx="1.2"/>
                <path d="M5.5 13.5h5M8 11v2.5"/>
              </svg>
            </span>
            <span class="col-icon" title="${esc(synthName)} slot (Green = matches ${esc(synthName)} slot · Red = click to store into ${esc(synthName)} slot)">
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4">
                <rect x="1.5" y="3" width="13" height="10" rx="1.2"/>
                <path d="M5.5 3v10M9.5 3v10"/>
                <rect x="4.3" y="3" width="2.2" height="5.5" fill="currentColor"/>
                <rect x="8.3" y="3" width="2.2" height="5.5" fill="currentColor"/>
              </svg>
            </span>
          </div>
        </div>

        <div class="bank-slot-list" id="bank-slot-list" role="listbox" aria-label="Working Slots"></div>
        ${reservedNoteHtml}

        <div class="bank-slot-tools">
          <button id="btn-clear-slot" class="btn btn-mini" title="Clear highlighted sidebar slot to empty">Clear</button>
        </div>

        <div class="bank-file-actions">
          <div class="bank-action-row">
            <button id="btn-bank-new" class="btn btn-mini" title="Start a fresh empty patch group">New</button>
            <button id="btn-bank-open" class="btn btn-mini" title="Open a .json or .syx patch group from your music drive">Open…</button>
            <button id="btn-bank-save" class="btn btn-mini btn-bank-save" title="Save patch group to disk (Cmd/Ctrl+S)">Save</button>
            <button id="btn-bank-save-as" class="btn btn-mini" title="Save a new patch group JSON file to disk">Save As…</button>
          </div>
          <div class="bank-action-row">
            <button id="btn-open-browser" class="btn btn-mini btn-archive" title="Open a .json or .syx group from disk to audition and pull individual patches into your active group">Pull from File…</button>
            <button id="btn-bank-export-syx" class="btn btn-mini" title="${esc(chrome.exportBankSyxTitle || 'Export this patch group as a multi-patch .syx file')}">Export .syx</button>
          </div>
          <input type="file" id="file-open-bank" accept=".json,.syx,.bin,application/json,application/octet-stream" class="hidden" />
        </div>
      </aside>

      ${voiceColumnHtml}
    </div>

    <!-- SYSEX INSPECTOR & MIDI MONITOR -->
    <details class="monitor-drawer" id="monitor-drawer">
      <summary>
        <span>SysEx Inspector &amp; MIDI Activity Log</span>
        <span class="monitor-summary-right">
          <span id="sysex-byte-count">${esc(monitorCfg.byteCountText || '')}</span>
        </span>
      </summary>
      <div class="monitor-content">
        <div class="sysex-box">
          <div class="sysex-box-header">
            <span>${monitorHeaderHtml}</span>
            <button id="btn-copy-sysex" class="btn btn-mini">Copy Hex</button>
          </div>
          <code id="sysex-hex-preview" class="hex-preview"></code>
        </div>
        <div class="log-box">
          <div class="log-box-header">
            <span>MIDI Traffic</span>
            <button id="btn-clear-log" class="btn btn-mini">Clear</button>
          </div>
          <div id="midi-log" class="midi-log" role="log" aria-live="off"></div>
        </div>
      </div>
    </details>`;
  return applyPaneIdPrefix(html, idPrefix);
}

function renderPaneDialogsHtml(driver, idPrefix = '') {
  const { meta, chrome, midi: midiApi = {} } = driver;
  const synthName = meta.synthName;
  const supportsRanges = meta.supportsRanges !== false;
  const supportsStoreToRange =
    meta.supportsStoreToRange !== undefined ? Boolean(meta.supportsStoreToRange) : supportsRanges;
  const hasEditBufFetch = Boolean(midiApi.requestEditBufferFetch);

  const storeCfg = chrome.storeDialog || {};
  const storePickerHtml =
    storeCfg.picker === '1d'
      ? `<div class="control-group">
          <label for="store-slot-select">${esc(storeCfg.slotLabel || 'Destination Slot')}</label>
          <select id="store-slot-select"></select>
        </div>`
      : `<div class="dialog-row-2">
          <div class="control-group">
            <label for="store-bank-select">${esc(storeCfg.bankLabel || 'Bank')}</label>
            <select id="store-bank-select">${renderSelectOptions(storeCfg.bankOptions)}</select>
          </div>
          <div class="control-group">
            <label for="store-patch-select">${esc(storeCfg.patchLabel || 'Patch')}</label>
            <select id="store-patch-select"></select>
          </div>
        </div>`;

  const fetchCfg = chrome.fetchDialog || {};
  const fetchPickerHtml =
    fetchCfg.picker === '1d'
      ? `<div class="control-group">
          <label for="fetch-preset-select">${esc(fetchCfg.slotLabel || `Preset on ${synthName}`)}</label>
          <select id="fetch-preset-select"></select>
        </div>`
      : `<div class="dialog-row-2">
          <div class="control-group">
            <label for="fetch-bank-select">${esc(fetchCfg.bankLabel || 'Bank')}</label>
            <select id="fetch-bank-select">${renderSelectOptions(fetchCfg.bankOptions)}</select>
          </div>
          <div class="control-group">
            <label for="fetch-patch-select">${esc(fetchCfg.patchLabel || 'Patch')}</label>
            <select id="fetch-patch-select"></select>
          </div>
        </div>`;

  const fetchFooterLeftHtml = hasEditBufFetch
    ? `<div class="modal-footer-group">
        <button type="button" id="btn-fetch-select-only" class="btn btn-subtle" title="${esc(fetchCfg.selectOnlyTitle || `Select on ${synthName} without changing Scratch`)}">${esc(fetchCfg.selectOnlyLabel || `Select on ${synthName}`)}</button>
        <button type="button" id="btn-fetch-editbuf" class="btn btn-secondary" title="${esc(fetchCfg.editBufTitle || 'Request current live Edit Buffer')}">Fetch Edit Buf</button>
      </div>`
    : `<button type="button" id="btn-fetch-select-only" class="btn btn-subtle" title="${esc(fetchCfg.selectOnlyTitle || `Select on ${synthName} without changing Scratch`)}">${esc(fetchCfg.selectOnlyLabel || `Select on ${synthName}`)}</button>`;

  const storeGroupDialogHtml = supportsStoreToRange
    ? `<dialog id="store-group-dialog" class="modal-dialog modal-compact">
        <form method="dialog" class="modal-shell" id="store-group-form">
          <div class="modal-header">
            <div>
              <h2>Store Patch Group To…</h2>
              <p class="modal-subtitle">${esc(chrome.storeGroupDialog?.subtitle || `Write all slots in this patch group to any ${synthName} user range.`)}</p>
            </div>
          </div>
          <div class="stash-body">
            <div class="control-group">
              <label for="store-group-range-select">Destination Range</label>
              <select id="store-group-range-select"></select>
            </div>
            ${chrome.storeGroupDialog?.hintHtml ? `<p class="dialog-hint">${chrome.storeGroupDialog.hintHtml}</p>` : ''}
          </div>
          <div class="modal-footer">
            <button type="button" id="btn-store-group-cancel" class="btn btn-subtle">Cancel</button>
            <button type="submit" class="btn btn-primary">Store Group</button>
          </div>
        </form>
      </dialog>`
    : '';

  const html = `<!-- STORE TO USER SLOT DIALOG -->
  <dialog id="store-dialog" class="modal-dialog modal-compact">
    <form method="dialog" class="modal-shell" id="store-form">
      <div class="modal-header">
        <div>
          <h2>${esc(storeCfg.title || `Store Patch to ${synthName}`)}</h2>
          <p class="modal-subtitle">${esc(storeCfg.subtitle || '')}</p>
        </div>
      </div>
      <div class="stash-body">
        ${storePickerHtml}
        <div class="control-group">
          <label for="store-name-input">${esc(chrome.patchNameLabel || 'Patch Name')}</label>
          <input type="text" id="store-name-input" class="text-input" maxlength="40" placeholder="Untitled" />
        </div>
        ${storeCfg.hintHtml ? `<p class="dialog-hint">${storeCfg.hintHtml}</p>` : ''}
      </div>
      <div class="modal-footer-stack">
        <div class="modal-footer-check">
          <label class="dialog-check-row">
            <input type="checkbox" id="store-also-synth" checked />
            <span>Also store to ${esc(synthName)} slot</span>
          </label>
        </div>
        <div class="modal-footer">
          <button type="button" id="btn-store-cancel" class="btn btn-subtle">Cancel</button>
          <button type="submit" id="btn-store-submit" class="btn btn-primary">Store Patch</button>
        </div>
      </div>
    </form>
  </dialog>

  ${storeGroupDialogHtml}

  <!-- FETCH FROM SYNTH DIALOG -->
  <dialog id="fetch-dialog" class="modal-dialog modal-compact">
    <div class="modal-shell">
      <div class="modal-header">
        <div>
          <h2>${esc(fetchCfg.title || `Fetch from ${synthName}`)}</h2>
          <p class="modal-subtitle">${esc(fetchCfg.subtitle || '')}</p>
        </div>
        <button type="button" id="btn-fetch-close" class="btn btn-subtle">Close</button>
      </div>
      <div class="stash-body">
        ${fetchPickerHtml}
      </div>
      <div class="modal-footer-split">
        ${fetchFooterLeftHtml}
        <button type="button" id="btn-fetch-confirm" class="btn btn-primary">Fetch into Scratch</button>
      </div>
    </div>
  </dialog>

  <!-- UNSAVED CHANGES DIALOG -->
  <dialog id="unsaved-dialog" class="modal-dialog modal-compact">
    <div class="modal-shell">
      <div class="modal-header">
        <div>
          <h2>Unsaved Scratch Changes</h2>
        </div>
      </div>
      <div class="stash-body">
        <p class="dialog-hint" data-role="unsaved-msg"></p>
      </div>
      <div class="modal-footer-stack">
        <div class="modal-footer-check hidden" data-role="unsaved-check-row">
          <label class="dialog-check-row">
            <input type="checkbox" data-role="unsaved-check" checked />
            <span data-role="unsaved-check-label">Also store to ${esc(synthName)} slot</span>
          </label>
        </div>
        <div class="modal-footer-split">
          <button type="button" class="btn btn-danger" data-action="discard">Discard Changes</button>
          <div class="modal-footer-group">
            <button type="button" class="btn btn-subtle" data-action="cancel">Cancel</button>
            <button type="button" class="btn btn-secondary" data-action="store-as">Save To…</button>
            <button type="button" class="btn btn-primary" data-action="store-origin">Save in Group</button>
          </div>
        </div>
      </div>
    </div>
  </dialog>

  <!-- PULL PATCHES FROM FILE DIALOG -->
  <dialog id="bank-browser-dialog" class="modal-dialog">
    <div class="modal-shell">
      <div class="modal-header">
        <div>
          <h2>Pull Patches from File</h2>
          <p class="modal-subtitle">${esc(chrome.archiveBrowserSubtitle || `Audition patches on ${synthName} or pull favorites from .json / .syx files into your active patch group.`)}</p>
        </div>
        <button id="btn-close-browser" class="btn btn-subtle" aria-label="Close">Close</button>
      </div>

      <div class="modal-toolbar">
        <div class="control-group">
          <label for="browser-dest-slot">Pull Destination Slot</label>
          <select id="browser-dest-slot"></select>
        </div>

        <button id="btn-browser-open-file" class="btn btn-secondary" title="Browse a .json or .syx patch group from your music drive without replacing your active group">Open File from Disk…</button>
        <input type="file" id="file-browser-ref" accept=".json,.syx,.bin,application/json,application/octet-stream" class="hidden" />
      </div>

      <div class="browser-split">
        <div class="browser-list-col">
          <div class="browser-col-title">Opened Files</div>
          <div id="browser-bank-list" class="browser-bank-list"></div>
        </div>
        <div class="browser-slots-col">
          <div class="browser-slots-header">
            <div>
              <strong id="browser-selected-title">Select a file</strong>
              <span id="browser-selected-meta" class="browser-meta"></span>
            </div>
            <div class="browser-slots-actions">
              <button id="btn-browser-load-whole" class="btn btn-mini" disabled title="Replace your active working group with this entire group">Load Entire Group</button>
            </div>
          </div>
          <div id="browser-patch-list" class="browser-patch-list"></div>
        </div>
      </div>
    </div>
  </dialog>`;
  return applyPaneIdPrefix(html, idPrefix);
}

export function renderEditorChromeHtml(driver) {
  return `<div class="chassis">
    ${renderTopbarHtml({ meta: driver.meta, chrome: driver.chrome })}
    ${renderWorkspacePaneHtml(driver, '')}
  </div>
  ${renderPaneDialogsHtml(driver, '')}
  ${renderSetupGuideDialogHtml(driver.meta, driver.chrome)}`;
}

export function renderMultiModeChromeHtml({ shared, modes, activeModeIndex = 0 }) {
  const facesHtml = modes
    .map(
      (m, i) => `<div class="mode-face${i === activeModeIndex ? ' active' : ' inactive'}" id="mode-face-${esc(m.id)}" data-mode-id="${esc(m.id)}">
        ${renderWorkspacePaneHtml(m.driver, m.idPrefix || '')}
      </div>`
    )
    .join('\n      ');
  const dialogsHtml = modes.map((m) => renderPaneDialogsHtml(m.driver, m.idPrefix || '')).join('\n  ');
  return `<div class="chassis">
    ${renderTopbarHtml({ meta: shared.meta, chrome: shared.chrome, modes, activeModeIndex })}
    <div class="mode-stage" id="mode-stage">
      <div class="mode-flipper" id="mode-flipper">
      ${facesHtml}
      </div>
    </div>
  </div>
  ${dialogsHtml}
  ${renderSetupGuideDialogHtml(shared.meta, shared.chrome)}`;
}

function bindBadgeMenu() {
  const badgeMenu = document.getElementById('brand-badge-menu');
  if (!badgeMenu) return;
  const summary = badgeMenu.querySelector?.('summary');
  summary?.addEventListener('click', () => summary.blur?.());
  badgeMenu.addEventListener('click', (e) => {
    if (e.target?.closest?.('.badge-menu-item')) {
      badgeMenu.open = false;
    }
  });
  document.addEventListener('click', (e) => {
    if (badgeMenu.open && !badgeMenu.contains?.(e.target)) {
      badgeMenu.open = false;
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && badgeMenu.open) {
      badgeMenu.open = false;
    }
  });
}

export function mountEditorChrome(driver, rootEl = document.getElementById('editor-root')) {
  if (!rootEl) {
    throw new Error('mountEditorChrome: missing #editor-root container');
  }
  rootEl.innerHTML = renderEditorChromeHtml(driver);
  bindBadgeMenu();
  return rootEl;
}

export function mountMultiModeChrome(config, rootEl = document.getElementById('editor-root')) {
  if (!rootEl) {
    throw new Error('mountMultiModeChrome: missing #editor-root container');
  }
  rootEl.innerHTML = renderMultiModeChromeHtml(config);
  bindBadgeMenu();
  return rootEl;
}
