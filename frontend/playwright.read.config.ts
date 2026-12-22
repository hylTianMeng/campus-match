import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', testMatch: ['admin-read.spec.ts', 'admin-followup.spec.ts', 'admin-notifications.spec.ts'], workers: 1,
  use: { channel: 'chrome', baseURL: 'http://127.0.0.1:5182' },
  webServer: { command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5182', url: 'http://127.0.0.1:5182', reuseExistingServer: false },
});
