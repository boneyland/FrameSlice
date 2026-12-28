import { defineConfig, devices } from '@playwright/test';

const PORT = 5393;
/** For an installed browser instead of Playwright's own. */
const executablePath = process.env.CHROMIUM || undefined;
/** A test for a mouse and a touchscreen together, which Playwright can't emulate by itself. */
const LAPTOP = 'touchscreen-laptop.pw.ts';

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
    { name: 'chromium', testIgnore: LAPTOP },
    {
      name: 'touchscreen laptop',
      testMatch: LAPTOP,
      // Blink's own numbers: 4 is fine, and 6 is both coarse and fine.
      use: { launchOptions: { executablePath, args: ['--blink-settings=primaryPointerType=4,availablePointerTypes=6'] } },
    },
  ],
  webServer: { command: `npx vite --port ${PORT} --strictPort`, url: `http://localhost:${PORT}` },
});
