import { test, expect, type Page } from '@playwright/test';
import { noSidewaysScroll } from './kit';

const flatpakref = 'https://terminalis.github.io/packages/flatpak/wenpad.flatpakref';
const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const windowsChrome = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`;
const linuxFirefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0';
const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) '
  + 'Version/18.6 Safari/605.1.15';

const order = (page: Page) => page.locator('.install-card').evaluateAll(cards => cards.map(card => (card as HTMLElement).dataset.card));
const primary = (page: Page) => page.locator('.install-cards .primary');

/** Opens the install page as another browser would: its user agent and Chromium's platform hint. */
async function visitAs(page: Page, userAgent: string, platform?: string) {
  await page.addInitScript(({ userAgent, platform }) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => userAgent });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => (platform ? { platform } : undefined) });
  }, { userAgent, platform: platform ?? '' });
  await page.goto('/install/');
}

for (const [name, userAgent, platform, cards, main] of [
  ['Windows', windowsChrome, 'Windows', ['windows', 'linux'], 'Get it from Microsoft Store'],
  ['Linux', linuxFirefox, undefined, ['linux', 'windows'], 'Download Flatpak'],
  ['a Mac', macSafari, undefined, ['windows', 'linux'], 'Get it from Microsoft Store'],
] as const)
  test(`on ${name} the ${cards[0]} card leads, holding the page's one primary button`, async ({ page }) => {
    await visitAs(page, userAgent, platform);
    await expect.poll(() => order(page)).toEqual([...cards]);
    await expect(primary(page)).toHaveCount(1);
    await expect(primary(page)).toHaveText(main);
  });

test.describe('with scripts off', () => {
  test.use({ javaScriptEnabled: false });
  test('the page keeps Windows, then Linux, with the Store as its primary button', async ({ page }) => {
    await page.goto('/install/');
    expect(await order(page)).toEqual(['windows', 'linux']);
    await expect(primary(page)).toHaveText('Get it from Microsoft Store');
  });
});

test('the cards link to the Store and the Flatpak', async ({ page }) => {
  await visitAs(page, windowsChrome, 'Windows');
  await expect(page).toHaveTitle('Install WenPad');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Install WenPad');
  await expect(page.locator('.install-card h2')).toHaveText(['Windows', 'Linux']);
  const store = page.getByRole('link', { name: 'Get it from Microsoft Store', exact: true });
  const flatpak = page.getByRole('link', { name: 'Download Flatpak', exact: true });
  await expect(store).toHaveAttribute('href', 'https://apps.microsoft.com/detail/9N5TJDKJHTXD');
  await expect(flatpak).toHaveAttribute('href', flatpakref);
  for (const link of [store, flatpak]) {
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await expect(page.locator('.install-command code')).toHaveText(`flatpak install --user ${flatpakref}`);
});

test('the command stays on one line, scrolling inside its box, with Copy beside it, at every width', async ({ page }) => {
  await page.goto('/install/');
  for (const width of [1280, 760, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const code = page.locator('.install-command code');
    expect(await code.evaluate(code => {
      const range = document.createRange();
      range.selectNodeContents(code);
      return range.getClientRects().length;
    }), `${width}px`).toBe(1);
    const box = (await page.locator('.install-command').boundingBox())!;
    const copy = (await page.getByRole('button', { name: 'Copy command', exact: true }).boundingBox())!;
    expect(box.x + box.width - (copy.x + copy.width)).toBeLessThan(8);
    expect(await noSidewaysScroll(page), `${width}px`).toBe(true);
  }
});

test("the cards' buttons sit level side by side, and at each card's foot when stacked", async ({ page }) => {
  await page.goto('/install/');
  const places = () => page.locator('.install-card').evaluateAll(cards => cards.map(card => {
    const box = card.getBoundingClientRect(), button = card.querySelector('.install-actions > :not([hidden])')!;
    const place = button.getBoundingClientRect();
    return { top: Math.round(place.top), gap: Math.round(box.bottom - place.bottom) };
  }));
  for (const width of [1280, 1000, 900, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const found = await places();
    expect(new Set(found.map(place => place.gap)).size, `${width}px`).toBe(1);
    if (width > 960) expect(new Set(found.map(place => place.top)).size, `${width}px`).toBe(1);
  }
});

test('Copy command copies the Flatpak command and says so', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => { (window as any).copied = text; } },
    });
  });
  await page.goto('/install/');
  await page.getByRole('button', { name: 'Copy command', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).copied)).toBe(`flatpak install --user ${flatpakref}`);
  await expect(page.locator('.install-status')).toHaveText('Command copied.');
});

test('the bar and footer: home and the legal pages, with no sideways scroll', async ({ page }) => {
  await page.goto('/install/');
  const bar = page.locator('.site-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('link', { name: 'WenPad home', exact: true })).toHaveAttribute('href', '/');
  await expect(page.getByRole('navigation', { name: 'Legal', exact: true }).getByRole('link'))
    .toHaveText(['Privacy Policy', 'Terms of Service', 'Third-party notices']);
  expect(await page.locator('meta[property="og:title"]').getAttribute('content')).toBe('Install WenPad');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await noSidewaysScroll(page), `${width}px`).toBe(true);
  }
});
