/**
 * Shared Disk-Only Patch Pull Browser Modal Controller
 *
 * Lets the user open one or more .json / .syx patch group files from disk
 * (without replacing the active working group), audition individual patches
 * directly on the synth, cherry-pick patches into slots, or load a whole file.
 */

export function createArchiveBrowser({
  elements,
  syxInvalidMessage,
  auditionTooltip,
  getWorkingBank,
  countPopulatedSlots,
  getSlotCount,
  getSlotEntries,
  getDefaultDestValue,
  getDestLabel,
  onBeforeOpenBrowser = null,
  supportsFileSystemAccess,
  pickOpenBankFile,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches,
  guardUnsavedScratch,
  confirmReplaceGroup = null,
  onLoadWholeGroup,
  onAuditionSlot,
  onPullSlot,
  setActionStatus,
}) {
  const sessionRefBanks = [];
  let selectedBankId = null;

  function renderBrowser() {
    elements.browserBankList.innerHTML = '';

    if (sessionRefBanks.length === 0) {
      elements.browserBankList.innerHTML =
        '<div class="browser-empty-msg">No files opened yet.<br/>Click <strong>Open File from Disk…</strong> to browse a <code>.json</code> or <code>.syx</code> group.</div>';
    } else {
      for (const b of sessionRefBanks) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `browser-bank-item${b.id === selectedBankId ? ' selected' : ''}`;
        btn.innerHTML = '<span class="b-name"></span><span class="b-meta"></span>';
        btn.querySelector('.b-name').textContent = b.name;
        btn.querySelector('.b-meta').textContent =
          `Disk · ${countPopulatedSlots(b)}/${getSlotCount(b)} patches`;
        btn.addEventListener('click', () => {
          selectedBankId = b.id;
          renderBrowser();
        });
        elements.browserBankList.appendChild(btn);
      }
    }

    const selected = sessionRefBanks.find((b) => b.id === selectedBankId) || null;
    elements.browserPatchList.innerHTML = '';

    if (!selected) {
      elements.browserSelectedTitle.textContent = 'Select a file';
      elements.browserSelectedMeta.textContent = '';
      elements.btnBrowserLoadWhole.disabled = true;
      elements.browserPatchList.innerHTML =
        '<div class="browser-empty-msg">Open any saved <code>.json</code> or <code>.syx</code> file from disk to audition and pull patches.</div>';
      return;
    }

    elements.browserSelectedTitle.textContent = selected.name;
    elements.browserSelectedMeta.textContent =
      `${countPopulatedSlots(selected)}/${getSlotCount(selected)} populated`;
    elements.btnBrowserLoadWhole.disabled = false;

    const destVal = elements.browserDestSlot.value;
    const destLabel = getDestLabel(destVal);
    const entries = getSlotEntries(selected);

    for (const entry of entries) {
      const row = document.createElement('div');
      row.className = `browser-patch-row${entry.empty ? ' empty' : ''}`;

      const num = document.createElement('span');
      num.className = 'slot-num';
      num.textContent = entry.numText;

      const name = document.createElement('span');
      name.className = 'slot-name';
      name.textContent = entry.nameText;

      const btnAudition = document.createElement('button');
      btnAudition.type = 'button';
      btnAudition.className = 'btn btn-mini';
      btnAudition.textContent = '♪ Audition';
      btnAudition.title = auditionTooltip;
      btnAudition.addEventListener('click', () => onAuditionSlot(entry));

      const btnPull = document.createElement('button');
      btnPull.type = 'button';
      btnPull.className = 'btn btn-mini btn-secondary';
      btnPull.textContent = `Pull → ${destLabel}`;
      btnPull.addEventListener('click', () => {
        const nextDest = onPullSlot(entry, elements.browserDestSlot.value);
        if (nextDest !== null && nextDest !== undefined) {
          elements.browserDestSlot.value = String(nextDest);
        }
        renderBrowser();
      });

      row.append(num, name, btnAudition, btnPull);
      elements.browserPatchList.appendChild(row);
    }
  }

  function openBrowser() {
    onBeforeOpenBrowser?.();
    elements.browserDestSlot.value = String(getDefaultDestValue());
    if (!selectedBankId || !sessionRefBanks.some((b) => b.id === selectedBankId)) {
      selectedBankId = sessionRefBanks[0]?.id || null;
    }
    renderBrowser();
    elements.bankBrowserDialog.showModal();
  }

  async function openReferenceFile(file) {
    if (!file) return;
    try {
      let bank;
      if (/\.(syx|bin)$/i.test(file.name)) {
        const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
        if (patches.length === 0) {
          setActionStatus(syxInvalidMessage, 'error');
          return;
        }
        bank = bankFromSysExPatches(
          patches,
          file.name.replace(/\.(syx|bin)$/i, ''),
          getWorkingBank()?.groupId ?? 0
        );
      } else {
        bank = parseBankJson(await file.text());
      }
      bank.id = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      sessionRefBanks.unshift(bank);
      selectedBankId = bank.id;
      renderBrowser();
      setActionStatus(`Opened "${bank.name}" for audition & pull`, 'ok');
    } catch (err) {
      setActionStatus(`Could not read ${file.name}: ${err.message}`, 'error');
    }
  }

  function bind() {
    elements.btnOpenBrowser?.addEventListener('click', openBrowser);
    elements.btnCloseBrowser?.addEventListener('click', () => elements.bankBrowserDialog.close());
    elements.browserDestSlot?.addEventListener('change', () => {
      elements.browserDestSlot.blur();
      renderBrowser();
    });

    elements.btnBrowserOpenFile?.addEventListener('click', async () => {
      if (supportsFileSystemAccess()) {
        try {
          const { file } = await pickOpenBankFile();
          await openReferenceFile(file);
        } catch (err) {
          if (err.name !== 'AbortError') setActionStatus(`Open failed: ${err.message}`, 'error');
        }
      } else {
        elements.fileBrowserRef?.click();
      }
    });

    elements.fileBrowserRef?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) openReferenceFile(f);
    });

    elements.btnBrowserLoadWhole?.addEventListener('click', async () => {
      const selected = sessionRefBanks.find((b) => b.id === selectedBankId);
      if (!selected) return;
      if (!(await guardUnsavedScratch(`load group "${selected.name}"`))) return;
      if (confirmReplaceGroup && !(await confirmReplaceGroup(selected.name))) return;
      const cloned = parseBankJson(serializeBankJson(selected));
      elements.bankBrowserDialog.close();
      onLoadWholeGroup(cloned, selected.name);
    });
  }

  return {
    bind,
    openBrowser,
    renderBrowser,
  };
}
