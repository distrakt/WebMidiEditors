/**
 * Shared File I/O, Date, Filename & Chrome/Edge File System Access API Helpers
 * Used across all WebMidiEditors synths.
 */

export function todayDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function sanitizeFilename(name, fallback = 'bank') {
  return (
    (name || fallback)
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || fallback
  );
}

export function supportsFileSystemAccess() {
  return (
    typeof window !== 'undefined' &&
    typeof window.showOpenFilePicker === 'function' &&
    typeof window.showSaveFilePicker === 'function'
  );
}

/**
 * Create a per-synth IndexedDB store for persisting the last opened/saved FileSystemFileHandle.
 */
export function createHandleStore(dbName, storeName = 'handles', activeKey = 'active-bank-file') {
  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  return {
    async save(handle) {
      try {
        const db = await openDb();
        if (!db) return;
        await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          if (handle) {
            tx.objectStore(storeName).put(handle, activeKey);
          } else {
            tx.objectStore(storeName).delete(activeKey);
          }
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        });
      } catch {
        // Non-fatal when IndexedDB is unavailable
      }
    },

    async load() {
      try {
        const db = await openDb();
        if (!db) return null;
        return await new Promise((resolve, reject) => {
          const tx = db.transaction(storeName, 'readonly');
          const req = tx.objectStore(storeName).get(activeKey);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
      } catch {
        return null;
      }
    },
  };
}

export async function writeTextToHandle(handle, text) {
  const perm = await handle.queryPermission({ mode: 'readwrite' });
  if (perm !== 'granted') {
    const nextPerm = await handle.requestPermission({ mode: 'readwrite' });
    if (nextPerm !== 'granted') {
      throw new Error('Write permission denied for file');
    }
  }
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

export async function pickOpenBankFile(description = 'Synth Bank (.json) or SysEx (.syx)') {
  const [handle] = await window.showOpenFilePicker({
    multiple: false,
    types: [
      {
        description,
        accept: {
          'application/json': ['.json'],
          'application/octet-stream': ['.syx'],
        },
      },
    ],
  });
  const file = await handle.getFile();
  return { handle, file };
}

export async function pickSaveBankFile(suggestedName, description = 'Synth Bank JSON (.json)', startIn = null) {
  const opts = {
    suggestedName,
    types: [
      {
        description,
        accept: { 'application/json': ['.json'] },
      },
    ],
  };
  if (startIn) {
    try {
      return await window.showSaveFilePicker({ ...opts, startIn });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
    }
  }
  return window.showSaveFilePicker(opts);
}

export function triggerDownload(filename, data, mimeType = 'application/octet-stream') {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
