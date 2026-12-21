/**
 * Shared "Archive & Start New" and "Group Archive & Patch Browser" Modal Controller
 *
 * Centralizes stashing the active group to local archives (+ optional backup download),
 * browsing archived and session-opened .json / .syx files from disk, auditioning
 * individual patches, pulling patches into any slot, and loading or deleting groups.
 */

export function createArchiveBrowser({
  elements,
  defaultGroupLabel,
  backupFileSuffix,
  syxInvalidMessage,
  auditionTooltip,
  getWorkingBank,
  getArchives,
  setArchives,
  countPopulatedSlots,
  getSlotCount,
  getSlotEntries,
  getDefaultDestValue,
  getDestLabel,
  onBeforeOpenBrowser = null,
  todayDateString,
  sanitizeFilename,
  supportsFileSystemAccess,
  pickOpenBankFile,
  pickSaveBankFile,
  writeTextToHandle,
  triggerDownload,
  addBankToArchive,
  deleteArchiveBank,
  serializeBankJson,
  parseBankJson,
  decodeMultiSysEx,
  bankFromSysExPatches,
  guardUnsavedScratch,
  confirmReplaceGroup = null,
  confirmDeleteArchive = null,
  onStartFreshGroup,
  onLoadWholeGroup,
  onAuditionSlot,
  onPullSlot,
  onArchiveListChanged,
  setActionStatus,
}) {
  const sessionRefBanks = [];
  let selectedBankId = null;

  function getAllBanks() {
    const external = sessionRefBanks.map((b) => ({ ...b, _source: 'file' }));
    const archived = getArchives().map((b) => ({ ...b, _source: 'archive' }));
    return [...external, ...archived];
  }

  async function openStash() {
    if (!(await guardUnsavedScratch('archive this group'))) return;
    const today = todayDateString();
    const currentName = (getWorkingBank()?.name || defaultGroupLabel).trim();
    elements.stashArchiveName.value = /^\d{4}-\d{2}-\d{2}/.test(currentName)
      ? currentName
      : `${today} ${currentName}`;
    elements.stashNextName.value = `${today} ${defaultGroupLabel}`;
    elements.stashDialog.showModal();
    elements.stashArchiveName.focus();
    elements.stashArchiveName.select();
  }

  async function confirmStash(e) {
    e.preventDefault();
    const workingBank = getWorkingBank();
    const archiveName = elements.stashArchiveName.value.trim() || `${todayDateString()} ${defaultGroupLabel}`;
    const nextName = elements.stashNextName.value.trim() || `${todayDateString()} ${defaultGroupLabel}`;
    const shouldDownload = elements.chkStashDownload.checked;

    const { snapshot, archives } = addBankToArchive(workingBank, archiveName);
    setArchives(archives);
    elements.stashDialog.close();

    if (shouldDownload) {
      const jsonText = serializeBankJson(snapshot);
      const filename = `${sanitizeFilename(archiveName)}${backupFileSuffix}`;
      if (supportsFileSystemAccess()) {
        try {
          const handle = await pickSaveBankFile(filename);
          await writeTextToHandle(handle, jsonText);
        } catch (err) {
          if (err.name !== 'AbortError') {
            triggerDownload(filename, jsonText, 'application/json');
          }
        }
      } else {
        triggerDownload(filename, jsonText, 'application/json');
      }
    }

    onStartFreshGroup(nextName, archiveName);
  }

  function renderBrowser() {
    const all = getAllBanks();
    elements.browserBankList.innerHTML = '';

    if (all.length === 0) {
      elements.browserBankList.innerHTML =
        '<div class="browser-empty-msg">No archived groups yet.<br/>Use <strong>Archive &amp; New</strong> or <strong>Open File from Disk…</strong>.</div>';
    } else {
      for (const b of all) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `browser-bank-item${b.id === selectedBankId ? ' selected' : ''}`;
        const badge = b._source === 'file' ? 'Disk' : b.created || 'Archived';
        btn.innerHTML = '<span class="b-name"></span><span class="b-meta"></span>';
        btn.querySelector('.b-name').textContent = b.name;
        btn.querySelector('.b-meta').textContent =
          `${badge} · ${countPopulatedSlots(b)}/${getSlotCount(b)} patches`;
        btn.addEventListener('click', () => {
          selectedBankId = b.id;
          renderBrowser();
        });
        elements.browserBankList.appendChild(btn);
      }
    }

    const selected = all.find((b) => b.id === selectedBankId) || null;
    elements.browserPatchList.innerHTML = '';

    if (!selected) {
      elements.browserSelectedTitle.textContent = 'Select a group';
      elements.browserSelectedMeta.textContent = '';
      elements.btnBrowserLoadWhole.disabled = true;
      elements.btnBrowserDelete.disabled = true;
      elements.browserPatchList.innerHTML =
        '<div class="browser-empty-msg">Choose a group on the left, or open any saved file from disk.</div>';
      return;
    }

    elements.browserSelectedTitle.textContent = selected.name;
    elements.browserSelectedMeta.textContent =
      `${countPopulatedSlots(selected)}/${getSlotCount(selected)} populated`;
    elements.btnBrowserLoadWhole.disabled = false;
    elements.btnBrowserDelete.disabled = selected._source !== 'archive';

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
    const all = getAllBanks();
    if (!selectedBankId || !all.some((b) => b.id === selectedBankId)) {
      selectedBankId = all[0]?.id || null;
    }
    renderBrowser();
    elements.bankBrowserDialog.showModal();
  }

  async function openReferenceFile(file) {
    if (!file) return;
    try {
      let bank;
      if (/\.syx$/i.test(file.name)) {
        const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
        if (patches.length === 0) {
          setActionStatus(syxInvalidMessage, 'error');
          return;
        }
        bank = bankFromSysExPatches(patches, file.name.replace(/\.(syx|bin)$/i, ''), getWorkingBank()?.groupId ?? 0);
      } else {
        bank = parseBankJson(await file.text());
      }
      bank.id = `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      sessionRefBanks.unshift(bank);
      selectedBankId = bank.id;
      renderBrowser();
      setActionStatus(`Opened reference group "${bank.name}"`, 'ok');
    } catch (err) {
      setActionStatus(`Could not read ${file.name}: ${err.message}`, 'error');
    }
  }

  function bind() {
    elements.btnStashNew?.addEventListener('click', openStash);
    elements.btnOpenArchive?.addEventListener('click', openBrowser);
    elements.stashForm?.addEventListener('submit', confirmStash);
    elements.btnStashCancel?.addEventListener('click', () => elements.stashDialog.close());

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
      const selected = getAllBanks().find((b) => b.id === selectedBankId);
      if (!selected) return;
      if (!(await guardUnsavedScratch(`load group "${selected.name}"`))) return;
      if (confirmReplaceGroup && !(await confirmReplaceGroup(selected.name))) return;
      const cloned = parseBankJson(serializeBankJson(selected));
      elements.bankBrowserDialog.close();
      onLoadWholeGroup(cloned, selected.name);
    });

    elements.btnBrowserDelete?.addEventListener('click', async () => {
      const selected = getArchives().find((b) => b.id === selectedBankId);
      if (!selected) return;
      if (confirmDeleteArchive && !(await confirmDeleteArchive(selected.name))) return;
      setArchives(deleteArchiveBank(selected.id));
      selectedBankId = getAllBanks()[0]?.id || null;
      onArchiveListChanged?.();
      renderBrowser();
      setActionStatus(`Deleted archive "${selected.name}"`);
    });
  }

  return {
    bind,
    openStash,
    openBrowser,
    renderBrowser,
  };
}
