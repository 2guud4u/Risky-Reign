import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  workers: 1,
  retries: 0,
  forbidOnly: true,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reducedMotion: 'reduce',
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:39001/',
    viewport: { width: 1280, height: 900 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node backend/dist/index.js',
    url: 'http://127.0.0.1:39001/',
    reuseExistingServer: false,
    timeout: 20_000,
    env: {
      NODE_ENV: 'production',
      PORT: '39001',
      DEV_PRESET: '0',
      STARTING_RESOURCES: '0',
    },
  },
});
