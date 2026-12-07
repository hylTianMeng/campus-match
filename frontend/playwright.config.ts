import { defineConfig } from '@playwright/test';

const python = process.env.E2E_PYTHON ?? (
  process.platform === 'win32'
    ? '..\\backend\\.venv\\Scripts\\python.exe'
    : '../backend/.venv/bin/python');
const e2eServer =
  process.platform === 'win32' ? '..\\scripts\\e2e_server.py' : '../scripts/e2e_server.py';
const frontendCommand =
  process.platform === 'win32'
    ? 'set API_PROXY_TARGET=http://127.0.0.1:8001&& npm.cmd run dev -- --port 5174'
    : 'API_PROXY_TARGET=http://127.0.0.1:8001 npm run dev -- --port 5174';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  use: { channel: process.env.E2E_BROWSER_CHANNEL, baseURL: 'http://127.0.0.1:5174', trace: 'retain-on-failure' },
  webServer: [
    {
      command: `${python} ${e2eServer}`,
      url: 'http://127.0.0.1:8001/api/health',
      reuseExistingServer: false,
      timeout: 60000,
    },
    {
      command: frontendCommand,
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
      timeout: 60000,
    },
  ],
});
