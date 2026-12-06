const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { defineConfig, devices } = require('@playwright/test');

const appUrl = pathToFileURL(path.resolve(__dirname, 'dist', 'MICA.html')).href;
const chromiumPath = process.env.PLAYWRIGHT_CHROMIUM_PATH || [
  '/usr/sbin/chromium',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
].find(candidate => fs.existsSync(candidate));

module.exports = defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: appUrl,
    launchOptions: {
      ...(chromiumPath ? { executablePath: chromiumPath } : {}),
      ...(process.platform === 'linux' ? { args: ['--no-sandbox'] } : {}),
    },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium-desktop',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'chromium-mobile',
      use: { ...devices['Pixel 5'] },
    },
  ],
});
