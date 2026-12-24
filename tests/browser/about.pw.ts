import { expect, test } from '@playwright/test';
import { openApp } from './app';

for (const [screen, clip, width, height] of [
  ['start', null, 1280, 900],
  ['start', null, 360, 640],
  ['editor', 'a', 1280, 900],
  ['editor', 'a', 360, 640],
  ['editor', 'a', 320, 568],
  ['editor', 'a', 863, 360],
] as const) {
  test(`the menu on the ${screen} screen opens About at ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page, clip);
    const more = page.getByRole('button', { name: 'More', exact: true });
    const about = page.getByRole('button', { name: 'About' });
    const dialog = page.getByRole('dialog', { name: 'FrameSlice' });

    await expect(more).toBeInViewport({ ratio: 1 });
    await expect(about).toBeHidden();
    await more.click();
    await expect(about).toBeInViewport({ ratio: 1 });
    await about.click();
    await expect(about).toBeHidden();
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('link', { name: 'boneyland/frameslice' })).toHaveAttribute('href', 'https://github.com/boneyland/frameslice');
    await expect(page.locator('#commit')).toHaveText(/^[0-9a-f]{7}$/);
    await expect(page.locator('#commit-date')).toHaveText(/^\d{4}-\d{2}-\d{2}$/);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(more).toBeFocused();
  });
}
