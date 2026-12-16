// Alat bantu bersama untuk uji ujung-ke-ujung.
import { test as base, expect } from '@playwright/test';

export { expect };
export const PROJECT = 'demo-sop-editor';
const FIRESTORE = `http://127.0.0.1:8181`;
const AUTH = `http://127.0.0.1:9199`;
const DOCS = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/`;

/** `page` yang gagal bila ada galat JavaScript di halaman. Tur pengenalan otomatis dimatikan. */
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => localStorage.setItem('rps-editor:tourDone', '1'));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(page);
    expect(errors, 'galat di halaman').toEqual([]);
  }
});

/** Menulis dokumen Firestore dengan hak penuh (melewati aturan). `fields` memakai format REST. */
export async function seed(path, fields) {
  const r = await fetch(DOCS + path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields })
  });
  if (!r.ok) throw new Error(`seed ${path}: ${await r.text()}`);
}

/** Membaca dokumen Firestore dengan hak penuh; hasilnya `fields` format REST, atau null bila tidak ada. */
export async function readDoc(path) {
  const r = await fetch(DOCS + path, { headers: { Authorization: 'Bearer owner' } });
  return r.ok ? (await r.json()).fields : null;
}

/** Emulator dikosongkan, lalu diisi admin adm@ub.ac.id dan penghitung penyimpanan. */
export async function resetCloud(members = { 'adm@ub.ac.id': 'admin' }) {
  await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
  for (const [email, role] of Object.entries(members)) await seed(`members/${email}`, { role: { stringValue: role } });
  const usage = { bytes: { integerValue: 0 }, limit: { integerValue: 100000000 }, lastSop: { stringValue: '' } };
  await seed('stats/usage', usage);
  await seed('stats/rpsUsage', usage);
}

/** Membuka aplikasi lalu masuk lewat emulator Auth. */
export async function signIn(page, email = 'adm@ub.ac.id', name = 'Admin Fakultas') {
  await page.goto('');
  await page.waitForFunction(() => window.__facultyLogin);
  await page.getByRole('button', { name: 'Masuk dengan Google' }).first().waitFor();
  await page.evaluate(([e, n]) => window.__facultyLogin(e, n), [email, name]);
  await page.locator('.signin-gate').waitFor({ state: 'detached' });
}

/** Menjawab dialog ui.prompt/confirm yang sedang tampil. */
export async function answer(page, ok, value) {
  const d = page.locator('dialog.ask[open]');
  await d.waitFor();
  if (value != null) await d.locator('input').fill(value);
  await d.getByRole('button', { name: ok, exact: true }).click();
  await d.waitFor({ state: 'hidden' });
}
