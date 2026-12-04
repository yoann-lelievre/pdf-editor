import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

// Use the system Chromium when present (CI container); otherwise Playwright's own download.
const executablePath = process.env.CHROMIUM_PATH
  || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const launchOptions = executablePath ? { executablePath } : {};

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.mjs',
  globalSetup: './tests/e2e/global-setup.mjs',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'only-on-failure', locale: 'en-US' },
  projects: [
    // Emulated with Chromium (viewport, UA, touch). Real WebKit/Safari must be checked by hand.
    { name: 'iphone', testIgnore: /desktop\.spec/, use: { ...devices['iPhone 14'], browserName: 'chromium', launchOptions } },
    { name: 'android', testIgnore: /desktop\.spec/, use: { ...devices['Pixel 7'], browserName: 'chromium', launchOptions } },
    { name: 'ipad', testIgnore: /desktop\.spec/, use: { ...devices['iPad (gen 7)'], browserName: 'chromium', launchOptions } },
    // Mouse and trackpad only (the document scrollbar); everything else is covered by the touch projects.
    { name: 'desktop', testMatch: /desktop\.spec\.mjs/, use: { ...devices['Desktop Chrome'], browserName: 'chromium', launchOptions } },
  ],
});
