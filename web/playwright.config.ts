import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/smoke',
  webServer: { command: 'npm run dev -- --port 5199', port: 5199, reuseExistingServer: true },
  use: { baseURL: 'http://localhost:5199', viewport: { width: 1366, height: 768 } },
});
