import { expect, test } from '@playwright/test';
import { addVideos, choose, expectVideos, hold, openAnother, openApp, release, waitUntilHeld } from './app';

test('an error stays when an earlier add ends after it', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await addVideos(page, 'broken');
  // Time for it to fail, if it didn't wait its turn.
  await page.waitForTimeout(300);
  await release(page, 'b.webm');
  await expectVideos(page, 2);
  await expect(page.locator('#add-status')).toContainText('broken.webm');
  await page.waitForTimeout(300);
  await expect(page.locator('#add-status')).toContainText('broken.webm');
  await expect(page.locator('#dismiss-notice')).toBeVisible();
});

test('an error stays when a later add works, until the next add', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await addVideos(page, 'broken', 'b');
  await waitUntilHeld(page, 'b.webm');
  await addVideos(page, 'a');
  await release(page, 'b.webm');
  await expectVideos(page, 3);
  await expect(page.locator('#add-status')).toContainText('broken.webm');
  await addVideos(page, 'a');
  await expectVideos(page, 4);
  await expect(page.locator('#add-status')).toBeEmpty();
});

test('cancelling an opening leaves the message about an add', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await hold(page, 'a.webm');
  await openAnother(page, 'a');
  await waitUntilHeld(page, 'a.webm');
  await page.click('#cancel-open');
  await expect(page.locator('#add-status')).toHaveText('Adding b.webm…');
  await release(page, 'b.webm');
  await expectVideos(page, 2);
  await expect(page.locator('#add-status')).toBeEmpty();
});

test('an error goes only once another video has opened', async ({ page }) => {
  await openApp(page);
  await addVideos(page, 'broken');
  await expect(page.locator('#dismiss-notice')).toBeVisible();
  await hold(page, 'b.webm');
  await openAnother(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await expect(page.locator('#add-status')).toContainText('broken.webm');
  await release(page, 'b.webm');
  await expect(page.locator('#file-name')).toHaveText('b.webm');
  await expect(page.locator('#add-status')).toBeEmpty();
});

test('a video that never finishes loading can be cancelled, and the next still joins', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#cancel-add')).toBeHidden();
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await addVideos(page, 'a');
  await page.focus('#cancel-add');
  await page.keyboard.press('Enter');
  await expectVideos(page, 2);
  await expect(page.locator('#add-status')).toBeEmpty();
  await expect(page.locator('#cancel-add')).toBeHidden();
  await expect(page.locator('#add-videos')).toBeFocused();
  await expect(page.locator('#videos video')).toHaveCount(2);
});

test('a file that can’t be read to its end can be cancelled', async ({ page }) => {
  await openApp(page);
  await page.click('#add-videos');
  await page.evaluate(() => {
    const { slice } = Blob.prototype;
    Blob.prototype.slice = function (...args) {
      const part = slice.apply(this, args);
      if (this instanceof File && this.name === 'b.webm') {
        part.arrayBuffer = () => new Promise(() => {});
        part.stream = () => new ReadableStream();
      }
      return part;
    };
  });
  await choose(page, 'b');
  await page.waitForTimeout(300);
  await expect(page.locator('#add-status')).toHaveText('Adding b.webm…');
  await page.click('#cancel-add');
  await expect(page.locator('#add-status')).toBeEmpty();
  await addVideos(page, 'a');
  await expectVideos(page, 2);
});

test('a video that breaks during an add is still reported after it', async ({ page }) => {
  await openApp(page);
  const status = page.locator('#add-status');
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  const fail = () => page.evaluate(() => void document.querySelector('#videos video')!.dispatchEvent(new Event('error')));
  await fail();
  await release(page, 'b.webm');
  await expectVideos(page, 2);
  await expect(status).toContainText('couldn’t play the rest of a.webm');
  await page.click('#dismiss-notice');
  await expect(status).toBeEmpty();
  // By itself, it shows at once.
  await fail();
  await expect(status).toContainText('couldn’t play the rest of a.webm');
});

test('each message has its own button beside it when an opening fails during an add', async ({ page }) => {
  await openApp(page);
  await hold(page, 'b.webm');
  await addVideos(page, 'b');
  await waitUntilHeld(page, 'b.webm');
  await openAnother(page, 'broken');
  await expect(page.locator('#open-status')).toContainText('isn’t a video format');
  const top = async (id: string) => (await page.locator(id).boundingBox())!.y;
  const [dismiss, cancel, adding] = [await top('#dismiss-notice'), await top('#cancel-add'), await top('#add-status')];
  expect(dismiss).toBeLessThan(cancel);
  expect(dismiss).toBeLessThan(adding);
});
