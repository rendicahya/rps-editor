<script>
  import Icon from './Icon.svelte';
  import TourButton from './TourButton.svelte';
  import { AI_TOUR } from './tourSteps.js';
  import { aiPrompt, aiImportPrompt, aiRevisePrompt, blankCourse, FAKULTAS_UB } from './aiPrompt.js';
  import * as ui from './ask.svelte.js';
  import { docTitle } from './model.js';
  import { app } from './store.svelte.js';
  import { dismiss } from './dismiss.js';
  import { DEFAULTS, hasDefaults } from './appDefaults.svelte.js';

  /** onpaste(text, revise) → true bila jawaban berhasil dibuka. */
  let { open = $bindable(false), docKey, onpaste } = $props();

  let dialog;
  // mode: 'new' = susun RPS baru dari deskripsi; 'import' = salin RPS lama yang dilampirkan di chat AI;
  // 'revise' = ubah dokumen yang sedang dibuka sesuai instruksi.
  // page: halaman formulir RPS baru (0 mata kuliah, 1 capaian, 2 materi & penilaian, 3 prompt & jawaban).
  const blank = () => ({ mode: 'new', page: 0, course: blankCourse(), note: '', instruction: '', keepKop: false, answer: '' });
  function newDraft() {
    const d = $state(blank());
    return d;
  }
  const PAGES = ['Mata kuliah', 'Capaian pembelajaran', 'Materi, referensi, penilaian', 'Prompt dan hasil'];
  const LAST = PAGES.length - 1;
  const onForm = $derived(draft.mode === 'new' && draft.page < LAST);
  // Isian wajib sebelum lanjut dari halaman pertama.
  const missing = $derived(
    !draft.course.nama.trim() ? 'Isi nama mata kuliah dulu.' : !draft.course.fakultas ? 'Pilih fakultas dulu.' : ''
  );
  const go = (p) => (draft.page = Math.max(0, Math.min(LAST, p)));
  // Tur: buka halaman formulir yang memuat sorotannya.
  const tourSteps = AI_TOUR.map((s) => {
    const p = /step1/.test(s.target ?? '') ? 0 : /step[234]|actions/.test(s.target ?? '') ? LAST : null;
    return p === null ? s : { ...s, before: () => draft.mode === 'new' && (draft.page = p) };
  });
  // Isian disimpan per dokumen: dokumen baru mulai kosong, kembali ke tab lama memulihkan drafnya.
  const drafts = new Map();
  const draft = $derived.by(() => {
    if (!drafts.has(docKey)) drafts.set(docKey, newDraft());
    return drafts.get(docKey);
  });
  let copied = $state(false);
  // Hanya dihitung saat dialog terbuka: prompt revisi memuat seluruh dokumen, dan tanggal di prompt
  // RPS baru harus tanggal saat dialog dibuka, bukan saat aplikasi dimuat.
  const prompt = $derived(
    !open
      ? ''
      : draft.mode === 'import'
        ? aiImportPrompt(draft.note, draft.keepKop, { ...DEFAULTS })
        : draft.mode === 'revise'
          ? aiRevisePrompt($state.snapshot(app.doc), draft.instruction)
          : aiPrompt($state.snapshot(draft.course), { ...DEFAULTS })
  );

  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  });

  async function copy() {
    try {
      await navigator.clipboard.writeText(prompt);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      ui.alert('Gagal menyalin otomatis. Buka "Lihat prompt" lalu salin secara manual.');
    }
  }

  async function pasteAnswer() {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      ui.alert('Browser tidak mengizinkan membaca clipboard. Klik kolom jawaban lalu tekan Ctrl+V.');
      return;
    }
    if (text.trim()) draft.answer = text;
    else ui.alert('Clipboard kosong. Salin dulu jawaban dari asisten AI.');
  }

  function load() {
    const d = draft; // onpaste bisa memindahkan dialog ke dokumen lain
    if (onpaste(d.answer, d.mode === 'revise')) {
      Object.assign(d, blank(), { mode: d.mode });
      open = false;
    }
  }
</script>

