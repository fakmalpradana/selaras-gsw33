import { defineConfig } from '@playwright/test';
// PW_CHANNEL=chrome uses the installed Google Chrome when Playwright browsers are not downloaded.
export default defineConfig({
  testDir: 'tests/smoke',
  timeout: 240_000,
  workers: 1,
  webServer: { command: 'npm run dev -- --port 5199', port: 5199, reuseExistingServer: true },
  use: {
    baseURL: 'http://localhost:5199',
    viewport: { width: 1366, height: 768 },
    channel: process.env.PW_CHANNEL || undefined,
    launchOptions: { args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
});
