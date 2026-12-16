// Uji ujung-ke-ujung: browser sungguhan terhadap server Vite dengan emulator Auth dan Firestore.
// Jalankan lewat `npm run test:e2e`: emulator dan aturan Firestore diambil dari repositori SOP Editor
// (../sop-editor/firebase), karena kedua aplikasi memakai proyek Firebase yang sama.
import { defineConfig } from '@playwright/test';
import path from 'node:path';

const PORT = 4192;

export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 8_000 },
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}/rps-editor/`,
    viewport: { width: 1500, height: 1000 },
    locale: 'id-ID',
    timezoneId: 'Asia/Jakarta',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    cwd: path.resolve(import.meta.dirname, '..'),
    url: `http://localhost:${PORT}/rps-editor/`,
    env: { VITE_FIREBASE_EMULATOR: '1' },
    reuseExistingServer: false, // server lain di port ini mungkin tanpa mode emulator
    timeout: 60_000
  }
});
