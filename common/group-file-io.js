/**
 * Shared Patch Group File I/O Controller (.json / .syx Open, Save, Save As, Export .syx)
 * Used across all WebMidiEditors synths.
 */

import {
  sanitizeFilename,
  supportsFileSystemAccess,
  writeTextToHandle,
  pickOpenBankFile,
  pickSaveBankFile,
  triggerDownload,
} from './file-io.js';

export function createGroupFileIO(config) {
  const {
    elements,
    state,
    fileSuffix,
    syxInvalidMessage,
    getWorkingBank,
    serializeBankJson,
    parseBankJson,
    decodeMultiSysEx,
    bankFromSysExPatches,
    encodeBankSysEx,
    getSyxExportInfo,
    saveRememberedFileHandle,
    loadRememberedFileHandle,
    guardUnsavedChanges,
    onBankLoaded,
    setActionStatus,
  } = config;

  function updateStatus() {
    const pill = elements.bankFileStatus;
    if (!pill) return;
    if (state.activeFileName) {
      pill.textContent = state.fileDirty
        ? `● ${state.activeFileName}`
        : `✓ ${state.activeFileName}`;
      pill.className = `bank-file-pill ${state.fileDirty ? 'dirty' : 'linked'}`;
      pill.title = state.fileDirty
        ? `Modified locally — click Save (Cmd/Ctrl+S) to write to ${state.activeFileName}`
        : `Saved in sync with ${state.activeFileName}`;
    } else {
      pill.textContent = state.fileDirty ? '● Local auto-save (unsaved to disk)' : 'Local auto-save';
      pill.className = `bank-file-pill ${state.fileDirty ? 'dirty' : ''}`;
      pill.title = 'Stored in browser localStorage';
    }
  }

  function markDirty() {
    state.fileDirty = true;
    updateStatus();
  }

  function markClean() {
    state.fileDirty = false;
    updateStatus();
  }

  function unlink(dirty = false) {
    state.activeFileHandle = null;
    state.activeFileName = '';
    state.fileDirty = dirty;
    saveRememberedFileHandle?.(null);
    updateStatus();
  }

  async function restoreHandle() {
    const savedHandle = await loadRememberedFileHandle?.();
    if (savedHandle && savedHandle.name) {
      state.activeFileHandle = savedHandle;
      state.activeFileName = savedHandle.name;
    }
    updateStatus();
  }

  async function openFromFile(file, handle = null, { skipGuard = false } = {}) {
    if (!file) return false;
    if (!skipGuard && guardUnsavedChanges && !(await guardUnsavedChanges('open another group'))) {
      return false;
    }
    try {
      const isSyx = /\.(syx|bin)$/i.test(file.name);
      let bank;
      if (isSyx) {
        const patches = decodeMultiSysEx(new Uint8Array(await file.arrayBuffer()));
        if (patches.length === 0) {
          setActionStatus(syxInvalidMessage, 'error');
          return false;
        }
        bank = bankFromSysExPatches(patches, file.name.replace(/\.(syx|bin)$/i, ''));
      } else {
        bank = parseBankJson(await file.text());
      }

      const linkedHandle = isSyx ? null : handle;
      state.activeFileHandle = linkedHandle;
      state.activeFileName = linkedHandle ? file.name : '';
      state.fileDirty = false;
      await saveRememberedFileHandle?.(linkedHandle);
      onBankLoaded?.(bank, { isSyx, fileName: file.name, handle: linkedHandle });
      updateStatus();
      return true;
    } catch (err) {
      setActionStatus(`Could not open ${file.name}: ${err.message}`, 'error');
      return false;
    }
  }

  async function openFromDisk() {
    if (guardUnsavedChanges && !(await guardUnsavedChanges('open another group'))) return;
    if (supportsFileSystemAccess()) {
      try {
        const { handle, file } = await pickOpenBankFile();
        await openFromFile(file, /\.(syx|bin)$/i.test(file.name) ? null : handle, { skipGuard: true });
      } catch (err) {
        if (err.name !== 'AbortError') setActionStatus(`Open failed: ${err.message}`, 'error');
      }
    } else {
      elements.fileOpenBank?.click();
    }
  }

  async function save(forceSaveAs = false) {
    const bank = getWorkingBank();
    const jsonText = serializeBankJson(bank);
    const suggestedName = `${sanitizeFilename(bank.name)}${fileSuffix}`;

    if (supportsFileSystemAccess()) {
      try {
        let handle = forceSaveAs ? null : state.activeFileHandle;
        if (!handle) handle = await pickSaveBankFile(suggestedName);
        await writeTextToHandle(handle, jsonText);
        state.activeFileHandle = handle;
        state.activeFileName = handle.name;
        state.fileDirty = false;
        await saveRememberedFileHandle?.(handle);
        updateStatus();
        setActionStatus(`Saved group to ${handle.name}`, 'ok');
        return true;
      } catch (err) {
        if (err.name === 'AbortError') return false;
        setActionStatus(`Save failed: ${err.message}`, 'error');
        return false;
      }
    }

    triggerDownload(suggestedName, jsonText, 'application/json');
    state.fileDirty = false;
    updateStatus();
    setActionStatus(`Downloaded ${suggestedName}`, 'ok');
    return true;
  }

  function exportSysEx() {
    const bank = getWorkingBank();
    const bytes = encodeBankSysEx(bank);
    const { filename, statusMessage } = getSyxExportInfo(bank, bytes);
    triggerDownload(filename, bytes, 'application/octet-stream');
    setActionStatus(statusMessage, 'ok');
  }

  function bind() {
    elements.btnBankOpen?.addEventListener('click', openFromDisk);
    elements.fileOpenBank?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) openFromFile(f, null, { skipGuard: true });
    });
    elements.btnBankSave?.addEventListener('click', () => save(false));
    elements.btnBankSaveAs?.addEventListener('click', () => save(true));
    elements.btnBankExportSyx?.addEventListener('click', exportSysEx);

    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save(false);
      }
    });
  }

  return {
    updateStatus,
    markDirty,
    markClean,
    unlink,
    restoreHandle,
    openFromFile,
    openFromDisk,
    save,
    exportSysEx,
    bind,
  };
}
