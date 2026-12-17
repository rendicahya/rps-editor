import { test, expect, resetCloud, signIn } from './helpers.js';

// Dialog lokasi diganti berkas di OPFS (handle asli yang bisa disimpan di IndexedDB); __picks menghitung pemanggilannya.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.__picks = 0;
    window.showSaveFilePicker = async ({ suggestedName }) => {
      window.__picks++;
      return (await navigator.storage.getDirectory()).getFileHandle(suggestedName, { create: true });
    };
  });
});

const saveMenu = (page) => page.getByRole('button', { name: 'Simpan', exact: true }).first();
const fileItem = (page) => page.getByRole('menuitem', { name: /Sebagai berkas \.rps/ });

test('setelah muat ulang, Simpan sebagai berkas menimpa berkas yang sama tanpa memilih lokasi', async ({ page }) => {
  await resetCloud();
  await signIn(page);
  await page.getByRole('button', { name: 'Baru' }).first().click();

  await saveMenu(page).click();
  await expect(fileItem(page)).toContainText('Pilih lokasi');
  await fileItem(page).click();
  await expect.poll(() => page.evaluate(() => window.__picks)).toBe(1);
  await expect(page.locator('.brand small').first()).toHaveText(/\.rps$/);
  const name = (await page.locator('.brand small').first().textContent()).split(' · ').pop();

  await page.reload();
  await page.locator('.signin-gate').waitFor({ state: 'detached' });
  await saveMenu(page).click();
  await expect(fileItem(page)).toContainText(`Timpa ${name}`);
  const before = await page.evaluate(async (n) => (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).lastModified, name);
  await page.waitForTimeout(20);
  await fileItem(page).click();
  await expect
    .poll(() => page.evaluate(async (n) => (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).lastModified, name))
    .toBeGreaterThan(before);
  expect(await page.evaluate(() => window.__picks)).toBe(0);
});
