/**
 * Shared Patch Group Sidebar Controller
 *
 * Renders the Option C two-column dot matrix (Group/Disk vs. Synth slot),
 * in-place fixed-height Synth sync & transfer progress strip, drag-to-swap,
 * inline slot renaming, unified filename bar wiring, and Alt-key Store Group To… preview.
 */

export function suggestGroupFilename(prefix, bank, rangeInfo, sanitizeFilename) {
  const trimmed = (bank?.name || '').trim();
  if (!trimmed || (rangeInfo?.label && trimmed === rangeInfo.label)) {
    const tag = rangeInfo?.shortLabel ? sanitizeFilename(rangeInfo.shortLabel) : 'group';
    return `${prefix}-${tag}.json`;
  }
  const base = trimmed.replace(/\.json$/i, '');
  return `${sanitizeFilename(base)}.json`;
}

export function createGroupSidebar(config) {
  const {
    synthName,
    elements,
    state,
    getWorkingBank,
    getRangeInfo,
    getSlotEntries,
    getActiveSlotKey,
    onUpdateFileStatus,
    onPopulateBrowserDest = null,
    onSelectSlot,
    onSaveScratchToSlot,
    onStoreSlotToSynth,
    onCommitRename,
    onSwapSlots,
    onClearSlot = null,
    confirmClearSlot = null,
    onFilenameInput,
    onFilenameEnter,
    supportsStoreToRange = true,
  } = config;

  function beginInlineRename(entry, nameSpan) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'slot-name-input';
    input.maxLength = 40;
    input.value = entry.slot?.name || entry.slot?.patch?.name || '';
    input.placeholder = 'Patch name…';
    nameSpan.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    const finish = (commit) => {
      if (finished) return;
      finished = true;
      if (commit) {
        onCommitRename(entry.key, input.value.trim().slice(0, 40));
      }
      render();
    };

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      }
      e.stopPropagation();
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
  }

  function render() {
    const bank = getWorkingBank();
    if (!bank) return;

    const entries = getSlotEntries(bank);
    const rangeInfo = getRangeInfo(bank);
    let populated = 0;
    let unsynced = 0;
    for (const e of entries) {
      const needsClear = Boolean(e.empty && (e.synthNeedsClear ?? e.slot?.synthNeedsClear));
      if (!e.empty) {
        populated++;
        if (!e.synced) unsynced++;
      } else if (needsClear) {
        unsynced++;
      }
    }

    if (elements.ramGroupSelect && bank.groupId !== undefined) {
      elements.ramGroupSelect.value = String(bank.groupId);
    }
    if (elements.bankSlotCount) {
      elements.bankSlotCount.textContent = `${populated} / ${entries.length}`;
    }
    if (elements.archiveCount) {
      elements.archiveCount.textContent = String(state.archives?.length ?? 0);
    }
    onUpdateFileStatus?.();
    if (elements.btnPasteSlot) {
      elements.btnPasteSlot.disabled = !state.copiedSlot;
    }

    // Permanent 1-line Synth sync status strip (zero layout jump)
    if (elements.bankSynthStrip && elements.bankSynthStripText) {
      const shortLbl = rangeInfo?.shortLabel || '';
      const baseClass =
        unsynced > 0
          ? 'bank-synth-strip differs'
          : populated > 0
            ? 'bank-synth-strip synced'
            : 'bank-synth-strip';
      elements.bankSynthStrip.className = state.bankTransferActive ? `${baseClass} transferring` : baseClass;
      if (unsynced > 0) {
        elements.bankSynthStripText.textContent =
          populated > 0 && unsynced < populated
            ? `${unsynced} of ${populated} not in synth`
            : `${unsynced} not in synth`;
        elements.bankSynthStrip.title = `${unsynced} Group slot(s) out of sync with ${synthName} slots ${shortLbl}`.trim();
      } else if (populated > 0) {
        elements.bankSynthStripText.textContent = shortLbl ? `✓ Synth ${shortLbl} synced` : '✓ Synth synced';
        elements.bankSynthStrip.title = `All ${populated} populated slots match ${synthName} slots ${shortLbl}`.trim();
      } else {
        elements.bankSynthStripText.textContent = shortLbl ? `Empty group (${shortLbl})` : 'Empty group';
        elements.bankSynthStrip.title = 'No populated patches in this group';
      }
    }

    onPopulateBrowserDest?.(entries);

    const activeKey = getActiveSlotKey(bank);
    const activeEntry = activeKey !== null ? entries.find((e) => e.key === activeKey) || null : null;
    if (elements.btnClearSlot) {
      elements.btnClearSlot.disabled = !activeEntry || activeEntry.empty;
    }
    let dragSourceKey = null;
    elements.bankSlotList.innerHTML = '';

    for (const entry of entries) {
      const isActive = activeKey !== null && entry.key === activeKey;
      const isActiveDirty = isActive && Boolean(state.scratchDirty);
      const needsClear = Boolean(entry.empty && (entry.synthNeedsClear ?? entry.slot?.synthNeedsClear));
      const code = entry.code;

      const rowNotes = [];
      if (isActiveDirty) rowNotes.push('Unsaved Scratch edits');
      else if (!entry.empty && !entry.diskSynced) rowNotes.push('Not saved to disk file');
      if (!entry.empty && !entry.synced) rowNotes.push(`Not stored in ${synthName} slot`);
      else if (needsClear) rowNotes.push(`Cleared — not yet stored to ${synthName} slot`);

      const row = document.createElement('div');
      row.className = `bank-slot-row${isActive ? ' active' : ''}${entry.empty ? ' empty' : ''}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', isActive ? 'true' : 'false');
      row.draggable = true;
      row.title =
        `${code} — click to load, double-click to rename, drag to swap` +
        (rowNotes.length > 0 ? ` · ${rowNotes.join(' · ')}` : '');

      const numEl = document.createElement('span');
      numEl.className = 'slot-num';
      numEl.textContent = entry.numText;

      const nameEl = document.createElement('span');
      nameEl.className = 'slot-name';
      nameEl.textContent = entry.nameText;

      const metaEl = document.createElement('span');
      metaEl.className = 'slot-meta';

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'slot-rename-btn';
      renameBtn.title = `Rename ${code}`;
      renameBtn.textContent = '✎';
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        beginInlineRename(entry, nameEl);
      });

      const dotsWrap = document.createElement('span');
      dotsWrap.className = 'slot-dots';

      // Left column (Group slot & Disk)
      const compBtn = document.createElement('button');
      compBtn.type = 'button';
      compBtn.className = 'slot-dot-btn';
      const compDot = document.createElement('span');
      compDot.className = 'slot-dot';
      if (isActiveDirty) {
        compDot.classList.add('needs-action');
        compBtn.classList.add('actionable');
        compBtn.title = `Unsaved Scratch edits — click to save into Group slot ${code} (${synthName} slot unchanged)`;
        compBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onSaveScratchToSlot(entry.key);
        });
      } else if (!entry.empty && entry.diskSynced && state.activeFileName) {
        compDot.classList.add('synced');
        compBtn.title = `Saved in group file (${state.activeFileName})`;
        compBtn.addEventListener('click', (e) => e.stopPropagation());
      } else if (!entry.empty) {
        compDot.classList.add('disk-unsaved');
        compBtn.title = state.activeFileName
          ? `In Group slot ${code}, not yet saved to ${state.activeFileName} — press Save (Cmd/Ctrl+S)`
          : `In Group slot ${code}, not yet saved to disk — press Save (Cmd/Ctrl+S)`;
        compBtn.addEventListener('click', (e) => e.stopPropagation());
      } else {
        compBtn.title = 'Empty slot';
        compBtn.addEventListener('click', (e) => e.stopPropagation());
      }
      compBtn.appendChild(compDot);

      // Right column (Synth hardware slot)
      const synthBtn = document.createElement('button');
      synthBtn.type = 'button';
      synthBtn.className = 'slot-dot-btn';
      const synthDot = document.createElement('span');
      synthDot.className = 'slot-dot';
      if (isActiveDirty) {
        synthDot.classList.add('needs-action');
        synthBtn.classList.add('actionable');
        synthBtn.title = `Unsaved Scratch edits — click to save & store to ${synthName} slot ${code}`;
        synthBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onStoreSlotToSynth(entry.key);
        });
      } else if (!entry.empty && entry.synced) {
        synthDot.classList.add('synced');
        synthBtn.title = `Matches ${synthName} slot ${code}`;
        synthBtn.addEventListener('click', (e) => e.stopPropagation());
      } else if (!entry.empty) {
        synthDot.classList.add('needs-action');
        synthBtn.classList.add('actionable');
        synthBtn.title = `Not stored in ${synthName} slot ${code} — click to store`;
        synthBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onStoreSlotToSynth(entry.key);
        });
      } else if (needsClear) {
        synthDot.classList.add('needs-action');
        synthBtn.classList.add('actionable');
        synthBtn.title = `Cleared — click to store empty patch to ${synthName} slot ${code}`;
        synthBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          onStoreSlotToSynth(entry.key);
        });
      } else {
        synthBtn.title = 'Empty slot';
        synthBtn.addEventListener('click', (e) => e.stopPropagation());
      }
      synthBtn.appendChild(synthDot);

      dotsWrap.append(compBtn, synthBtn);
      metaEl.append(renameBtn, dotsWrap);
      row.append(numEl, nameEl, metaEl);

      row.addEventListener('click', () => onSelectSlot(entry.key));
      row.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        beginInlineRename(entry, nameEl);
      });
      row.addEventListener('dragstart', (e) => {
        dragSourceKey = entry.key;
        row.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(entry.key));
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        dragSourceKey = null;
        elements.bankSlotList.querySelectorAll('.drag-over').forEach((n) => n.classList.remove('drag-over'));
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (dragSourceKey !== null && dragSourceKey !== entry.key) row.classList.add('drag-over');
      });
      row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        row.classList.remove('drag-over');
        const rawFrom = dragSourceKey ?? Number(e.dataTransfer.getData('text/plain'));
        if (!Number.isNaN(rawFrom) && rawFrom !== entry.key) {
          onSwapSlots(rawFrom, entry.key);
        }
      });

      elements.bankSlotList.appendChild(row);
    }
  }

  function setTransferProgress(active, pct = 0, text = '', { mode = 'store' } = {}) {
    state.bankTransferActive = active;
    elements.bankSynthStrip?.classList.toggle('transferring', active);
    elements.bankSynthStripText?.classList.toggle('hidden', active);
    elements.bankProgressText?.classList.toggle('hidden', !active);
    if (elements.bankProgressBar) elements.bankProgressBar.style.width = active ? `${pct}%` : '0%';
    if (elements.bankProgressText) elements.bankProgressText.textContent = text;

    if (mode === 'fetch') {
      if (elements.btnSendBank) elements.btnSendBank.disabled = active;
      if (elements.btnFetchBank) elements.btnFetchBank.textContent = active ? 'Cancel' : 'Fetch ← Synth';
    } else {
      if (elements.btnSendBank) elements.btnSendBank.textContent = active ? 'Cancel' : 'Store → Synth';
      if (elements.btnFetchBank) elements.btnFetchBank.disabled = active;
    }
  }

  function bind() {
    elements.bankNameInput?.addEventListener('input', () => {
      onFilenameInput?.(elements.bankNameInput.value);
    });
    elements.bankNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        elements.bankNameInput.blur();
        onFilenameEnter?.();
      }
    });

    if (onClearSlot) {
      elements.btnClearSlot?.addEventListener('click', async () => {
        const bank = getWorkingBank();
        if (!bank) return;
        const activeKey = getActiveSlotKey(bank);
        if (activeKey === null) return;
        const entry = getSlotEntries(bank).find((e) => e.key === activeKey);
        if (!entry || entry.empty) return;
        if (
          confirmClearSlot &&
          !(await confirmClearSlot(entry.code, entry.slot?.name || entry.slot?.patch?.name || ''))
        ) {
          return;
        }
        onClearSlot(entry.key, entry);
      });
    }

    if (supportsStoreToRange && elements.btnSendBank) {
      const updateAltLabel = (altDown) => {
        if (!state.bankTransferActive) {
          elements.btnSendBank.textContent = altDown ? 'Store Group To…' : 'Store → Synth';
        }
      };
      window.addEventListener('keydown', (e) => { if (e.key === 'Alt') updateAltLabel(true); });
      window.addEventListener('keyup', (e) => { if (e.key === 'Alt') updateAltLabel(false); });
      window.addEventListener('blur', () => updateAltLabel(false));
    }
  }

  return {
    render,
    setTransferProgress,
    bind,
  };
}
