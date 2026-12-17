<script>
  import { onMount, tick, untrack } from 'svelte';
  import { useRegisterSW } from 'virtual:pwa-register/svelte';
  import { app, persist, tabs, stash, newTabId, saveSession, loadSession } from './lib/store.svelte.js';
  import { emptyDocument, parseDocumentText, docTitle, importCatalog, setMeta } from './lib/model.js';
  import { applyDefaults } from './lib/appDefaults.svelte.js';
  import { sampleDocument } from './lib/sample.js';
  import { layoutDocument, pagesOf, PDF_PARTS } from './lib/layout.js';
  import { exportPdf, exportPdfBook, rpsFromPdf, PDF_PROTECT } from './lib/pdf.js';
  import { rpsFromDocx } from './lib/docxData.js';
  import { fontSource, useSystemCalibri, useCalibriFiles } from './lib/fonts.js';
  import { saveJson, openJsonFile, slug, rpsName, downloadBlob, rememberHandle, recallHandle, pruneHandles } from './lib/files.js';
  import Preview from './lib/Preview.svelte';
  import FormatBar from './lib/FormatBar.svelte';
  import PdfPreviewDialog from './lib/PdfPreviewDialog.svelte';
  import FindPanel from './lib/FindPanel.svelte';
  import CheckPanel from './lib/CheckPanel.svelte';
  import CommentPanel from './lib/CommentPanel.svelte';
  import Icon from './lib/Icon.svelte';
  import { notes, currentRef, noteRef, copyLink, unseenMentions } from './lib/comments.svelte.js';
  import ContextMenu from './lib/ContextMenu.svelte';
  import { checkDocument } from './lib/validate.js';
  import { review } from './lib/review.svelte.js';
  import { connectHistory } from './lib/history.js';
  import { saveDoc, isBlank, getEntry } from './lib/library.js';
  import FacultyConflict from './lib/FacultyConflict.svelte';
  import CloseConfirm from './lib/CloseConfirm.svelte';
  import AskDialog from './lib/AskDialog.svelte';
  import * as ui from './lib/ask.svelte.js';
  import * as Faculty from './lib/faculty.svelte.js';
  import { faculty } from './lib/faculty.svelte.js';
  import DocMetaDialog from './lib/DocMetaDialog.svelte';
  import Tour from './lib/Tour.svelte';
  import { TOUR_STEPS } from './lib/tourSteps.js';
  import ShortcutsDialog from './lib/ShortcutsDialog.svelte';

  let toast = $state(null); // { msg, action, n }
  let toastTimer;

  // Versi baru dicari tiap 10 detik selama tab terlihat, dan setiap kali tab/jendela aplikasi kembali dibuka, sehingga
  // tombol "Muat ulang" muncul tanpa perlu memuat ulang halaman lebih dulu. reg.update() hanya mengambil sw.js (kecil,
  // tanpa cache HTTP); tab tersembunyi, luring, atau yang sudah menunggu muat ulang tidak memeriksa.
  const UPDATE_EVERY = 10 * 1000;
  const { needRefresh, offlineReady, updateServiceWorker } = useRegisterSW({
    onRegisteredSW(swUrl, reg) {
      if (!reg) return;
      let last = 0;
      const check = async () => {
        if (reg.installing || reg.waiting || !navigator.onLine || document.visibilityState !== 'visible') return;
        if (Date.now() - last < 5000) return;
        last = Date.now();
        try {
          await reg.update();
        } catch {}
      };
      setInterval(check, UPDATE_EVERY);
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
      window.addEventListener('online', check);
    }
  });

  // Preferensi tampilan (per browser).
  const setPref = (key, value) => {
    try {
      localStorage.setItem('rps-editor:' + key, value);
    } catch {}
  };
  const getPref = (key) => {
    try {
      return localStorage.getItem('rps-editor:' + key);
    } catch {
      return null;
    }
  };

  // Zoom pratinjau; Ctrl+roda mouse mengubah zoom pratinjau (bukan zoom browser), berpusat di posisi kursor.
  const ZOOM_MIN = 50;
  const ZOOM_MAX = 200;
  const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z)));
  let zoom = $state(clampZoom(Number(getPref('zoom')) || 100));
  $effect(() => setPref('zoom', zoom));
  let previewScroll;
  async function zoomAt(next, clientX, clientY) {
    next = clampZoom(next);
    if (next === zoom) return;
    const el = previewScroll;
    const r = el.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const ratio = next / zoom;
    const left = (el.scrollLeft + x) * ratio - x;
    const top = (el.scrollTop + y) * ratio - y;
    zoom = next;
    await tick();
    el.scrollLeft = left;
    el.scrollTop = top;
  }
  function onCtrlWheel(e) {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    if (!previewScroll || !e.deltaY) return;
    // Roda mouse: ±10% per takik; trackpad (pinch) mengirim delta kecil sehingga zoom berubah halus.
    const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const step = Math.abs(delta) >= 50 ? Math.sign(delta) * 10 : delta / 5;
    const inside = previewScroll.contains(e.target);
    const r = previewScroll.getBoundingClientRect();
    zoomAt(zoom - step, inside ? e.clientX : r.left + r.width / 2, inside ? e.clientY : r.top + r.height / 2);
  }
  const zoomStep = (dir) => {
    const r = previewScroll.getBoundingClientRect();
    zoomAt(dir > 0 ? Math.floor(zoom / 10) * 10 + 10 : Math.ceil(zoom / 10) * 10 - 10, r.left + r.width / 2, r.top + r.height / 2);
  };

  // Menu tarik-turun yang tersisa (Simpan); ekspor hanya PDF.
  let exportOpen = $state(false);

  let theme = $state(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  function toggleTheme() {
    theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    setPref('theme', theme);
  }

  let fullscreen = $state(false);
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => ui.alert('Browser ini tidak mengizinkan layar penuh.'));
  }

  let findOpen = $state(false);
  let checkOpen = $state(false);
  let notesOpen = $state(false);
  // Cari, Periksa, dan Komentar memakai tempat yang sama: hanya satu yang terbuka.
  $effect(() => {
    if (findOpen) untrack(() => (checkOpen = notesOpen = false));
  });
  $effect(() => {
    if (checkOpen) untrack(() => (findOpen = notesOpen = false));
    if (empty) checkOpen = false;
  });
  $effect(() => {
    if (notesOpen) untrack(() => (findOpen = checkOpen = false));
    if (empty) notesOpen = false;
  });
  const issues = $derived(empty ? [] : checkDocument(app.doc, { reviewYears: review.years }));
  const issueErrors = $derived(issues.filter((i) => i.level === 'error').length);
  const issueWarns = $derived(issues.filter((i) => i.level === 'warn').length);

  /** Tampilkan isian `ref` (data-field) di halaman; isian pilihan ('pk:') dibuka panelnya. */
  async function jumpTo(ref) {
    await tick();
    // Rujukan komentar tanpa awalan halaman (lihat noteRef) juga cocok dengan isian di sampul atau Lembar Kerja.
    const el = document.querySelector(`[data-field="${ref}"]`) ?? document.querySelector(`[data-field$=":${ref}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el?.focus({ preventScroll: true });
    if (ref.startsWith('pk:') && el?.getAttribute('aria-expanded') !== 'true') el?.click();
  }

  // Font dokumen wajib Calibri; Carlito hanya pengganti sementara bila Calibri belum diambil dari perangkat.
  let docFont = $state(fontSource());
  let fontFiles;
  const canQueryFonts = 'queryLocalFonts' in window;
  async function setCalibri(load) {
    try {
      await load();
      docFont = fontSource();
      notify('Dokumen sekarang memakai Calibri.');
    } catch (e) {
      ui.alert('Gagal memakai Calibri: ' + e.message);
    }
  }

  // Pratinjau: tata letak dihitung ulang setiap dokumen (atau font) berubah.
  const pages = $derived((docFont, layoutDocument(app.doc)));

  // Riwayat undo/redo + simpan otomatis ke localStorage.
  let past = [];
  let future = [];
  let current = JSON.stringify(app.doc);
  let canUndo = $state(false);
  let canRedo = $state(false);
  let timer;

  $effect(() => {
    const json = JSON.stringify(app.doc);
    if (json === current) return;
    clearTimeout(timer);
    timer = setTimeout(() => commit(json), 350);
  });

  function commit(json) {
    clearTimeout(timer);
    past.push(current);
    if (past.length > 100) past.shift();
    future = [];
    current = json;
    persist(json);
    syncFlags();
    syncEditing();
  }

  /** Simpan perubahan yang belum masuk riwayat sebagai langkah tersendiri. */
  function checkpoint() {
    const json = JSON.stringify(app.doc);
    if (json !== current) commit(json);
  }
  connectHistory({ checkpoint, undo: () => undo(), redo: () => redo() });

  // Isi tab aktif saat terakhir disimpan (null: belum pernah, mis. hasil AI). Tab lain menyimpannya di stash,
  // dan tanda belum tersimpannya ada di t.dirty karena stash tidak reaktif.
  let clean = $state(current);
  const activeDirty = $derived(!empty && JSON.stringify(app.doc) !== clean);
  const isDirty = (t) => (t.id === tabs.active ? activeDirty : t.dirty);

  /** Tab `id` tersimpan dengan isi `json`. */
  function markClean(id, json) {
    if (id === tabs.active) clean = json;
    else if (stash.has(id)) {
      const s = stash.get(id);
      s.clean = json;
      const tab = tabs.list.find((t) => t.id === id);
      if (tab) tab.dirty = s.json !== json;
    }
  }

  /** Dipanggil sebelum menyimpan; fungsi hasilnya menandai isi saat ini tersimpan setelah penyimpanan berhasil. */
  function saveMark() {
    const id = tabs.active;
    const json = JSON.stringify(app.doc);
    return () => markClean(id, json);
  }

  /**
   * Seperti saveMark, untuk berkas dan ekspor: tab dari pustaka tetap belum tersimpan,
   * karena isi di pustakanya belum berubah.
   */
  function fileMark() {
    const { id, remote } = activeTab;
    const mark = saveMark();
    return async () => {
      if (!remote && !(await getEntry(id).catch(() => null))) mark();
    };
  }

  function hasUnsaved() {
    if (!empty && JSON.stringify(app.doc) !== clean) return true;
    return tabs.list.some((t) => {
      const s = t.id !== tabs.active && stash.get(t.id);
      return s && s.json !== s.clean;
    });
  }

  function onBeforeUnload(e) {
    if (!hasUnsaved()) return;
    checkpoint(); // ketikan terakhir ikut tersimpan bila pengguna tetap memuat ulang
    e.preventDefault();
    e.returnValue = '';
  }

  /** Halaman benar-benar ditinggalkan: catat semua tab agar kembali bila ini muat ulang. */
  function onPageHide() {
    const json = JSON.stringify(app.doc);
    if (json !== current) commit(json);
    saveSession({
      active: tabs.active,
      empty,
      tabs: tabs.list.map((t) => {
        if (t.id === tabs.active) return { id: t.id, fileName: app.fileName, remote: t.remote, json: current, dirty: current !== clean };
        const s = stash.get(t.id);
        return { id: t.id, fileName: t.fileName, remote: t.remote, json: s.json, dirty: s.json !== s.clean };
      })
    });
    // Kunci edit dilepas agar orang lain tidak menunggu kedaluwarsa; dipasang lagi bila halaman ini kembali.
    Faculty.releaseEditing();
  }

  /** Mengembalikan tab setelah muat ulang. Riwayat undo tidak ikut; handle berkas menyusul dari IndexedDB. */
  function resumeSession(s) {
    stash.clear();
    for (const t of s.tabs) {
      if (t.id !== s.active) stash.set(t.id, { json: t.json, handle: null, past: [], future: [], clean: t.dirty ? null : t.json });
    }
    tabs.list.splice(0, tabs.list.length, ...s.tabs.map((t) => ({ id: t.id, title: docTitle(t.doc), fileName: t.fileName, remote: t.remote ?? null, dirty: t.dirty })));
    tabs.active = s.active;
    const a = s.tabs.find((t) => t.id === s.active);
    app.fileName = a.fileName;
    app.fileHandle = null;
    past = [];
    future = [];
    restore(a.json);
    clean = a.dirty ? null : a.json;
    setEmpty(s.empty);
    // Handle berkas dari IndexedDB: "Simpan" tetap menimpa berkas yang sama (browser meminta izin sekali).
    for (const t of s.tabs) {
      recallHandle(t.id, t.fileName).then((h) => {
        if (!h) return;
        rememberHandle(t.id, h); // diperbarui agar tidak dibuang pruneHandles
        if (t.id === tabs.active) {
          if (!app.fileHandle && app.fileName === h.name) app.fileHandle = h;
        } else {
          const st = stash.get(t.id);
          if (st && !st.handle) st.handle = h;
        }
      });
    }
  }

  // Handle berkas tab aktif dicatat setiap berubah (dibuka, disimpan, pindah tab), untuk dipulihkan setelah muat ulang.
  // Catatan lama tidak dihapus saat handle kosong: recallHandle hanya memakainya bila nama berkas tab masih sama.
  $effect(() => {
    const id = tabs.active;
    const h = app.fileHandle;
    if (id && h) rememberHandle(id, h);
  });

  function syncFlags() {
    canUndo = past.length > 0;
    canRedo = future.length > 0;
  }

  function restore(json) {
    clearTimeout(timer);
    current = json;
    app.doc = JSON.parse(json);
    persist(json);
    syncFlags();
  }

  function undo() {
    checkpoint(); // ketikan yang belum tercatat dibatalkan lebih dulu, bukan hilang
    if (!past.length) return;
    future.push(current);
    restore(past.pop());
  }

  function redo() {
    checkpoint();
    if (!future.length) return;
    past.push(current);
    restore(future.pop());
  }

  function replaceDocument(doc, name = null, handle = null) {
    const json = JSON.stringify(doc);
    clearTimeout(timer);
    past.push(current);
    future = [];
    app.fileName = name;
    app.fileHandle = handle;
    restore(json);
  }

  // Tidak ada RPS terbuka (tab terakhir ditutup); diingat agar tetap kosong setelah muat ulang.
  let empty = $state((() => {
    try {
      return localStorage.getItem('rps-editor:empty') === '1';
    } catch {
      return false;
    }
  })());
  function setEmpty(v) {
    empty = v;
    try {
      if (v) localStorage.setItem('rps-editor:empty', '1');
      else localStorage.removeItem('rps-editor:empty');
    } catch {}
  }

  // Tab: beberapa RPS terbuka sekaligus. Tab aktif ada di app.doc; tab lain (beserta riwayat undo-nya) di stash.
  const activeTab = $derived(tabs.list.find((t) => t.id === tabs.active));
  const tabTitle = (t) => (t.id === tabs.active ? docTitle(app.doc) : t.title) || 'RPS tanpa judul';

  function stashActive() {
    clearTimeout(timer);
    const json = JSON.stringify(app.doc);
    if (json !== current) {
      past.push(current);
      future = [];
      current = json;
    }
    stash.set(tabs.active, { json, handle: app.fileHandle, past, future, clean });
    Object.assign(activeTab, { title: docTitle(app.doc), fileName: app.fileName, dirty: json !== clean });
  }

  /** Tab aktif mendapat id (= entri pustaka) baru, mis. saat isinya diganti dokumen lain. */
  function rekey(id = newTabId()) {
    if (activeTab.remote) Faculty.setEditing(activeTab.remote.id, false);
    activeTab.remote = null; // isi tab berganti: tidak lagi tertaut ke RPS di Pustaka Daring
    activeTab.id = id;
    tabs.active = id;
  }

  function activate(id) {
    const s = stash.get(id);
    tabs.active = id;
    past = s.past;
    future = s.future;
    clean = s.clean;
    app.fileHandle = s.handle;
    app.fileName = activeTab.fileName;
    restore(s.json);
  }

  function switchTab(id) {
    if (id === tabs.active) return;
    stashActive();
    activate(id);
  }

  // Tab aktif yang masih kosong (dokumen baru tanpa isi) dipakai ulang, bukan ditambah tab baru.
  const pristine = () => !app.fileName && !past.length && isBlank(app.doc);

  /**
   * Membuka dokumen di tab baru.
   * `id`: entri pustaka yang dibuka; tanpa id, dokumen menjadi entri baru.
   */
  function openInTab(doc, name = null, handle = null, id = newTabId()) {
    setEmpty(false);
    if (pristine()) {
      rekey(id);
      replaceDocument(doc, name, handle);
      clean = current;
      return;
    }
    addTab(doc, name, handle, id);
  }

  function addTab(doc, name = null, handle = null, id = newTabId()) {
    if (empty) return openInTab(doc, name, handle, id);
    stashActive();
    tabs.list.splice(tabs.list.indexOf(activeTab) + 1, 0, { id, title: docTitle(doc), fileName: name });
    const json = JSON.stringify(doc);
    stash.set(id, { json, handle, past: [], future: [], clean: json });
    activate(id);
  }

  // Pertanyaan saat menutup tab yang belum tersimpan.
  let closeAsk = $state(null);
  let closeChosen;
  const askClose = (title, where, isNew = false) =>
    new Promise((resolve) => {
      closeChosen = resolve;
      closeAsk = { title, where, isNew };
    });
  function chooseClose(choice) {
    closeAsk = null;
    closeChosen?.(choice);
  }

  async function closeTab(id) {
    const tab = tabs.list.find((t) => t.id === id);
    if (id === tabs.active) checkpoint();
    const json = id === tabs.active ? current : stash.get(id).json;
    const dirty = json !== (id === tabs.active ? clean : stash.get(id).clean);
    if (tab.remote) {
      // Salinan RPS dari Pustaka Daring: tempat simpannya di sana, bukan di pustaka browser ini.
      if (dirty) {
        const choice = await askClose(tabTitle(tab), 'Pustaka Daring');
        if (choice === 'cancel') return;
        if (choice === 'save') {
          switchTab(id);
          if (!(await saveToFaculty())) return;
        }
      }
      Faculty.setEditing(tab.remote.id, false);
    } else {
      // Sudah di Pustaka Lokal: ditanya bila ada perubahan. Belum: ditawari masuk pustaka bila ada isinya.
      const inLib = await getEntry(id).catch(() => null);
      const ask = inLib ? dirty : !isBlank(JSON.parse(json));
      const choice = ask ? await askClose(tabTitle(tab), 'Pustaka Lokal', !inLib) : inLib ? 'save' : 'discard';
      if (choice === 'cancel') return;
      if (choice === 'save') {
        try {
          await saveDoc(id, json, tab.fileName);
        } catch (e) {
          // Tab tetap terbuka agar isinya tidak hilang.
          return ui.alert('Gagal menyimpan ke Pustaka Lokal: ' + e.message);
        }
        notify(`"${tabTitle(tab)}" ditutup — buka lagi dari Pustaka Lokal`);
      }
    }
    if (!tabs.list.includes(tab)) return;
    if (tabs.list.length === 1) {
      // Tab terakhir ditutup: tampilan dikosongkan sampai pengguna membuat atau membuka RPS.
      rekey();
      replaceDocument(emptyDocument());
      past = [];
      future = [];
      setEmpty(true);
      return syncFlags();
    }
    const i = tabs.list.indexOf(tab);
    if (id === tabs.active) {
      tabs.list.splice(i, 1);
      stash.delete(id);
      activate(tabs.list[Math.min(i, tabs.list.length - 1)].id);
    } else {
      tabs.list.splice(i, 1);
      stash.delete(id);
      persist(current);
    }
  }

  // ---- Menu klik kanan tab ----
  let tabMenu = $state(null); // { x, y, items }
  const tabJson = (id) => (id === tabs.active ? JSON.stringify(app.doc) : stash.get(id).json);

  /** Menutup beberapa tab satu per satu; berhenti bila pengguna membatalkan salah satunya. */
  async function closeTabs(ids) {
    for (const id of ids) {
      const tab = tabs.list.find((t) => t.id === id);
      if (!tab) continue;
      await closeTab(id);
      if (tabs.list.includes(tab) && !empty) return;
    }
  }

  function duplicateTab(id) {
    const doc = parseDocumentText(tabJson(id));
    switchTab(id);
    addTab(doc);
    notify('Tab diduplikat sebagai RPS baru');
  }

  function openTabMenu(e, t) {
    e.preventDefault();
    const i = tabs.list.indexOf(t);
    const ids = tabs.list.map((x) => x.id);
    const others = ids.filter((id) => id !== t.id);
    const right = ids.slice(i + 1);
    const inActive = (run) => () => {
      switchTab(t.id);
      run();
    };
    tabMenu = {
      x: e.clientX,
      y: e.clientY,
      items: [
        { head: tabTitle(t) },
        { label: 'Simpan', icon: 'save', hint: 'Ctrl+S', run: inActive(quickSave) },
        { label: 'Simpan sebagai berkas…', icon: 'download', hint: 'Ctrl+Shift+S', run: inActive(() => save(true)) },
        { label: 'Duplikat tab', icon: 'copy', run: () => duplicateTab(t.id) },
        ...(t.remote ? [{ label: 'Salin tautan RPS daring', icon: 'link', run: async () => notify(await copyLink(t.remote.id)) }] : []),
        { label: 'Tab baru', icon: 'filePlus', run: () => addTab(emptyDocument()) },
        { sep: true },
        { label: 'Tutup', icon: 'x', hint: 'Alt+W', run: () => closeTab(t.id) },
        { label: 'Tutup tab lain', disabled: !others.length, run: () => closeTabs(others) },
        { label: 'Tutup tab di sebelah kanan', disabled: !right.length, run: () => closeTabs(right) },
        { label: 'Tutup semua tab', run: () => closeTabs([...others, t.id]) }
      ]
    };
  }

  // Urutan tab bisa diubah dengan diseret; posisi berpindah langsung saat melewati tengah tab lain.
  let draggedTab = $state(null);
  function moveTab(id, overId, e) {
    if (id === overId) return;
    const from = tabs.list.findIndex((t) => t.id === id);
    const over = tabs.list.findIndex((t) => t.id === overId);
    const r = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    // Tunggu sampai kursor melewati tengah tab tujuan agar tidak bolak-balik.
    if ((from < over && !after) || (from > over && after)) return;
    const [tab] = tabs.list.splice(from, 1);
    tabs.list.splice(over, 0, tab);
  }
  function endTabDrag() {
    draggedTab = null;
    persist(current);
  }

  /** Pesan singkat di bawah layar. `action` ({ label, run }) memberi tombol, mis. Urungkan; pesannya bertahan lebih lama. */
  function notify(msg, action = null) {
    toast = msg ? { msg, action, n: (toast?.n ?? 0) + 1 } : null;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast = null), action ? 8000 : 3000);
  }
  function toastAct() {
    const run = toast?.action?.run;
    notify('');
    run?.();
  }
  /** Saat dialog modal terbuka, isi di luarnya tidak bisa diklik: pesan ditempel di dialog teratas, kembali ke <body> bila dialog itu ditutup. */
  function overTop(node) {
    const host = [...document.querySelectorAll('dialog[open]')].filter((d) => d.matches(':modal')).at(-1);
    if (!host) return;
    const back = () => document.body.appendChild(node);
    host.appendChild(node);
    host.addEventListener('close', back);
    return { destroy: () => (host.removeEventListener('close', back), node.remove()) };
  }

  // Dialog Pustaka, bertab Lokal dan Daring. Tab terakhir diingat di browser ini.
  let libraryOpen = $state(false);
  let adminOpen = $state(false);
  const isAdmin = $derived(faculty.status === 'in' && faculty.role === 'admin');
  let libraryTab = $state(
    (() => {
      try {
        return localStorage.getItem('rps-editor.libraryTab') === 'faculty' ? 'faculty' : 'local';
      } catch {
        return 'local';
      }
    })()
  );
  /** Membuka dialog Pustaka di tab `t` (bawaan: tab terakhir). */
  function openLibrary(t = libraryTab) {
    exportOpen = saveOpen = false;
    libraryTab = t;
    libraryOpen = true;
  }
  const openIds = $derived(tabs.list.map((t) => t.id));

  function openEntry(entry) {
    if (tabs.list.some((t) => t.id === entry.id)) return switchTab(entry.id);
    try {
      openInTab(parseDocumentText(entry.json), entry.fileName, null, entry.id);
    } catch {
      ui.alert('Entri pustaka ini rusak dan tidak bisa dibuka.');
    }
  }

  function newDoc() {
    openInTab(emptyDocument());
  }

  // Katalog kurikulum prodi (Pustaka Daring): CPL/CPMK yang dipilih disalin ke RPS aktif sebagai satu langkah Undo.
  let curriculumOpen = $state(false);
  function useCatalog(cat, pick) {
    checkpoint();
    const n = importCatalog(app.doc, $state.snapshot(cat), pick);
    checkpoint();
    notify(
      n.cpl + n.cpmk
        ? `Dari katalog ${cat.nama}: ${n.cpl} CPL dan ${n.cpmk} CPMK ditambahkan`
        : 'Semua yang dipilih sudah ada di RPS ini (kodenya sama)'
    );
    return true;
  }

  /** Contoh RPS (Algoritma dan Struktur Data) di tab baru; belum tersimpan di mana pun. */
  function openSample() {
    openInTab(sampleDocument());
    clean = null;
    notify('Contoh RPS dibuka');
  }

  /** Membuka berkas .rps/.json, atau PDF/DOCX hasil ekspor app ini (data RPS tersimpan di dalamnya). */
  async function loadFile(file, handle) {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      const text = rpsFromPdf(new Uint8Array(await file.arrayBuffer()));
      if (!text) return ui.alert('PDF ini tidak berisi data RPS (bukan hasil ekspor RPS Editor, atau diekspor dengan isi dikunci/gambar).'), false;
      return loadText(text, rpsName(file.name.replace(/\.pdf$/i, '')), null);
    }
    if (/\.docx$/i.test(file.name)) {
      const text = rpsFromDocx(new Uint8Array(await file.arrayBuffer()));
      if (!text) return ui.alert('Berkas Word ini tidak berisi data RPS (bukan hasil ekspor RPS Editor). Untuk RPS lama berformat Word, pakai Asisten AI › Impor RPS lama.'), false;
      return loadText(text, rpsName(file.name.replace(/\.docx$/i, '')), null);
    }
    return loadText(await file.text(), file.name, handle);
  }

  function loadText(text, name, handle) {
    try {
      openInTab(parseDocumentText(text), name, handle);
      notify(`Dibuka: ${name}`);
      return true;
    } catch (e) {
      ui.alert(e instanceof SyntaxError ? 'Berkas bukan dokumen RPS yang valid.' : e.message);
      return false;
    }
  }

  // Jawaban AI yang ditempel: dokumen baru tanpa berkas, atau (revise) pengganti dokumen aktif yang bisa di-Undo.
  let aiOpen = $state(false);

  // Dialog besar (Pustaka, Admin, AI, Kurikulum) baru dimuat saat pertama kali dibuka agar aplikasi lebih cepat tampil.
  // Setelah dimuat dialog tetap terpasang, jadi isiannya (folder, filter, dsb.) tidak hilang saat ditutup.
  let LibraryDialog = $state(null);
  let AdminDialog = $state(null);
  let AiDialog = $state(null);
  let CurriculumDialog = $state(null);
  function loadDialog(load, set, close) {
    load().then((m) => set(m.default)).catch(() => {
      close();
      notify('Bagian aplikasi ini gagal dimuat. Periksa koneksi internet, lalu coba lagi.');
    });
  }
  $effect(() => {
    if (libraryOpen && !LibraryDialog) loadDialog(() => import('./lib/LibraryDialog.svelte'), (c) => (LibraryDialog = c), () => (libraryOpen = false));
  });
  $effect(() => {
    if (adminOpen && !AdminDialog) loadDialog(() => import('./lib/AdminDialog.svelte'), (c) => (AdminDialog = c), () => (adminOpen = false));
  });
  $effect(() => {
    if (aiOpen && !AiDialog) loadDialog(() => import('./lib/AiDialog.svelte'), (c) => (AiDialog = c), () => (aiOpen = false));
  });
  $effect(() => {
    if (curriculumOpen && !CurriculumDialog) loadDialog(() => import('./lib/CurriculumDialog.svelte'), (c) => (CurriculumDialog = c), () => (curriculumOpen = false));
  });
  function loadPasted(text, revise = false) {
    try {
      const doc = parseDocumentText(text);
      if (revise) {
        const old = $state.snapshot(app.doc);
        if (!doc.meta && old.meta) doc.meta = old.meta;
        replaceDocument(doc, app.fileName, app.fileHandle);
        notify('Revisi dari AI diterapkan — periksa kembali isinya (Ctrl+Z untuk membatalkan)');
        return true;
      }
      openInTab(doc);
      clean = null; // hasil AI belum ada salinannya di mana pun
      notify('Dokumen dari AI dibuka — periksa kembali isinya (tombol Periksa) sebelum diekspor');
      return true;
    } catch (e) {
      ui.alert(
        e instanceof SyntaxError
          ? 'Jawaban AI bukan JSON yang valid (mungkin terpotong). Minta AI mengulang dan menampilkan JSON secara lengkap.'
          : e.message
      );
      return false;
    }
  }

  async function open() {
    try {
      const f = await openJsonFile();
      if (f) await loadFile(f.file, f.handle);
    } catch (e) {
      ui.alert('Gagal membuka berkas: ' + e.message);
    }
  }

  async function save(saveAs = false) {
    const name = rpsName(app.fileName || `RPS-${slug(docTitle(app.doc))}`);
    const saved = fileMark();
    try {
      const handle = await saveJson(JSON.stringify(app.doc, null, 2), name, app.fileHandle, saveAs);
      if (handle === undefined) return;
      await saved();
      if (handle) {
        app.fileHandle = handle;
        app.fileName = handle.name;
        persist(current);
      }
      notify('Tersimpan sebagai berkas ' + (handle?.name ?? name));
    } catch (e) {
      ui.alert('Gagal menyimpan: ' + e.message);
    }
  }

  // Menu Simpan: ke Pustaka (browser ini) atau ke berkas .rps.
  let saveOpen = $state(false);
  let inLibrary = $state(false);
  async function toggleSaveMenu() {
    exportOpen = false;
    if (saveOpen) return (saveOpen = false);
    inLibrary = !!(await getEntry(tabs.active).catch(() => null));
    saveOpen = true;
  }

  // Tab yang tersimpan di Pustaka Lokal, untuk subjudul di kepala dan tooltip tab. Diperiksa ulang saat
  // daftar tab berubah, setelah menyimpan, dan saat dialog Pustaka ditutup (entri bisa dihapus di sana).
  let libIds = $state([]);
  let libTick = $state(0);
  $effect(() => {
    const ids = tabs.list.map((t) => t.id);
    if (libraryOpen) return;
    libTick;
    let live = true;
    Promise.all(ids.map((id) => getEntry(id).then((e) => (e ? id : null), () => null))).then((r) => {
      if (live) libIds = r.filter(Boolean);
    });
    return () => (live = false);
  });
  /** Tempat RPS di tab `t` tersimpan: Pustaka Daring / Pustaka Lokal, ditambah nama berkasnya bila ada. */
  function whereSaved(t, fileName) {
    const home = t.remote ? 'Pustaka Daring' : libIds.includes(t.id) ? 'Pustaka Lokal' : '';
    return [home, fileName].filter(Boolean).join(' · ') || 'Belum pernah disimpan';
  }
  const savedWhere = $derived(empty || !activeTab ? '' : whereSaved(activeTab, app.fileName));

  async function saveToLibrary() {
    checkpoint();
    const { id, remote } = activeTab;
    const saved = saveMark();
    try {
      await saveDoc(id, JSON.stringify(app.doc), app.fileName);
      libTick++;
      if (!(await getEntry(id))) return notify('Dokumen masih kosong, belum ada yang disimpan');
      if (!remote) saved(); // RPS daring: perubahannya tetap belum masuk ke Pustaka Daring
      notify('Tersimpan di Pustaka Lokal');
    } catch (e) {
      ui.alert('Gagal menyimpan ke Pustaka Lokal: ' + e.message);
    }
  }

  // Ctrl+S menyimpan ke tempat asal RPS: Pustaka Daring, Pustaka Lokal, atau berkas.
  let quickSaving = false;
  async function quickSave() {
    if (quickSaving || document.querySelector('dialog:modal')) return;
    quickSaving = true;
    try {
      if (activeTab.remote) await saveToFaculty();
      else if (await getEntry(tabs.active).catch(() => null)) await saveToLibrary();
      else await save(false);
    } finally {
      quickSaving = false;
    }
  }

  // Pustaka Daring. Tab yang tertaut menyimpan tab.remote: lihat Faculty.remoteOf.
  const facultyOpen = $derived(libraryOpen && libraryTab === 'faculty');
  let conflict = $state(null);
  let conflictChosen;
  const openRemoteIds = $derived(tabs.list.filter((t) => t.remote).map((t) => t.remote.id));
  // Komentar RPS daring di tab aktif, diikuti langsung selama tabnya aktif.
  const noteSop = $derived(faculty.status === 'in' && activeTab?.remote ? activeTab.remote.id : null);
  $effect(() => {
    const id = noteSop;
    untrack(() => Object.assign(notes, { sopId: id, list: [], error: '', focus: null, status: id ? 'loading' : 'idle' }));
    if (!id) return;
    return Faculty.watchComments(
      id,
      (list) => Object.assign(notes, { list, status: 'ready', error: '' }),
      (error) => Object.assign(notes, { status: 'error', error })
    );
  });
  /** Isian yang dipilih pengguna (klik atau Tab) menjadi tujuan komentar baru; fokus otomatis tidak dihitung. */
  function pickField(el) {
    const f = el?.closest?.('[data-field]')?.dataset.field;
    if (f) notes.focus = noteRef(f);
  }
  const openNotes = $derived(noteSop ? notes.list.filter((c) => !c.parent && !c.resolved).length : 0);
  // Isian yang punya komentar terbuka diberi penanda di halaman.
  $effect(() => {
    notes.marked = new Set(notes.list.filter((c) => !c.parent && !c.resolved).map((c) => currentRef(app.doc, c)).filter(Boolean));
  });
  $effect(() => {
    app.nameLocked = !!activeTab?.remote && !activeTab.remote.canRename;
  });
  $effect(() => {
    if (faculty.status === 'in' && (facultyOpen || openRemoteIds.length)) return Faculty.watchEditing();
  });
  $effect(() => {
    if (faculty.status !== 'in') return;
    untrack(() => {
      syncEditing();
      closeLockedViews();
    });
  });

  /**
   * Kunci edit: setiap RPS daring yang terbuka di tab dan boleh diedit dikunci atas nama akun ini, sehingga tidak bisa
   * dibuka orang lain sampai tabnya ditutup (atau kuncinya kedaluwarsa, lihat faculty.svelte.js).
   */
  function syncEditing() {
    Faculty.syncLocks(tabs.list.filter((t) => t.remote?.canEdit).map((t) => t.remote.id));
  }
  const tabDirty = (t) => (t.id === tabs.active ? JSON.stringify(app.doc) !== clean : stash.get(t.id)?.json !== stash.get(t.id)?.clean);

  /** RPS di tab `t` sedang dipegang orang lain: tab ditutup, atau dilepas dari Pustaka Daring bila ada perubahan. */
  function lockedOut(t, holder) {
    const who = holder?.name || 'orang lain';
    const title = tabTitle(t);
    if (!tabDirty(t)) {
      closeTab(t.id);
      ui.alert(`RPS "${title}" sedang diedit oleh ${who}, jadi tabnya ditutup. Buka lagi setelah ${who} selesai dan menutupnya.`, { title: 'RPS terkunci' });
    } else {
      Faculty.setEditing(t.remote.id, false);
      t.remote = null;
      ui.alert(
        `RPS "${title}" sedang diedit oleh ${who}. Perubahan Anda tetap ada di tab ini, tetapi tidak lagi tertaut ke Pustaka Daring: simpan sebagai berkas, atau unggah sebagai RPS baru.`,
        { title: 'RPS terkunci' }
      );
    }
  }
  Faculty.onLockLost((id, holder) => {
    const t = tabs.list.find((x) => x.remote?.id === id);
    if (t) lockedOut(t, holder);
  });

  /** Tab hanya-lihat dari sesi sebelumnya yang RPS-nya kini sedang diedit orang lain ikut ditutup. */
  async function closeLockedViews() {
    for (const t of tabs.list.filter((x) => x.remote && !x.remote.canEdit)) {
      const holder = await Faculty.lockedBy(t.remote.id);
      if (holder && tabs.list.includes(t)) lockedOut(t, holder);
    }
  }

  /** Membuka RPS daring di tab; ditolak bila sedang diedit orang lain. Hasilnya true bila terbuka. */
  async function openFacultySop(sop) {
    const opened = tabs.list.find((t) => t.remote?.id === sop.id);
    if (opened) {
      switchTab(opened.id);
      return true;
    }
    const holder = await Faculty.lockedBy(sop.id);
    if (holder) {
      ui.alert(`RPS "${sop.title || 'tanpa judul'}" sedang diedit oleh ${holder.name}, jadi belum bisa dibuka. Coba lagi setelah ${holder.name} selesai dan menutupnya.`, { title: 'RPS terkunci' });
      return false;
    }
    let doc;
    try {
      doc = parseDocumentText(sop.json);
    } catch {
      ui.alert('RPS ini rusak dan tidak bisa dibuka.');
      return false;

    }
    openInTab(doc);
    activeTab.remote = Faculty.remoteOf(sop);
    syncEditing();
    return true;
  }

  /** Membuka RPS daring `id` di tab (atau pindah ke tabnya). Hasilnya true bila berhasil. */
  async function openRemoteRps(id) {
    const opened = tabs.list.find((t) => t.remote?.id === id);
    if (opened) {
      switchTab(opened.id);
      return true;
    }
    if (faculty.status !== 'in') return void ui.alert('Pustaka Daring tidak bisa dihubungi. Periksa koneksi internet, lalu coba lagi.'), false;
    let sop;
    try {
      sop = await Faculty.getSop(id);
    } catch (e) {
      return void ui.alert(e.message), false;
    }
    if (!sop) return void ui.alert('RPS itu tidak ditemukan. Mungkin sudah dihapus, atau Anda tidak punya hak untuk melihatnya.'), false;
    if (!(await openFacultySop(sop))) return false;
    notify(`Dibuka: ${sop.title || 'RPS tanpa judul'}`);
    return true;
  }

  /** Membuka RPS daring `id`; bila `cid` diberikan, panel komentar dibuka dan komentar itu disorot. */
  async function openComment(id, cid = null) {
    if (!(await openRemoteRps(id)) || !cid) return;
    notes.highlight = { sop: id, cid };
    notesOpen = true;
  }

  // Tautan langsung: ?rps=ID (&komentar=ID) dibuka setelah akun dikenali, lalu dibersihkan dari alamat.
  let pendingLink = (() => {
    const q = new URLSearchParams(location.search);
    return q.get('rps') ? { id: q.get('rps'), cid: q.get('komentar') } : null;
  })();
  $effect(() => {
    if (faculty.status !== 'in' || !pendingLink) return;
    const l = pendingLink;
    pendingLink = null;
    history.replaceState(history.state, '', location.pathname);
    untrack(() => openComment(l.id, l.cid));
  });

  // Komentar dari RPS mana pun yang menyebut akun ini.
  $effect(() => {
    if (faculty.status !== 'in') {
      notes.mine = [];
      return;
    }
    return Faculty.watchMentions((list) => {
      notes.mine = list;
    });
  });
  // Bawaan RPS baru (universitas, fakultas) yang diatur admin; tetap memakai salinan di browser saat luring.
  $effect(() => {
    if (faculty.status === 'in') return Faculty.watchDefaults(applyDefaults);
  });

  /** Daftar pustaka baru dimuat: tab yang terbuka mengikuti hak akses terbaru. */
  function onFacultyLoaded(live) {
    for (const t of tabs.list) {
      const sop = t.remote && live.find((s) => s.id === t.remote.id);
      if (sop) Object.assign(t.remote, { ...Faculty.remoteOf(sop), rev: t.remote.rev, title: t.remote.title });
    }
    syncEditing();
  }

  /** RPS diganti namanya dari dialog: tab yang membukanya ikut, perubahan lain di tab itu tetap belum tersimpan. */
  function onFacultyRenamed(id, { from, rev, title }) {
    const t = tabs.list.find((x) => x.remote?.id === id);
    if (!t) return;
    t.remote.title = title;
    // Tab yang tertinggal dari revisi `from` tetap harus melihat konflik saat menyimpan.
    if (t.remote.rev === from) t.remote.rev = rev;
    const renamed = (json) => {
      if (json == null) return json;
      const d = JSON.parse(json);
      d.identitas.mataKuliah = title;
      return JSON.stringify(d);
    };
    if (t.id === tabs.active) {
      checkpoint();
      app.doc.identitas.mataKuliah = title;
      checkpoint();
      clean = renamed(clean);
    } else {
      const s = stash.get(t.id);
      s.past.push(s.json);
      s.future = [];
      s.json = renamed(s.json);
      s.clean = renamed(s.clean);
      t.title = title;
    }
  }

  /** RPS dipindahkan ke Recycle bin dari dialog. Bila tabnya dipertahankan karena belum tersimpan, hasilnya fungsi untuk menautkannya lagi (Urungkan); selain itu false. */
  function onFacultyBinned(id) {
    const t = tabs.list.find((x) => x.remote?.id === id);
    if (!t) return false;
    if (t.id === tabs.active) checkpoint();
    const dirty = t.id === tabs.active ? current !== clean : stash.get(t.id).json !== stash.get(t.id).clean;
    if (!dirty) {
      closeTab(t.id);
      return false;
    }
    const remote = t.remote;
    Faculty.setEditing(id, false);
    t.remote = null;
    // Urungkan: tab yang dipertahankan tertaut lagi ke RPS-nya.
    return () => {
      if (tabs.list.includes(t) && !t.remote) {
        t.remote = remote;
        syncEditing();
      }
    };
  }

  /** Isi tab yang membuka RPS daring `id` (termasuk perubahan yang belum tersimpan), atau null. */
  function facultyTabJson(id) {
    const t = tabs.list.find((x) => x.remote?.id === id);
    return t ? tabJson(t.id) : null;
  }

  /**
   * Versi lama dari Riwayat dimuat ke tab yang membuka RPS `id` sebagai satu langkah suntingan: bisa di-Undo, dan baru
   * menjadi isi terkini di Pustaka Daring setelah disimpan. Nama mata kuliah tidak ikut mundur, sama seperti Kembalikan biasa.
   * `local`: `id` adalah id tab (= id entri Pustaka Lokal).
   */
  function restoreIntoTab(id, json, local = false) {
    const t = tabs.list.find((x) => (local ? x.id === id : x.remote?.id === id));
    if (!t) return;
    let doc;
    try {
      doc = parseDocumentText(json);
    } catch {
      return ui.alert('Versi ini rusak dan tidak bisa dimuat.');
    }
    switchTab(t.id);
    checkpoint();
    doc.identitas.mataKuliah = app.doc.identitas.mataKuliah;
    app.doc = doc;
    checkpoint();
    notify(`Versi lama dimuat. Simpan ke ${local ? 'Pustaka Lokal' : 'Pustaka Daring'} untuk menerapkannya, atau Urungkan (Ctrl+Z).`);
  }

  /** Tab tertaut ke `remote`, dan isi yang baru tersimpan tidak lagi dianggap perubahan. */
  function linkTab(tab, doc, remote) {
    const json = JSON.stringify(doc);
    tab.remote = remote;
    if (tab.id === tabs.active) {
      const untouched = JSON.stringify(app.doc) === json;
      clean = json;
      // Nama di pustaka yang menang, mis. pembuatnya mengganti nama selagi tab ini terbuka.
      if (untouched && docTitle(doc) !== remote.title) {
        app.doc.identitas.mataKuliah = remote.title;
        commit(JSON.stringify(app.doc));
        clean = current;
      }
    } else markClean(tab.id, json);
    syncEditing();
  }

  /** Mengunggah tab aktif ke `folder`, atau menyimpan perubahannya bila sudah tertaut. Hasil: berhasil atau tidak. */
  async function saveToFaculty(folder = null) {
    await Faculty.start();
    if (faculty.status !== 'in') {
      openLibrary('faculty');
      return false;
    }
    checkpoint();
    const tab = activeTab;
    const doc = $state.snapshot(app.doc);
    try {
      if (!tab.remote) {
        if (isBlank(doc)) return notify('Dokumen masih kosong, belum ada yang diunggah'), false;
        if (!(await checkDone('unggah'))) return false;
        linkTab(tab, doc, await Faculty.uploadSop(doc, undefined, folder));
        notify('Diunggah ke Pustaka Daring.');
        return true;
      }
      const { id, rev } = tab.remote;
      let r;
      try {
        if (!tab.remote.canEdit) throw new Faculty.FacultyError('denied', 'Anda hanya punya hak lihat pada RPS ini.');
        r = await Faculty.saveSop(id, doc, rev);
      } catch (e) {
        if (!['conflict', 'gone', 'denied'].includes(e.code)) throw e;
        const canOverwrite = e.code === 'conflict';
        const choice = await new Promise((resolve) => {
          conflictChosen = resolve;
          conflict = { canOverwrite, by: e.by, at: e.at, message: e.message };
        });
        if (choice === 'cancel') return false;
        if (choice === 'overwrite') r = await Faculty.saveSop(id, doc, rev, { overwrite: true });
        else {
          const title = `Salinan dari ${docTitle(doc) || 'RPS tanpa judul'}`.slice(0, 300);
          const copy = await Faculty.uploadSop(doc, title, tab.remote.folder);
          Faculty.setEditing(id, false);
          linkTab(tab, doc, copy);
          notify('Disimpan sebagai salinan milik Anda.');
          return true;
        }
      }
      linkTab(tab, doc, { ...$state.snapshot(tab.remote), rev: r.rev, title: r.title });
      notify(r.unchanged ? 'Tidak ada perubahan untuk disimpan.' : 'Tersimpan di Pustaka Daring.');
      return true;
    } catch (e) {
      ui.alert(e.message);
      return false;
    }
  }

  function chooseConflict(choice) {
    conflict = null;
    conflictChosen?.(choice);
  }

  // Ekspor PDF selalu lewat pratinjau dulu; unduhan dilakukan dari dialog.
  let pdfDoc = $state(null);
  let pdfSaved;
  // Perlindungan isi PDF (lihat PDF_PROTECT), diingat per browser.
  let pdfProtect = $state(PDF_PROTECT.includes(getPref('pdfProtect')) ? getPref('pdfProtect') : 'none');
  // Teks watermark (kosong: tanpa watermark), juga diingat per browser.
  let pdfWatermark = $state(getPref('pdfWatermark') ?? '');
  // Halaman yang diekspor (lihat PDF_PARTS): semua, RPS tanpa Lembar Kerja, atau Lembar Kerja saja; diingat per browser.
  let pdfPart = $state(PDF_PARTS.includes(getPref('pdfPart')) ? getPref('pdfPart') : 'all');
  let pdfBusy = $state(false);
  let pdfRun = 0;
  // PDF gabungan beberapa RPS: { docs, title }; null = PDF dari dokumen aktif.
  let pdfBook = $state(null);
  async function buildPdf() {
    const run = ++pdfRun;
    pdfBusy = true;
    try {
      // "Lembar Kerja saja" (diingat dari ekspor sebelumnya) untuk RPS tanpa Lembar Kerja: kembali ke semua halaman.
      if (!pdfBook && pdfPart === 'lk' && !app.doc.lembarKerja.length) {
        pdfPart = 'all';
        notify('RPS ini belum punya Lembar Kerja, jadi semua halaman diekspor.');
      }
      const opts = { protect: pdfProtect, watermark: pdfWatermark, part: pdfPart };
      const out = pdfBook ? await exportPdfBook(pdfBook.docs, pdfBook.title, opts) : await exportPdf(app.doc, opts);
      if (run === pdfRun) pdfDoc = out; // pilihan diganti lagi selagi dibuat: hasil lama dibuang
    } catch (e) {
      ui.alert('Gagal membuat PDF: ' + e.message);
    } finally {
      if (run === pdfRun) pdfBusy = false;
    }
  }
  /** Sebelum ekspor: ingatkan bila RPS daring ini masih punya komentar terbuka. false = batal, panel komentar dibuka. */
  async function reviewDone() {
    const n = openNotes;
    if (!n) return true;
    const go = await ui.confirm(`Masih ada ${n} komentar yang belum ditandai selesai pada RPS ini. Komentar tidak ikut diekspor.`, {
      title: 'Komentar belum selesai',
      ok: 'Tetap ekspor',
      cancel: 'Lihat komentar'
    });
    if (!go) notesOpen = true;
    return go;
  }

  /**
   * Sebelum ekspor, cetak, atau unggah pertama: ingatkan bila Periksa masih menemukan kesalahan atau peringatan.
   * false = batal, panel Periksa dibuka. Temuan yang sama tidak ditanyakan lagi setelah dijawab "Tetap …".
   */
  let checkAllowed = '';
  async function checkDone(verb) {
    const list = issues.filter((i) => i.level !== 'info');
    if (!list.length) return true;
    const sig = tabs.active + '\n' + list.map((i) => i.msg).join('\n');
    if (sig === checkAllowed) return true;
    const counts = [issueErrors && `${issueErrors} kesalahan`, issueWarns && `${issueWarns} peringatan`].filter(Boolean).join(' dan ');
    const top = list.slice(0, 6).map((i) => `• ${i.msg}`).join('\n');
    const more = list.length > 6 ? `\n…dan ${list.length - 6} lainnya.` : '';
    const go = await ui.confirm(`Pemeriksaan menemukan ${counts} pada RPS ini:\n\n${top}${more}`, {
      title: 'RPS belum lengkap',
      ok: `Tetap ${verb}`,
      cancel: 'Perbaiki dulu'
    });
    if (go) checkAllowed = sig;
    else checkOpen = true;
    return go;
  }

  async function pdf() {
    if (pdfBusy || !(await checkDone('ekspor')) || !(await reviewDone())) return;
    pdfBook = null;
    pdfSaved = fileMark();
    buildPdf();
  }

  /** Cetak: pratinjau PDF dibuka, lalu dialog cetak browser langsung muncul. */
  let pdfPrint = $state(false);
  async function printPdf() {
    if (pdfBusy || !(await checkDone('cetak')) || !(await reviewDone())) return;
    pdfPrint = true;
    pdfBook = null;
    pdfSaved = null;
    buildPdf();
  }

  /** Menggabungkan beberapa RPS ({ json, title }) menjadi satu PDF berdaftar isi, lalu menampilkan pratinjaunya. */
  function makeBook(items, title) {
    if (pdfBusy) return;
    const docs = [];
    const bad = [];
    for (const it of items) {
      try {
        docs.push(parseDocumentText(it.json));
      } catch {
        bad.push(it.title || 'RPS tanpa judul');
      }
    }
    if (!docs.length) return ui.alert('Tidak ada RPS yang bisa digabung.');
    if (bad.length) notify(`${bad.length} RPS rusak dilewati: ${bad.join(', ')}`);
    pdfBook = { docs, title };
    buildPdf();
  }

  /** Semua tab yang terbuka digabung menjadi satu PDF, urut seperti tabnya. */
  async function bookFromTabs() {
    const items = tabs.list.map((t) => ({ json: tabJson(t.id), title: tabTitle(t) }));
    const raw = await ui.prompt(`${items.length} RPS dari tab yang terbuka digabung menjadi satu PDF, diawali halaman daftar isi. Judul halaman depan:`, 'Kumpulan RPS', {
      title: 'Gabung tab jadi satu PDF',
      ok: 'Buat PDF',
      maxlength: 200
    });
    const title = raw?.trim().replace(/\s+/g, ' ');
    if (title) makeBook(items, title);
  }
  /** Pilihan di dialog pratinjau berubah: diingat, lalu PDF dibuat ulang. */
  function setPdfOptions({ protect = pdfProtect, watermark = pdfWatermark, part = pdfPart }) {
    pdfProtect = protect;
    pdfPart = part;
    setPref('pdfPart', pdfPart);
    pdfWatermark = watermark.trim().slice(0, 60);
    setPref('pdfProtect', pdfProtect);
    setPref('pdfWatermark', pdfWatermark);
    if (pdfDoc) buildPdf();
  }

  // Ekspor Word dimuat terpisah agar tidak memperbesar muatan awal.
  let exportBusy = $state('');
  async function exportDocxFile() {
    if (!(await checkDone('ekspor')) || !(await reviewDone())) return;
    exportBusy = 'DOCX';
    const saved = fileMark();
    try {
      const blob = await (await import('./lib/docx.js')).exportDocx(app.doc);
      downloadBlob(blob, `RPS-${slug(docTitle(app.doc))}.docx`);
      saved();
    } catch (e) {
      ui.alert('Gagal membuat DOCX: ' + e.message);
    } finally {
      exportBusy = '';
    }
  }

  // Properti dokumen (metadata berkas ekspor), disimpan di dokumen sehingga ikut tersimpan dan bisa di-Undo.
  let metaOpen = $state(false);
  function saveMeta(values) {
    const before = JSON.stringify(app.doc.meta ?? null);
    setMeta(app.doc, values);
    if (JSON.stringify(app.doc.meta ?? null) !== before && pdfDoc) buildPdf();
  }

  function onKey(e) {
    // Tutup tab dokumen: Alt+W. Ctrl+W dicadangkan browser dan hanya sampai ke sini di aplikasi terpasang.
    // altKey !== ctrlKey menyingkirkan AltGr (Ctrl+Alt) yang dipakai mengetik di sebagian papan ketik.
    if (e.code === 'KeyW' && !e.shiftKey && !e.metaKey && e.altKey !== e.ctrlKey) {
      if (empty) return;
      e.preventDefault();
      if (!e.repeat && !document.querySelector('dialog[open]')) closeTab(tabs.active);
      return;
    }
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if ((k === '/' || e.code === 'Slash') && !e.altKey) {
      e.preventDefault();
      if (!document.querySelector('dialog[open]')) showShortcuts();
      return;
    }
    if (empty && (k === 's' || k === 'p' || k === 'f' || k === 'h')) return e.preventDefault();
    if (k === 's') {
      e.preventDefault();
      if (e.shiftKey) save(true);
      else if (!e.repeat) quickSave();
    } else if (k === 'o') {
      e.preventDefault();
      open();
    } else if (k === 'p' && e.shiftKey) {
      e.preventDefault();
      pdf();
    } else if (k === 'p') {
      // Cetak lewat PDF agar hasilnya sama dengan ekspor; saat pratinjau terbuka, dialognya sendiri yang mencetak.
      e.preventDefault();
      if (!pdfDoc) printPdf();
    } else if (k === 'f' || k === 'h') {
      e.preventDefault();
      findOpen = true;
    } else if ((k === 'z' || k === 'y') && !e.target.closest?.('input, textarea, [contenteditable]')) {
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo();
      else undo();
    }
  }

  // Buka JSON lewat seret-lepas atau "Buka dengan" (PWA file handler).
  let dragging = $state(false);
  async function onDrop(e) {
    e.preventDefault();
    dragging = false;
    for (const file of e.dataTransfer?.files ?? []) await loadFile(file, null);
  }

  /** Perubahan yang belum disimpan pada entri pustaka menjadi entri tersendiri, agar versi tersimpannya tidak tertimpa. */
  async function keepOldTab(id, json, name) {
    const old = await getEntry(id);
    if (!old || JSON.stringify(parseDocumentText(old.json)) === json) return saveDoc(id, json, name);
    const doc = JSON.parse(json);
    doc.identitas.mataKuliah = `${docTitle(doc) || 'RPS tanpa judul'} (perubahan belum disimpan)`;
    await saveDoc(newTabId(), JSON.stringify(doc), name);
  }

  // Aplikasi hanya untuk akun yang didaftarkan admin (lihat .signin-gate dan Faculty.canUseApp).
  const signedIn = $derived(Faculty.canUseApp());
  $effect(() => {
    if (!signedIn) untrack(() => (libraryOpen = false));
  });

  // Tur pengenalan: muncul sekali untuk pengguna baru di browser ini, bisa dibuka lagi dari tombol "?".
  let tourOpen = $state(false);
  $effect(() => {
    if (!signedIn || getPref('tourDone')) return;
    let timer;
    const tryStart = () => {
      // Tunggu sampai tidak ada dialog lain yang terbuka (mis. pemulihan sesi).
      if (document.querySelector('dialog[open]')) timer = setTimeout(tryStart, 1000);
      else tourOpen = true;
    };
    timer = setTimeout(tryStart, 700);
    return () => clearTimeout(timer);
  });
  function startTour() {
    exportOpen = saveOpen = helpOpen = false;
    tourOpen = true;
  }

  // Menu Bantuan (tombol ?): tur pengenalan dan daftar pintasan keyboard (juga Ctrl+/).
  let helpOpen = $state(false);
  let shortcutsOpen = $state(false);
  function showShortcuts() {
    exportOpen = saveOpen = helpOpen = false;
    shortcutsOpen = true;
  }

  onMount(() => {
    Faculty.start();
    pruneHandles();
    const session = loadSession();
    if (session) {
      resumeSession(session);
    } else {
      // Aplikasi dibuka kosong: tab dari sesi sebelumnya disimpan ke Pustaka (bisa dibuka lagi dari sana).
      for (const t of tabs.list) {
        const [json, name] = t.id === tabs.active ? [current, app.fileName] : [stash.get(t.id)?.json, t.fileName];
        if (json) keepOldTab(t.id, json, name).catch(() => {});
      }
      const blank = JSON.stringify(emptyDocument());
      const id = newTabId();
      stash.clear();
      tabs.list.splice(0, tabs.list.length, { id, title: '', fileName: null });
      tabs.active = id;
      app.fileName = null;
      app.fileHandle = null;
      past = [];
      future = [];
      restore(blank);
      clean = blank;
      setEmpty(true);
    }
    const onFs = () => (fullscreen = !!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    window.addEventListener('wheel', onCtrlWheel, { passive: false });
    if ('launchQueue' in window) {
      window.launchQueue.setConsumer(async (params) => {
        for (const handle of params.files ?? []) {
          await loadFile(await handle.getFile(), handle);
        }
      });
    }
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      window.removeEventListener('wheel', onCtrlWheel);
    };
  });
</script>

<svelte:window
  onbeforeunload={onBeforeUnload}
  onpagehide={onPageHide}
  onpageshow={(e) => e.persisted && faculty.status === 'in' && syncEditing()}
  onpointerdowncapture={Faculty.touch}
  onkeydowncapture={Faculty.touch}
  onkeydown={(e) => {
    if (!signedIn) return;
    if (e.key === 'Escape') {
      exportOpen = saveOpen = helpOpen = false;
    }
    onKey(e);
  }}
  onpointerdown={(e) => {
    if (e.target.closest?.('.export')) return;
    exportOpen = false;
    saveOpen = false;
    helpOpen = false;
  }}
/>

{#snippet libraryButton(cls)}
  {@const fresh = unseenMentions(faculty.user?.uid)}
  <button
    class="{cls} lib-btn"
    onclick={() => {
      if (fresh) notes.wantMentions = true; // langsung ke daftar "Menyebut saya"
      openLibrary(fresh ? 'faculty' : undefined);
    }}
    aria-haspopup="dialog"
    title={fresh ? `${fresh} komentar baru menyebut Anda` : 'Buka RPS dari Pustaka Lokal atau Pustaka Daring'}
  >
    <Icon name="book" size={15} />Pustaka{#if fresh}<span class="mention-dot" aria-label="{fresh} sebutan baru">{fresh}</span>{/if}
  </button>
{/snippet}

<div
  class="app"
  class:dragging
  inert={!signedIn}
  role="application"
  ondragover={(e) => {
    if (e.dataTransfer?.types.includes('Files')) {
      e.preventDefault();
      dragging = true;
    }
  }}
  ondragleave={(e) => {
    if (!e.relatedTarget) dragging = false;
  }}
  ondrop={onDrop}
>
  <header class="topbar">
    <div class="brand">
      <img src="./favicon.svg" alt="" width="26" height="26" />
      <div>
        <strong>RPS Editor</strong>
        {#if savedWhere}<small>{savedWhere}</small>{/if}
      </div>
    </div>
    <nav class="toolbar">
      <button class="btn ghost" data-tour="new" onclick={newDoc} title="Dokumen baru"><Icon name="filePlus" size={15} />Baru</button>
      <button class="btn ghost" onclick={open} title="Buka berkas .rps (Ctrl+O)"><Icon name="folder" size={15} />Buka</button>
      <button class="btn ghost" onclick={openSample} title="Buka contoh RPS (Algoritma dan Struktur Data)"><Icon name="file" size={15} />Contoh</button>
      <button class="btn ghost" data-tour="curriculum" onclick={() => (curriculumOpen = true)} aria-haspopup="dialog" title="Katalog CPL/CPMK per prodi: pakai di RPS ini, atau kelola bila Anda pengelola prodi"><Icon name="book" size={15} />Kurikulum</button>
      <button class="btn ghost" data-tour="ai" onclick={() => (aiOpen = true)} aria-haspopup="dialog" title="Susun RPS baru, impor RPS lama (PDF/Word), atau revisi RPS ini dengan bantuan asisten AI"><Icon name="sparkle" size={15} />Asisten AI</button>
      {@render libraryButton('btn ghost')}
      <div class="export">
        <button class="btn ghost" data-tour="save" onclick={toggleSaveMenu} disabled={empty} aria-haspopup="menu" aria-expanded={saveOpen} title="Simpan ke Pustaka Lokal, Pustaka Daring, atau sebagai berkas .rps">
          <Icon name="save" size={15} />
          Simpan
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {#if saveOpen}
          <div class="export-menu left" role="menu">
            <button role="menuitem" onclick={() => ((saveOpen = false), saveToLibrary())}>
              <Icon name="laptop" />
              <strong>Ke Pustaka Lokal{inLibrary ? ' ✓' : ''}</strong>
              <small>{inLibrary ? `Simpan perubahan ke RPS ini${activeTab?.remote ? '' : ' · Ctrl+S'}` : 'Disimpan di browser ini, buka lagi dari Pustaka Lokal'}</small>
            </button>
            <button role="menuitem" onclick={() => ((saveOpen = false), saveToFaculty())}>
              <Icon name="cloud" />
              <strong>Ke Pustaka Daring{activeTab?.remote ? ' ✓' : ''}</strong>
              <small>{activeTab?.remote ? 'Simpan perubahan ke RPS daring ini · Ctrl+S' : 'Unggah sebagai RPS daring baru (private)'}</small>
            </button>
            <button role="menuitem" onclick={() => ((saveOpen = false), save(false))}>
              <Icon name="save" />
              <strong>Sebagai berkas .rps</strong><small>{app.fileHandle ? `Timpa ${app.fileName}` : 'Pilih lokasi di perangkat'}{activeTab?.remote || inLibrary ? '' : ' · Ctrl+S'}</small>
            </button>
            <button role="menuitem" onclick={() => ((saveOpen = false), save(true))}>
              <Icon name="filePlus" />
              <strong>Simpan berkas sebagai…</strong><small>Berkas .rps baru · Ctrl+Shift+S</small>
            </button>
          </div>
        {/if}
      </div>
      {#if isAdmin}<button class="btn ghost adm-btn" onclick={() => (adminOpen = true)} aria-haspopup="dialog" aria-label="Admin" title="Admin: anggota, grup, dan penyimpanan"><Icon name="settings" size={15} /><span class="lbl">Admin</span></button>{/if}
      <span class="sep"></span>
      <button class="icon" onclick={undo} disabled={!canUndo} title="Urungkan (Ctrl+Z)" aria-label="Urungkan"><Icon name="undo" /></button>
      <button class="icon" onclick={redo} disabled={!canRedo} title="Ulangi (Ctrl+Y)" aria-label="Ulangi"><Icon name="redo" /></button>
      <button class="icon" class:on={findOpen} onclick={() => (findOpen = !findOpen)} title="Cari & ganti (Ctrl+F)" aria-label="Cari dan ganti">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
      </button>
      <button class="icon" onclick={toggleFullscreen} title={fullscreen ? 'Keluar dari layar penuh' : 'Layar penuh'} aria-label="Layar penuh">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if fullscreen}<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />{:else}<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />{/if}
        </svg>
      </button>
      <button class="icon" onclick={toggleTheme} title={theme === 'dark' ? 'Mode terang' : 'Mode gelap'} aria-label="Ganti tema">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          {#if theme === 'dark'}<circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />{:else}<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z" />{/if}
        </svg>
      </button>
      <div class="export">
        <button
          class="icon"
          class:on={helpOpen}
          data-tour="tour"
          onclick={() => ((exportOpen = saveOpen = false), (helpOpen = !helpOpen))}
          aria-haspopup="menu"
          aria-expanded={helpOpen}
          title="Bantuan: tur pengenalan dan pintasan keyboard"
          aria-label="Bantuan"><Icon name="help" /></button
        >
        {#if helpOpen}
          <div class="export-menu" role="menu">
            <button role="menuitem" onclick={startTour}>
              <Icon name="help" />
              <strong>Tur pengenalan</strong><small>Kenali bagian-bagian aplikasi langkah demi langkah</small>
            </button>
            <button role="menuitem" onclick={showShortcuts}>
              <Icon name="keyboard" />
              <strong>Pintasan keyboard</strong><small>Daftar semua pintasan · Ctrl+/</small>
            </button>
            <p class="copyright">© 2026 Randy Cahya Wihandika. Hak cipta dilindungi (all rights reserved).</p>
          </div>
        {/if}
      </div>
      <span class="sep"></span>
      <button
        class="btn ghost check-btn"        class:on={checkOpen}
        disabled={empty}
        onclick={() => (checkOpen = !checkOpen)}
        title={issueErrors + issueWarns ? `${issueErrors} salah, ${issueWarns} peringatan` : 'Tidak ada temuan'}
      >
        <Icon name="checklist" size={15} />
        Periksa
        {#if issueErrors + issueWarns}
          <span class="badge" class:err={issueErrors}>{issueErrors + issueWarns}</span>
        {:else}
          <span class="badge ok">✓</span>
        {/if}
      </button>
      <button
        class="btn ghost notes-btn"
        class:on={notesOpen}
        disabled={empty}
        onclick={() => (notesOpen = !notesOpen)}
        title={activeTab?.remote ? (openNotes ? `${openNotes} komentar belum selesai` : 'Komentar dan balasan dari peninjau') : 'Komentar untuk RPS di Pustaka Daring'}
      >
        <Icon name="comment" size={15} />
        Komentar
        {#if openNotes}<span class="badge">{openNotes}</span>{/if}
      </button>
      <div class="export">
        <button class="btn primary" data-tour="export" onclick={() => ((saveOpen = helpOpen = false), (exportOpen = !exportOpen))} aria-haspopup="menu" aria-expanded={exportOpen} disabled={!!exportBusy || empty}>
          <Icon name="export" size={15} />
          {exportBusy ? `Membuat ${exportBusy}…` : 'Ekspor'}
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {#if exportOpen}
          <div class="export-menu" role="menu">
            <button role="menuitem" onclick={() => ((exportOpen = false), pdf())}>
              <Icon name="file" />
              <strong>PDF</strong><small>Pratinjau lalu unduh · Ctrl+Shift+P</small>
            </button>
            <button role="menuitem" onclick={() => ((exportOpen = false), printPdf())}>
              <Icon name="print" />
              <strong>Cetak</strong><small>Langsung ke printer, sama dengan PDF · Ctrl+P</small>
            </button>
            <button role="menuitem" onclick={() => ((exportOpen = false), exportDocxFile())}>
              <Icon name="fileText" />
              <strong>Word (.docx)</strong><small>Tabel Word yang bisa diedit; bisa dibuka lagi di sini</small>
            </button>
            {#if tabs.list.length > 1}
              <button role="menuitem" onclick={() => ((exportOpen = false), bookFromTabs())}>
                <Icon name="book" />
                <strong>PDF gabungan semua tab…</strong><small>{tabs.list.length} RPS dalam satu PDF berdaftar isi</small>
              </button>
            {/if}
            <button role="menuitem" class="divided" onclick={() => ((exportOpen = false), (metaOpen = true))}>
              <Icon name="info" />
              <strong>Properti dokumen…</strong><small>Judul, penulis, subjek, dan kata kunci berkas</small>
            </button>
          </div>
        {/if}
      </div>
    </nav>
  </header>

  <div class="tabbar">
    <div
      class="tabs"
      role="tablist"
      aria-label="Dokumen terbuka"
      onwheel={(e) => {
        // Roda vertikal menggeser deretan tab ke samping.
        if (!e.deltaY || e.ctrlKey || e.metaKey || e.currentTarget.scrollWidth <= e.currentTarget.clientWidth) return;
        e.preventDefault();
        e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {#each empty ? [] : tabs.list as t (t.id)}
        <div
          class="doc-tab"
          class:active={t.id === tabs.active}
          class:dragged={t.id === draggedTab}
          title={whereSaved(t, t.id === tabs.active ? app.fileName : t.fileName)}
          role="presentation"
          draggable="true"
          ondragstart={(e) => {
            draggedTab = t.id;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', tabTitle(t));
          }}
          ondragover={(e) => {
            if (!draggedTab) return;
            e.preventDefault();
            moveTab(draggedTab, t.id, e);
          }}
          ondrop={(e) => {
            if (!draggedTab) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          ondragend={endTabDrag}
          oncontextmenu={(e) => openTabMenu(e, t)}
          onmousedown={(e) => e.button === 1 && e.preventDefault()}
          onauxclick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              closeTab(t.id);
            }
          }}
        >
          <button role="tab" aria-selected={t.id === tabs.active} onclick={() => switchTab(t.id)}>
            {#if isDirty(t)}<span class="unsaved" role="img" aria-label="Belum disimpan" title="Ada perubahan yang belum disimpan. Tekan Ctrl+S untuk menyimpan."></span>{/if}
            {tabTitle(t)}
          </button>
          <button class="close" onclick={() => closeTab(t.id)} title="Tutup tab (Alt+W)" aria-label="Tutup {tabTitle(t)}">×</button>
        </div>
      {/each}
      <button class="add" onclick={() => addTab(emptyDocument())} title="Tab baru (dokumen kosong)"><Icon name="plus" size={14} /><span>Tab baru</span></button>
    </div>
    <FormatBar />
    <span class="tab-sep"></span>
    <div class="zoom" title="Zoom pratinjau">
      <span class="zoom-label">Zoom</span>
      <button class="zoom-step" onclick={() => zoomStep(-1)} disabled={zoom <= ZOOM_MIN} title="Perkecil (Ctrl+roda mouse)" aria-label="Perkecil">−</button>
      <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step="1" bind:value={zoom} aria-label="Zoom pratinjau" />
      <button class="zoom-step" onclick={() => zoomStep(1)} disabled={zoom >= ZOOM_MAX} title="Perbesar (Ctrl+roda mouse)" aria-label="Perbesar">+</button>
      <span class="zoom-val">{zoom}%</span>
    </div>
  </div>

  <main class="workspace" class:with-notes={notesOpen}>
    <section
      class="preview"
      onpointerdown={(e) => pickField(e.target)}
      onkeyup={(e) => e.key === 'Tab' && pickField(document.activeElement)}
    >
      {#if activeTab?.remote && !activeTab.remote.canEdit}
        <div class="waiting" role="status">
          <span><strong>Anda hanya punya hak lihat pada RPS ini.</strong> Perubahan hanya bisa disimpan sebagai salinan milik Anda.</span>
        </div>
      {/if}
      {#if docFont !== 'calibri'}
        <div class="font-warn">
          <span>
            <strong>Dokumen RPS wajib memakai Calibri.</strong> Calibri belum tersedia di browser ini, jadi sementara dipakai
            Carlito (ukuran identik).
            {#if canQueryFonts}Ambil Calibri yang terpasang di perangkat,{/if} atau pilih file <code>calibri.ttf</code> dan
            <code>calibrib.ttf</code> (di Windows: <code>C:\Windows\Fonts</code>). Cukup sekali; font disimpan di browser ini.
          </span>
          <span class="actions">
            {#if canQueryFonts}<button class="btn small primary" onclick={() => setCalibri(useSystemCalibri)}>Pakai Calibri perangkat</button>{/if}
            <button class="btn small" onclick={() => fontFiles.click()}><Icon name="upload" size={14} />Pilih file Calibri…</button>
          </span>
          <input
            bind:this={fontFiles}
            type="file"
            accept=".ttf,.otf,font/ttf,font/otf"
            multiple
            hidden
            onchange={(e) => {
              const files = [...e.currentTarget.files];
              e.currentTarget.value = '';
              if (files.length) setCalibri(() => useCalibriFiles(files));
            }}
          />
        </div>
      {/if}
      {#if empty}
        <div class="no-doc">
          <strong>Tidak ada RPS yang terbuka</strong>
          <span>Buat RPS baru, buka berkas, buka contoh, atau pilih dari Pustaka.</span>
          <span class="actions">
            <button class="btn primary" onclick={newDoc}><Icon name="filePlus" size={15} />Baru</button>
            <button class="btn" onclick={open}><Icon name="folder" size={15} />Buka</button>
            <button class="btn" onclick={openSample}><Icon name="file" size={15} />Contoh</button>
            {@render libraryButton('btn')}
          </span>
        </div>
      {:else}
        <div class="preview-scroll" data-tour="page" bind:this={previewScroll}>
          <Preview {pages} {zoom} />
        </div>
      {/if}
    </section>
    <CommentPanel
      bind:open={notesOpen}
      doc={app.doc}
      remote={activeTab?.remote ?? null}
      onjump={jumpTo}
      onnotify={notify}
      onupload={async () => {
        if (await saveToFaculty()) notesOpen = true;
      }}
    />
  </main>

  {#if $needRefresh}
    <div class="banner">
      Versi baru tersedia.
      <button class="btn small primary" onclick={() => updateServiceWorker(true)}><Icon name="refresh" size={14} />Muat ulang</button>
      <button class="btn small ghost" onclick={() => needRefresh.set(false)}>Nanti</button>
    </div>
  {:else if $offlineReady}
    <div class="banner">
      Aplikasi siap dipakai secara offline.
      <button class="btn small ghost" onclick={() => offlineReady.set(false)}>Tutup</button>
    </div>
  {/if}

  <PdfPreviewDialog
    bind:pdf={pdfDoc}
    bind:printNow={pdfPrint}
    ondownload={() => !pdfBook && pdfSaved?.()}
    protect={pdfProtect}
    watermark={pdfWatermark}
    part={pdfPart}
    busy={pdfBusy}
    onoptions={setPdfOptions}
    onmeta={pdfBook ? null : () => (metaOpen = true)}
    title={pdfBook ? `Pratinjau PDF gabungan · ${pdfBook.docs.length} RPS` : 'Pratinjau PDF'}
    pages={pdfBook ? [] : pagesOf(pages, pdfPart)}
    filename={pdfBook ? `${slug(pdfBook.title) || 'Kumpulan-RPS'}.pdf` : `RPS-${slug(docTitle(app.doc))}.pdf`}
    fontNote={docFont === 'calibri' ? '' : 'Calibri belum tersedia, PDF memakai Carlito (ukuran identik)'}
  />
  <FindPanel
    bind:open={findOpen}
    onnotify={notify}
    onjump={(f) => jumpTo(f.ref)}
  />
  {#if tabMenu}<ContextMenu x={tabMenu.x} y={tabMenu.y} items={tabMenu.items} onclose={() => (tabMenu = null)} />{/if}
  <CheckPanel bind:open={checkOpen} {issues} doc={app.doc} onjump={jumpTo} />

  {#if AdminDialog}<AdminDialog bind:open={adminOpen} onnotify={notify} />{/if}
  {#if LibraryDialog}<LibraryDialog
    bind:open={libraryOpen}
    bind:tab={libraryTab}
    local={{
      openIds,
      current: tabs.active,
      onopen: openEntry,
      onsave: saveToLibrary,
      cansave: !empty,
      onnotify: notify,
      onbook: makeBook,
      tabjson: (id) => (tabs.list.some((t) => t.id === id) ? tabJson(id) : null),
      onrestoretab: (id, json) => restoreIntoTab(id, json, true)
    }}
    faculty={{
      openIds: openRemoteIds,
      cansave: !empty && !activeTab?.remote,
      onopen: openFacultySop,
      onupload: async (folder) => {
        if (await saveToFaculty(folder)) libraryOpen = false;
      },
      oncreate: async (name, folder) => {
        const doc = emptyDocument();
        doc.identitas.mataKuliah = name;
        const remote = await Faculty.uploadSop(doc, name, folder);
        openInTab(doc);
        activeTab.remote = remote;
        syncEditing();
      },
      onloaded: onFacultyLoaded,
      onrenamed: onFacultyRenamed,
      onbinned: onFacultyBinned,
      onnotify: notify,
      tabjson: facultyTabJson,
      onrestoretab: restoreIntoTab,
      onbook: (sops, title) => makeBook(sops.map((s) => ({ json: s.json, title: s.title })), title),
      onopencomment: (sopId, cid) => {
        libraryOpen = false;
        openComment(sopId, cid);
      }
    }}
  />{/if}
  {#if AiDialog}<AiDialog bind:open={aiOpen} docKey={tabs.active} onpaste={loadPasted} />{/if}
  {#if CurriculumDialog}<CurriculumDialog bind:open={curriculumOpen} onimport={useCatalog} cansave={!empty} />{/if}
  <FacultyConflict info={conflict} onchoice={chooseConflict} />
  <CloseConfirm info={closeAsk} onchoice={chooseClose} />
  <DocMetaDialog doc={app.doc} bind:open={metaOpen} onsave={saveMeta} />
  <Tour bind:open={tourOpen} steps={TOUR_STEPS} ondone={() => setPref('tourDone', '1')} />
  <ShortcutsDialog bind:open={shortcutsOpen} />

  {#if toast}
    {#key toast.n}
      <div class="toast" role="status" use:overTop>
        {toast.msg}
        {#if toast.action}<button class="toast-act" onclick={toastAct}>{toast.action.label}</button>{/if}
      </div>
    {/key}
  {/if}
  {#if dragging}<div class="dropzone">Lepaskan berkas .rps untuk membuka</div>{/if}
</div>

{#if !signedIn}
  <div class="signin-gate">
    <img src="./favicon.svg" alt="" width="56" height="56" />
    <strong>RPS Editor</strong>
    {#if faculty.status === 'out'}
      <p>Aplikasi ini hanya untuk akun yang sudah didaftarkan admin. Masuk dengan akun Google Anda.</p>
      <button class="btn primary" onclick={() => Faculty.signIn().catch((e) => ui.alert(e.message))}><Icon name="login" size={15} />Masuk dengan Google</button>
    {:else if faculty.status === 'domain' || faculty.status === 'notMember' || faculty.status === 'disabled'}
      <p>
        {#if faculty.status === 'disabled'}
          Akun <b>{faculty.user?.email}</b> dinonaktifkan admin. Hubungi admin untuk mengaktifkannya kembali.
        {:else}
          Akun <b>{faculty.user?.email}</b> belum terdaftar.
          {faculty.status === 'domain' ? 'Hanya akun @ub.ac.id atau @gmail.com yang bisa didaftarkan.' : 'Hubungi admin untuk didaftarkan.'}
        {/if}
      </p>
      <div class="gate-actions">
        <button class="btn primary" onclick={() => Faculty.signOut().then(() => Faculty.signIn()).catch((e) => ui.alert(e.message))}><Icon name="users" size={15} />Ganti akun</button>
        <button class="btn" onclick={() => Faculty.signOut()}><Icon name="logout" size={15} />Keluar</button>
      </div>
    {:else if faculty.status === 'error'}
      <p class="error">{faculty.error}</p>
      <div class="gate-actions">
        <button class="btn primary" onclick={() => (faculty.user ? Faculty.recheck() : Faculty.start())}><Icon name="refresh" size={15} />Coba lagi</button>
        {#if faculty.user}<button class="btn" onclick={() => Faculty.signOut()}><Icon name="logout" size={15} />Keluar</button>{/if}
      </div>
    {:else}
      <p>Memuat…</p>
    {/if}
    <small class="copyright">© 2026 Randy Cahya Wihandika. Hak cipta dilindungi.</small>
  </div>
{/if}

<AskDialog />

<!-- Ditampilkan (lewat CSS) menggantikan aplikasi di layar HP. -->
<div class="mobile-block">
  <img src="./favicon.svg" alt="" width="56" height="56" />
  <strong>RPS Editor hanya bisa dibuka di laptop/PC</strong>
  <p>Aplikasi ini dirancang untuk layar lebar dengan mouse dan keyboard. Silakan buka alamat ini dari laptop atau PC.</p>
</div>
