/**
 * Shared Parameter Control Builder, Visual Sync & 3-State A/B Badge Controller
 *
 * Renders slider, toggle, bitmask, segmented, and select parameter controls into
 * [data-section][data-group] panels and manages per-parameter 3-state badges:
 *   neutral -> amber (.modified) -> grey-green (.reverted with stashed edit).
 */

export function createParamControls({
  parameters,
  getId,
  getDomId = (_p, id) => `param-${id}`,
  getContainer = (p) =>
    document.querySelector(`[data-section="${p.section}"][data-group="${p.group}"]`),
  getBadgeText,
  getCompactBadgeText = null,
  getTooltip = (p, { badgeText, isSlider }) =>
    `${badgeText ? badgeText + ' ' : ''}${p.name}${p.hint ? ' — ' + p.hint : ''}${isSlider ? ' (Double-click to reset)' : ''}`,
  formatValue,
  getDefaultValue,
  getValue,
  getCleanValue,
  isComparing,
  onChange,
  setActionStatus,
}) {
  const paramById = new Map(parameters.map((p) => [getId(p), p]));
  const updaters = new Map();
  const rows = new Map();
  const labelSpans = new Map();
  const stashedEdits = new Map();

  function updateBadge(p, id, badgeEl, displayedVal) {
    if (!badgeEl) return;
    const cleanVal = getCleanValue(id);
    if (isComparing()) {
      const edited = getValue(id) !== cleanVal;
      badgeEl.classList.remove('modified');
      badgeEl.classList.toggle('reverted', edited);
      badgeEl.title = edited ? 'Viewing original value (Compare mode)' : '';
      return;
    }
    const isDiff = displayedVal !== cleanVal;
    const hasStash = !isDiff && stashedEdits.has(id);
    badgeEl.classList.toggle('modified', isDiff);
    badgeEl.classList.toggle('reverted', hasStash);
    if (isDiff) {
      badgeEl.title = `Modified (orig ${formatValue(p, cleanVal)}) — click badge to revert`;
    } else if (hasStash) {
      badgeEl.title = `At original — click badge to reclaim edit (${formatValue(p, stashedEdits.get(id))})`;
    } else {
      badgeEl.title = '';
    }
  }

  function toggleAB(id) {
    if (isComparing()) return;
    const p = paramById.get(id);
    if (!p) return;
    const cleanVal = getCleanValue(id);
    const curVal = getValue(id);

    if (curVal !== cleanVal) {
      stashedEdits.set(id, curVal);
      onChange(id, cleanVal, { immediate: true, keepStash: true, fromBadge: true });
      setActionStatus?.(`${p.shortName}: original (${formatValue(p, cleanVal)}) — click badge to reclaim`);
    } else if (stashedEdits.has(id)) {
      const reclaimed = stashedEdits.get(id);
      stashedEdits.delete(id);
      onChange(id, reclaimed, { immediate: true, keepStash: false, fromBadge: true });
      setActionStatus?.(`${p.shortName}: reclaimed edit (${formatValue(p, reclaimed)})`);
    }
  }

  function wireBadge(badgeEl, id) {
    if (!badgeEl) return;
    badgeEl.addEventListener('click', (e) => {
      if (!badgeEl.classList.contains('modified') && !badgeEl.classList.contains('reverted')) return;
      e.preventDefault();
      e.stopPropagation();
      toggleAB(id);
    });
  }

  function build() {
    for (const p of parameters) {
      if (p.inlineWithSlider) continue;
      const container = getContainer(p);
      if (!container) continue;

      const id = getId(p);
      const domId = getDomId(p, id);
      const badgeText = getBadgeText(p);
      const ctrlType = p.control || p.type;
      const tip = getTooltip(p, { badgeText, isSlider: ctrlType === 'slider' });

      if (ctrlType === 'slider') {
        const row = document.createElement('div');
        row.className = 'param-slider-row';
        row.title = tip;

        const labelRow = document.createElement('div');
        labelRow.className = 'param-label-row';

        const nameEl = document.createElement('label');
        nameEl.className = 'param-name';
        nameEl.htmlFor = domId;
        const badgeEl = document.createElement('span');
        badgeEl.className = 'param-num';
        badgeEl.textContent = badgeText;
        const textSpan = document.createElement('span');
        textSpan.textContent = p.shortName;
        nameEl.append(badgeEl, textSpan);
        labelSpans.set(id, textSpan);
        wireBadge(badgeEl, id);

        const valSpan = document.createElement('span');
        valSpan.className = 'param-value';

        labelRow.append(nameEl, valSpan);

        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'max-slider';
        if (p.bipolar) input.classList.add('bipolar');
        input.id = domId;
        input.min = String(p.min);
        input.max = String(p.max);
        input.step = '1';

        const toSlider = (hwVal) => (p.invertSlider ? p.max + p.min - hwVal : hwVal);
        const fromSlider = (slVal) => (p.invertSlider ? p.max + p.min - slVal : slVal);

        const syncSlider = (val) => {
          const sl = toSlider(val);
          input.value = String(sl);
          const span = p.max - p.min;
          const pct = span === 0 ? 0 : ((sl - p.min) / span) * 100;
          input.style.setProperty('--pct', `${pct}%`);
          valSpan.textContent = formatValue(p, val);
          updateBadge(p, id, badgeEl, val);
        };

        input.addEventListener('input', () =>
          onChange(id, fromSlider(Number(input.value)), { immediate: false, keepStash: false, fromBadge: false })
        );
        input.addEventListener('change', () =>
          onChange(id, fromSlider(Number(input.value)), { immediate: true, keepStash: false, fromBadge: false })
        );
        input.addEventListener('dblclick', () =>
          onChange(id, getDefaultValue(p), { immediate: true, keepStash: false, fromBadge: false })
        );

        row.append(labelRow);

        const tp = p.inlineToggleId ? paramById.get(p.inlineToggleId) : null;
        if (tp) {
          const tId = getId(tp);
          const tDomId = getDomId(tp, tId);
          const tBadgeText = getBadgeText(tp);
          const tBtn = document.createElement('button');
          tBtn.type = 'button';
          tBtn.className = 'inline-toggle-btn';
          tBtn.id = tDomId;
          tBtn.title = getTooltip(tp, { badgeText: tBadgeText, isSlider: false });
          tBtn.innerHTML = `<span class="param-num">${tBadgeText}</span><span class="toggle-led" aria-hidden="true"></span>`;
          const tBadgeEl = tBtn.querySelector('.param-num');
          wireBadge(tBadgeEl, tId);

          const syncInlineToggle = (val) => {
            const on = Boolean(val);
            tBtn.classList.toggle('active', on);
            tBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
            updateBadge(tp, tId, tBadgeEl, val);
          };
          tBtn.addEventListener('click', () =>
            onChange(tId, getValue(tId) ? 0 : 1, { immediate: true, keepStash: false, fromBadge: false })
          );

          const trackRow = document.createElement('div');
          trackRow.className = 'param-slider-track-row';
          trackRow.append(tBtn, input);
          row.append(trackRow);
          updaters.set(tId, syncInlineToggle);
          rows.set(tId, tBtn);
        } else {
          row.append(input);
        }

        container.appendChild(row);
        updaters.set(id, syncSlider);
        rows.set(id, row);
      } else if (ctrlType === 'toggle') {
        const compact = Boolean(getCompactBadgeText && container.classList.contains('switch-row'));
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'toggle-btn';
        btn.id = domId;
        btn.title = tip;
        btn.innerHTML = compact
          ? `<span class="toggle-left"><span class="param-num param-num-mini">${getCompactBadgeText(p)}</span><span>${p.shortName}</span></span><span class="toggle-led" aria-hidden="true"></span>`
          : `<span class="toggle-left"><span class="param-num">${badgeText}</span><span>${p.shortName}</span></span><span class="toggle-led" aria-hidden="true"></span>`;
        const badgeEl = btn.querySelector('.param-num');
        wireBadge(badgeEl, id);

        const syncToggle = (val) => {
          const on = Boolean(val);
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          updateBadge(p, id, badgeEl, val);
        };
        btn.addEventListener('click', () =>
          onChange(id, getValue(id) ? 0 : 1, { immediate: true, keepStash: false, fromBadge: false })
        );

        container.appendChild(btn);
        updaters.set(id, syncToggle);
        rows.set(id, btn);
      } else if (ctrlType === 'header-toggle') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'subpanel-toggle-btn';
        btn.id = domId;
        btn.title = tip;
        const onLbl = p.onLabel || 'On';
        const offLbl = p.offLabel || 'Off';
        btn.innerHTML = `<span class="param-num param-num-mini">${badgeText}</span><span class="subpanel-toggle-label">${onLbl}</span><span class="toggle-led" aria-hidden="true"></span>`;
        const badgeEl = btn.querySelector('.param-num');
        const lblEl = btn.querySelector('.subpanel-toggle-label');
        wireBadge(badgeEl, id);

        const syncHeaderToggle = (val) => {
          const on = Boolean(val);
          btn.classList.toggle('active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          if (lblEl) lblEl.textContent = on ? onLbl : offLbl;
          updateBadge(p, id, badgeEl, val);
        };
        btn.addEventListener('click', () =>
          onChange(id, getValue(id) ? 0 : 1, { immediate: true, keepStash: false, fromBadge: false })
        );

        container.appendChild(btn);
        updaters.set(id, syncHeaderToggle);
        rows.set(id, btn);
      } else if (ctrlType === 'bitmask') {
        const row = document.createElement('div');
        row.className = 'bitmask-row';
        row.title = tip;

        const lbl = document.createElement('span');
        lbl.className = 'param-name';
        lbl.innerHTML = `<span class="param-num">${badgeText}</span><span>${p.shortName}</span>`;
        const badgeEl = lbl.querySelector('.param-num');
        wireBadge(badgeEl, id);

        const btnWrap = document.createElement('div');
        btnWrap.className = 'bitmask-buttons';

        const buttons = p.options.map((optLabel, bitIdx) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'toggle-btn';
          b.innerHTML = `<span>${optLabel}</span><span class="toggle-led" aria-hidden="true"></span>`;
          b.addEventListener('click', () => {
            const cur = getValue(id) ?? 0;
            onChange(id, cur ^ (1 << bitIdx), { immediate: true, keepStash: false, fromBadge: false });
          });
          btnWrap.appendChild(b);
          return b;
        });

        const syncBits = (val) => {
          buttons.forEach((b, bitIdx) => b.setAttribute('aria-pressed', val & (1 << bitIdx) ? 'true' : 'false'));
          updateBadge(p, id, badgeEl, val);
        };

        row.append(lbl, btnWrap);
        container.appendChild(row);
        updaters.set(id, syncBits);
        rows.set(id, row);
      } else if (ctrlType === 'segmented') {
        const stacked = p.options.length > 4;
        const row = document.createElement('div');
        row.className = stacked ? 'bitmask-row' : 'param-segmented-row';
        row.title = tip;

        const lbl = document.createElement('span');
        lbl.className = 'param-name';
        lbl.innerHTML = `<span class="param-num">${badgeText}</span><span>${p.shortName}</span>`;
        const badgeEl = lbl.querySelector('.param-num');
        wireBadge(badgeEl, id);

        const group = document.createElement('div');
        group.className = 'segmented-control';
        group.setAttribute('role', 'group');

        const buttons = p.options.map((optLabel, idx) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'seg-btn';
          b.textContent = optLabel;
          if (stacked) b.style.flex = '1';
          b.addEventListener('click', () =>
            onChange(id, idx, { immediate: true, keepStash: false, fromBadge: false })
          );
          group.appendChild(b);
          return b;
        });

        const syncSeg = (val) => {
          buttons.forEach((b, idx) => b.setAttribute('aria-pressed', idx === val ? 'true' : 'false'));
          updateBadge(p, id, badgeEl, val);
        };

        row.append(lbl, group);
        container.appendChild(row);
        updaters.set(id, syncSeg);
        rows.set(id, row);
      } else if (ctrlType === 'select') {
        const row = document.createElement('div');
        row.className = 'param-select-row';
        row.title = tip;

        const lbl = document.createElement('label');
        lbl.className = 'param-name';
        lbl.htmlFor = domId;
        lbl.innerHTML = `<span class="param-num">${badgeText}</span><span>${p.shortName}</span>`;
        const badgeEl = lbl.querySelector('.param-num');
        wireBadge(badgeEl, id);

        const sel = document.createElement('select');
        sel.className = 'param-select';
        sel.id = domId;
        const startIdx = p.minOptionIndex ?? 0;
        for (let i = startIdx; i < p.options.length; i++) {
          const opt = document.createElement('option');
          opt.value = String(i);
          opt.textContent = p.options[i];
          sel.appendChild(opt);
        }

        const syncSel = (val) => {
          sel.value = String(val);
          updateBadge(p, id, badgeEl, val);
        };
        sel.addEventListener('change', () => {
          onChange(id, Number(sel.value), { immediate: true, keepStash: false, fromBadge: false });
          sel.blur();
        });

        row.append(lbl, sel);
        container.appendChild(row);
        updaters.set(id, syncSel);
        rows.set(id, row);
      }
    }
  }

  function syncOne(id, val) {
    const fn = updaters.get(id);
    if (fn) fn(val);
  }

  function syncAll(getDisplayVal) {
    for (const p of parameters) {
      const id = getId(p);
      const val = getDisplayVal
        ? getDisplayVal(id)
        : isComparing()
          ? getCleanValue(id)
          : getValue(id);
      syncOne(id, val);
    }
  }

  function clearStash() {
    stashedEdits.clear();
  }

  function deleteStash(id) {
    stashedEdits.delete(id);
  }

  function setVisible(id, visible) {
    const el = rows.get(id);
    if (el) el.classList.toggle('hidden', !visible);
  }

  function setDimmed(id, dimmed) {
    const el = rows.get(id);
    if (el) el.classList.toggle('param-dimmed', Boolean(dimmed));
  }

  function setLabel(id, text) {
    const span = labelSpans.get(id);
    if (span) span.textContent = text;
  }

  return {
    build,
    syncOne,
    syncAll,
    clearStash,
    deleteStash,
    toggleAB,
    setVisible,
    setDimmed,
    setLabel,
  };
}
