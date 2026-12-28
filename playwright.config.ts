import { defineConfig, devices } from '@playwright/test';

const PORT = 5393;
const BUILT_PORT = 5394;
/** For an installed browser instead of Playwright's own. */
const executablePath = process.env.CHROMIUM || undefined;
/** A test for a mouse and a touchscreen together, which Playwright can't emulate by itself. */
const LAPTOP = 'touchscreen-laptop.pw.ts';
/** Tests of what the development server doesn't have: the bundled files and the service worker. */
const BUILT = 'built-site.pw.ts';

export default defineConfig({
  testDir: 'tests/browser',
  // Vitest would run them too if they were called .test.ts or .spec.ts.
  testMatch: '*.pw.ts',
  // One browser at a time, as videos take a lot of memory.
  workers: 1,
  forbidOnly: !!process.env.CI,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1280, height: 900 },
    actionTimeout: 6000,
    // CI uploads the traces of failed tests.
    trace: process.env.CI ? 'retain-on-failure' : 'off',
    launchOptions: { executablePath },
  },
  projects: [
    { name: 'chromium', testIgnore: [LAPTOP, BUILT] },
    {
      name: 'touchscreen laptop',
      testMatch: LAPTOP,
      // Blink's own numbers: 4 is fine, and 6 is both coarse and fine.
      use: { launchOptions: { executablePath, args: ['--blink-settings=primaryPointerType=4,availablePointerTypes=6'] } },
    },
    { name: 'built site', testMatch: BUILT, use: { baseURL: `http://localhost:${BUILT_PORT}` } },
  ],
  webServer: [
    { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}` },
    // Builds first, so that the tests never get an old build.
    {
      command: `npx vite build && npx vite preview --port ${BUILT_PORT} --strictPort`,
      url: `http://localhost:${BUILT_PORT}`,
    },
  ],
});
