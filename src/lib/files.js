// Utilitas berkas: simpan/buka dokumen RPS dan unduh blob.
// Isi berkas berupa JSON, tetapi disimpan berekstensi .rps; .json (mis. berkas dari AI) tetap bisa dibuka.

const SAVE_TYPES = [{ description: 'Dokumen RPS', accept: { 'application/json': ['.rps'] } }];
const OPEN_TYPES = [
  {
    description: 'Dokumen RPS',
    accept: {
      'application/json': ['.rps', '.json'],
      'application/pdf': ['.pdf'],
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx']
    }
  }
];

/** Nama berkas dengan ekstensi .rps (mengganti .json). */
export function rpsName(name) {
  return name.replace(/\.(json|rps)$/i, '') + '.rps';
}

export function slug(name) {
  return (
    String(name || 'dokumen')
      .trim()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'dokumen'
  );
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Menyimpan JSON. Memakai File System Access API bila tersedia (agar "Simpan" berikutnya
 * menulis ke berkas yang sama), selain itu mengunduh berkas.
 * @returns handle berkas (atau null) — undefined bila dibatalkan pengguna.
 */
export async function saveJson(text, suggestedName, handle, saveAs = false) {
  const blob = new Blob([text], { type: 'application/json' });
  if ('showSaveFilePicker' in window) {
    const write = async (h) => {
      const w = await h.createWritable();
      await w.write(blob);
      await w.close();
      return h;
    };
    try {
      if (handle && !saveAs) {
        // Handle yang dipulihkan setelah muat ulang perlu izin tulis lagi (browser menanyakannya sekali).
        const opt = { mode: 'readwrite' };
        const ok =
          !handle.queryPermission ||
          (await handle.queryPermission(opt)) === 'granted' ||
          (await handle.requestPermission(opt)) === 'granted';
        if (ok) {
          try {
            return await write(handle);
          } catch (e) {
            if (e?.name !== 'NotFoundError') throw e; // berkas sudah dipindah/dihapus: pilih lokasi lagi
          }
        }
      }
      return await write(await window.showSaveFilePicker({ suggestedName, types: SAVE_TYPES }));
    } catch (e) {
      // SecurityError: dialog lokasi tidak bisa dibuka lagi setelah izin ditolak — anggap dibatalkan.
      if (e?.name === 'AbortError' || e?.name === 'SecurityError') return undefined;
      throw e;
    }
  }
  downloadBlob(blob, suggestedName);
  return null;
}

// Handle berkas per tab disimpan di IndexedDB (sessionStorage tidak bisa menyimpannya), agar "Simpan"
// setelah muat ulang tetap menimpa berkas yang sama, bukan menanyakan lokasi lagi.
const HANDLES = 'handles';
const HANDLE_DAYS = 30;
let handleDb;
function handleTx(mode, fn) {
  handleDb ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('rps-editor-handles', 1);
    req.onupgradeneeded = () => req.result.createObjectStore(HANDLES);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return handleDb.then(
    (d) =>
      new Promise((resolve, reject) => {
        const tx = d.transaction(HANDLES, mode);
        const req = fn(tx.objectStore(HANDLES));
        tx.oncomplete = () => resolve(req?.result);
        tx.onerror = () => reject(tx.error);
      })
  );
}

/** Mencatat handle berkas tab `tabId` (null: tab tidak lagi tertaut ke berkas). */
export function rememberHandle(tabId, handle) {
  return handleTx('readwrite', (s) => (handle ? s.put({ handle, at: Date.now() }, tabId) : s.delete(tabId))).catch(() => {});
}

/** Handle berkas tab `tabId`, hanya bila namanya masih `name`; selain itu null. */
export async function recallHandle(tabId, name) {
  const e = await handleTx('readonly', (s) => s.get(tabId)).catch(() => null);
  return name && e?.handle?.name === name ? e.handle : null;
}

/** Membuang catatan handle tab yang sudah lama tidak dipakai. */
export function pruneHandles() {
  const cutoff = Date.now() - HANDLE_DAYS * 86400000;
  return handleTx('readwrite', (s) => {
    const req = s.openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (!c) return;
      if (!(c.value?.at >= cutoff)) c.delete();
      c.continue();
    };
  }).catch(() => {});
}

export async function openJsonFile() {
  if ('showOpenFilePicker' in window) {
    try {
      const [handle] = await window.showOpenFilePicker({ types: OPEN_TYPES });
      return { file: await handle.getFile(), handle };
    } catch (e) {
      if (e?.name === 'AbortError') return null;
      throw e;
    }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.rps,.json,.pdf,.docx,application/json,application/pdf';
    input.onchange = () => {
      const file = input.files?.[0];
      resolve(file ? { file, handle: null } : null);
    };
    input.click();
  });
}
