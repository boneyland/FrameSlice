import { expect, test } from '@playwright/test';
import { openApp } from './app';

for (const works of [true, false]) {
  test(`without the clipboard API, Copy ${works ? 'leaves the command folded' : 'shows the command when it fails'}`, async ({ page }) => {
    await openApp(page);
    await page.evaluate((works) => {
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
      document.execCommand = () => works;
    }, works);
    await page.click('#copy-command');
    await expect(page.locator('#copy-command')).toHaveText(works ? 'Copied' : 'Press Ctrl+C');
    await expect(page.locator('#command')).toBeVisible({ visible: !works });
    await expect(page.locator(works ? '#copy-command' : '#command')).toBeFocused();
  });
}