<dialog bind:this={dialog} class="dialog" data-help="ai" use:dismiss onclose={() => (open = false)}>
  <header>
    <h2>RPS dengan bantuan AI</h2>
    <span class="grow"></span>
    <TourButton steps={tourSteps} label="Tur singkat Asisten AI" />
    <button type="button" class="x" onclick={() => (open = false)} aria-label="Tutup"><Icon name="x" size={14} /></button>
  </header>
  <div class="seg" role="tablist" aria-label="Jenis">
    <button role="tab" aria-selected={draft.mode === 'new'} class:on={draft.mode === 'new'} onclick={() => (draft.mode = 'new')}><Icon name="filePlus" size={15} />Susun RPS baru</button>
    <button role="tab" aria-selected={draft.mode === 'import'} class:on={draft.mode === 'import'} onclick={() => (draft.mode = 'import')}><Icon name="upload" size={15} />Impor RPS lama</button>
    <button role="tab" aria-selected={draft.mode === 'revise'} class:on={draft.mode === 'revise'} onclick={() => (draft.mode = 'revise')}><Icon name="pencil" size={15} />Revisi RPS ini</button>
  </div>
  {#if draft.mode === 'new'}
    <p>Isi data mata kuliah, lalu minta asisten AI menyusun RPS-nya. Isian bertanda (opsional) boleh dikosongkan: AI akan mengusulkannya.</p>
    <ol class="steps" aria-label="Langkah">
      {#each PAGES as label, p}
        <li>
          <button type="button" class:on={draft.page === p} class:done={draft.page > p} aria-current={draft.page === p ? 'step' : undefined} disabled={p > 0 && !!missing} onclick={() => go(p)}>
            <span class="dot">{p + 1}</span><span class="lbl">{label}</span>
          </button>
        </li>
      {/each}
    </ol>
  {:else if draft.mode === 'revise'}
    <p>
      Minta asisten AI mengubah dokumen yang sedang dibuka{docTitle(app.doc) ? ` (${docTitle(app.doc)})` : ''}, misalnya
      menambah Lembar Kerja, merapikan indikator, atau menyesuaikan bobot. Hasilnya menggantikan dokumen ini dan bisa di-Undo.
    </p>
  {:else}
    <p>
      Ubah RPS lama (PDF, Word, atau foto/pindaian) menjadi dokumen yang bisa diedit di sini. Asisten AI membaca berkasnya,
      termasuk tabel dan matriksnya, lalu menyalin isinya ke format aplikasi ini.
    </p>
  {/if}

  {#if draft.mode === 'new' && onForm}
    {@const c = draft.course}
    <section data-help="step1" class="form">
      {#if draft.page === 0}
        <div class="grid">
          <label class="f wide"><span>Nama mata kuliah</span><input bind:value={c.nama} placeholder="mis. Basis Data" /></label>
          <label class="f"><span>Kode (opsional)</span><input bind:value={c.kode} placeholder="mis. COM60023" /></label>
          <label class="f">
            <span>Fakultas</span>
            <select bind:value={c.fakultas}>
              <option value="" disabled>— pilih fakultas —</option>
              {#each FAKULTAS_UB as f}<option value={f}>{f.replace(/^FAKULTAS /, 'Fakultas ').replace(/\B[A-Z]+/g, (w) => w.toLowerCase()).replace(/ Dan /g, ' dan ')}</option>{/each}
            </select>
          </label>
          <label class="f wide"><span>Program studi (opsional)</span><input bind:value={c.prodi} placeholder="mis. Teknik Informatika" /></label>
          <label class="f"><span>SKS teori</span><input type="number" min="0" max="12" bind:value={c.sksTeori} placeholder="mis. 2" /></label>
          <div class="f">
            <span>Praktikum</span>
            <div class="inline">
              <label class="check"><input type="checkbox" bind:checked={c.praktikum} /><span>Ada praktikum</span></label>
              {#if c.praktikum}
                <label class="sks"><input type="number" min="1" max="6" bind:value={c.sksPraktikum} aria-label="SKS praktikum" /> SKS</label>
              {/if}
            </div>
          </div>
          <div class="f" role="radiogroup" aria-label="Semester">
            <span>Semester (opsional)</span>
            <div class="inline">
              {#each ['GANJIL', 'GENAP'] as v}
                <label class="check"><input type="radio" name="ai-semester" value={v} bind:group={c.semester} /><span>{v === 'GANJIL' ? 'Ganjil' : 'Genap'}</span></label>
              {/each}
            </div>
          </div>
          <label class="f"><span>Tahun akademik (opsional)</span><input bind:value={c.tahunAkademik} placeholder="mis. 2026/2027" /></label>
          <div class="f" role="radiogroup" aria-label="Sifat">
            <span>Sifat (opsional)</span>
            <div class="inline">
              {#each ['WAJIB', 'PILIHAN'] as v}
                <label class="check"><input type="radio" name="ai-sifat" value={v} bind:group={c.sifat} /><span>{v === 'WAJIB' ? 'Wajib' : 'Pilihan'}</span></label>
              {/each}
            </div>
          </div>
          <label class="f full"><span>Deskripsi mata kuliah</span><textarea rows="4" bind:value={c.deskripsi} placeholder="Gambaran isi dan tujuan mata kuliah, satu paragraf atau lebih."></textarea></label>
        </div>
      {:else if draft.page === 1}
        <small class="hint">Tulis satu butir per baris, dengan kode bila ada (mis. "CPMK-061: Mampu merancang basis data relasional"). Kosongkan bila ingin diusulkan AI; kode dari kurikulum juga bisa dipasang nanti lewat tombol Kurikulum.</small>
        <label class="f"><span>CPL yang dibebankan (opsional)</span><textarea rows="3" bind:value={c.cpl} placeholder="CPL005: Lulusan mampu …"></textarea></label>
        <label class="f"><span>CPMK (opsional)</span><textarea rows="4" bind:value={c.cpmk} placeholder="CPMK-061: Mampu …"></textarea></label>
        <label class="f"><span>Sub-CPMK (opsional)</span><textarea rows="5" bind:value={c.subCpmk} placeholder="Sub-CPMK-06101: Mampu menjelaskan model relasional"></textarea></label>
      {:else}
        <small class="hint">Satu butir per baris. Kosongkan bila ingin diusulkan AI.</small>
        <label class="f"><span>Pokok bahasan (opsional)</span><textarea rows="3" bind:value={c.materi} placeholder="Model relasional&#10;SQL&#10;Normalisasi"></textarea></label>
        <label class="f"><span>Referensi (opsional)</span><textarea rows="3" bind:value={c.pustaka} placeholder="Elmasri & Navathe, Fundamentals of Database Systems, 7th ed., Pearson, 2016&#10;(tambahkan &quot;pendukung&quot; di akhir baris untuk pustaka pendukung)"></textarea></label>
        <label class="f"><span>Komponen penilaian (opsional)</span><textarea rows="3" bind:value={c.asesmen} placeholder="Tugas case based 1: 15%&#10;Kuis: 10%&#10;UTS: 30%&#10;UAS: 30%&#10;Praktikum: 15%"></textarea></label>
        <label class="f"><span>Dosen pengelola (opsional)</span><input bind:value={c.dosen} placeholder="Nama lengkap dengan gelar, pisahkan dengan koma" /></label>
        <label class="f"><span>Catatan lain (opsional)</span><textarea rows="2" bind:value={c.catatan} placeholder="mis. metode pembelajaran yang diutamakan, rumpun mata kuliah, prasyarat"></textarea></label>
      {/if}
    </section>
    <div class="nav">
      {#if draft.page > 0}<button type="button" class="btn" onclick={() => go(draft.page - 1)}>Kembali</button>{/if}
      <span class="grow"></span>
      {#if missing}<small class="hint">{missing}</small>{/if}
      <button type="button" class="btn primary" disabled={!!missing} onclick={() => go(draft.page + 1)}>{draft.page === LAST - 1 ? 'Lanjut ke prompt' : 'Lanjut'}</button>
    </div>
  {:else}
  {#if draft.mode !== 'new'}
  <section data-help="step1">
    <h3><span class="num">1</span><span>{#if draft.mode === 'import'}Lampirkan RPS lama ke AI{:else}Tulis instruksi revisi{/if}</span></h3>
    {#if draft.mode === 'revise'}
      <label class="field">
        <textarea class="big" rows="10" aria-label="Instruksi revisi" bind:value={draft.instruction} placeholder="Contoh: tambahkan Lembar Kerja untuk CB-2; tulis ulang indikator pertemuan agar terukur; sesuaikan bobot pertemuan agar total 100%."></textarea>
      </label>
    {:else}
      <p>Buka chat baru di asisten AI, lalu lampirkan berkas RPS lama (unggah PDF/DOCX atau foto setiap halaman).</p>
      {#if hasDefaults()}
        <label class="check">
          <input type="checkbox" bind:checked={draft.keepKop} />
          <span>Salin nama universitas dan fakultas dari dokumen (bila tidak, diisi {[DEFAULTS.universitas, DEFAULTS.fakultas].filter(Boolean).join(', ')})</span>
        </label>
      {/if}
      <label class="field">
        <textarea rows="4" aria-label="Catatan untuk AI (opsional)" bind:value={draft.note} placeholder="Catatan untuk AI (opsional). Contoh: tahun akademik diganti 2026/2027; tanggal penyusunan diganti hari ini."></textarea>
      </label>
    {/if}
  </section>
  {:else}
  <section data-help="step1" class="row mid">
    <h3><span class="num">1</span><span>Data mata kuliah: {draft.course.nama.trim()}</span></h3>
    <button type="button" class="btn" onclick={() => go(0)}>Ubah</button>
  </section>
  {/if}

  <section data-help="step2">
    <h3><span class="num">2</span><span>Salin prompt</span></h3>
    <div class="row">
      <button type="button" class="btn primary" onclick={copy}>{copied ? 'Berhasil disalin ✓' : 'Salin'}</button>
      <details>
        <summary>Lihat prompt</summary>
        <textarea class="prompt" readonly rows="10" value={prompt} onfocus={(e) => e.currentTarget.select()}></textarea>
      </details>
    </div>
  </section>

  <section data-help="step3">
    <h3><span class="num">3</span><span>Masukkan prompt yang sudah disalin ke AI</span></h3>
    {#if draft.mode === 'import'}
      <small class="hint">Kirim di chat yang sama dengan lampiran RPS lama.</small>
    {/if}
  </section>

  <section data-help="step4">
    <h3><span class="num">4</span><span>Tempel jawaban dari AI</span></h3>
    <label class="field">
      <textarea rows="5" class="mono" aria-label="Jawaban AI" bind:value={draft.answer} placeholder={'{ "format": "rps-editor", … }'}></textarea>
    </label>
    {#if navigator.clipboard?.readText}
      <button type="button" class="btn paste" onclick={pasteAnswer}><Icon name="paste" size={15} />Tempel</button>
    {/if}
    {#if draft.mode === 'revise'}
      <small class="hint">
        Bila AI memberikan berkas .json, buka berkasnya di editor teks lalu tempel isinya di sini.
      </small>
    {:else if draft.mode === 'import'}
      <small class="hint">Bandingkan hasilnya dengan dokumen asli, terutama relasi CPMK/Sub-CPMK dan bobot penilaian. Tombol Periksa membantu menemukan yang janggal.</small>
    {:else}
      <small class="hint">Bila AI memberikan berkas .json, buka berkasnya di editor teks lalu tempel isinya di sini. Jawaban yang panjang kadang terpotong: minta AI melanjutkan sampai JSON lengkap.</small>
    {/if}
  </section>

  <div class="actions">
    <h3><span class="num">5</span><span>{draft.mode === 'revise' ? 'Terapkan revisi' : 'Buka di editor'}</span></h3>
    <button type="button" class="btn primary" disabled={!draft.answer.trim()} onclick={load}>{draft.mode === 'revise' ? 'Terapkan revisi' : 'Buka di editor'}</button>
  </div>
  {/if}
</dialog>

<style>
  .dialog {
    width: min(820px, calc(100vw - 2rem));
    border: 0;
    border-radius: 14px;
    padding: 1.1rem 1.2rem;
    box-shadow: 0 20px 50px rgb(0 0 0 / 0.25);
    background: var(--surface);
    color: var(--text);
  }
  .dialog::backdrop {
    background: rgb(15 23 42 / 0.45);
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.6rem;
  }
  .grow {
    flex: 1;
  }
  h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .x {
    border: 0;
    background: none;
    font-size: 1.4rem;
    line-height: 1;
    color: var(--muted);
    cursor: pointer;
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0 0 0.5rem;
    font-size: 0.95rem;
  }
  .num {
    display: inline-grid;
    place-items: center;
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    font-size: 0.8rem;
  }
  p {
    margin: 0 0 0.9rem;
    line-height: 1.45;
    font-size: 0.9rem;
  }
  section {
    margin-bottom: 1rem;
  }
  .seg {
    display: flex;
    margin-bottom: 0.8rem;
    border: 1px solid var(--line);
    border-radius: 8px;
    overflow: hidden;
  }
  .seg button {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    padding: 0.45rem 0.6rem;
    border: 0;
    background: var(--surface);
    color: var(--text);
    font: 600 0.85rem var(--ui-font);
    cursor: pointer;
  }
  .seg button + button {
    border-left: 1px solid var(--line);
  }
  .seg button.on {
    background: var(--accent);
    color: #fff;
  }
  .check {
    display: flex;
    gap: 0.45rem;
    align-items: flex-start;
    margin-bottom: 0.6rem;
    font-size: 0.85rem;
  }
  .check input {
    margin-top: 0.15rem;
  }
  .row {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  details {
    flex: 1;
    min-width: 12rem;
    font-size: 0.85rem;
  }
  summary {
    cursor: pointer;
    padding: 0.4rem 0;
    color: var(--muted);
  }
  .prompt,
  .mono {
    width: 100%;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 0.78rem;
  }
  .big {
    width: 100%;
    min-height: min(14rem, 35dvh);
    resize: vertical;
    line-height: 1.5;
  }
  .paste {
    display: flex;
    width: fit-content;
    margin-bottom: 0.5rem;
  }
  .actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .actions h3 {
    margin: 0;
  }
  .steps {
    display: flex;
    gap: 0.3rem;
    margin: 0 0 0.9rem;
    padding: 0;
    list-style: none;
  }
  .steps li {
    flex: 1;
    min-width: 0;
  }
  .steps button {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    width: 100%;
    padding: 0.35rem 0.2rem;
    border: 0;
    border-bottom: 3px solid var(--line);
    background: none;
    color: var(--muted);
    font: 600 0.8rem var(--ui-font);
    text-align: left;
    cursor: pointer;
  }
  .steps button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  .steps button.on {
    border-color: var(--accent);
    color: var(--text);
  }
  .steps button.done {
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .steps .dot {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 50%;
    background: var(--line);
    color: var(--text);
    font-size: 0.75rem;
  }
  .steps .on .dot,
  .steps .done .dot {
    background: var(--accent);
    color: #fff;
  }
  .steps .lbl {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.6rem 0.75rem;
  }
  .grid .wide {
    grid-column: span 2;
  }
  .grid .full {
    grid-column: 1 / -1;
  }
  .f {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
    font-size: 0.82rem;
  }
  .f > span {
    font-weight: 600;
  }
  .f input:not([type='checkbox'], [type='radio']),
  .f select,
  .f textarea {
    width: 100%;
    box-sizing: border-box;
  }
  .f textarea {
    resize: vertical;
    line-height: 1.45;
  }
  .inline {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 2rem;
  }
  .inline .check {
    margin: 0;
  }
  .sks {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .sks input {
    width: 3.5rem;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    margin-top: 0.4rem;
  }
  .mid {
    align-items: center;
    justify-content: space-between;
  }
  .mid h3 {
    margin: 0;
  }
  @media (max-width: 600px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
    .grid .wide {
      grid-column: auto;
    }
    .steps .lbl {
      display: none;
    }
  }
</style>
