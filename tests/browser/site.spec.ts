import { test, expect, type Page } from '@playwright/test';
import { noSidewaysScroll } from './kit';

const ring = (page: Page) => page.locator('.farewell .ring');
const install = (page: Page) => page.locator('.doorway-install');
const bar = (page: Page) => page.locator('.site-bar');
const pastDoorway = (page: Page) => page.evaluate(() =>
  window.scrollTo(0, document.querySelector('.doorway')!.getBoundingClientRect().height + 200));
const description = "An IDE? A word processor? It's just plain text. Edit Markdown, notes, code and config files and "
  + 'save straight back, with git built in. No account needed.';

test('the doorway has no header and says what WenPad is', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'WenPad', exact: true })).toBeVisible();
  await expect(page.locator('.doorway .tagline')).toHaveText("An IDE? A word processor? It's just plain text.");
  await expect(page.locator('.doorway header')).toHaveCount(0);
  await expect(install(page)).toHaveText('Install WenPad');
  await expect(install(page)).toHaveAttribute('href', '/install/');
  await expect(page.locator('.doorway-snippet')).toHaveAttribute('aria-hidden', 'true');
});

const sizes = [
  [1280, 800], [1280, 600], [1920, 1080], [900, 800], [899, 800], [1000, 1000], [1024, 1366], [820, 1180],
  [800, 1280], [768, 1024], [600, 960], [390, 844], [375, 667], [844, 390], [667, 375],
];

test('Install WenPad is on screen, above the faded file, at every size', async ({ page }) => {
  await page.goto('/');
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await expect(install(page)).toBeInViewport({ ratio: 1 });
    const [copy, file] = await page.evaluate(() =>
      ['.doorway-copy', '.doorway-snippet'].map(selector => getComputedStyle(document.querySelector(selector)!).zIndex));
    expect(Number(copy), `${width}×${height}`).toBeGreaterThan(Number(file === 'auto' ? 0 : file));
    expect(await noSidewaysScroll(page), `${width}×${height}`).toBe(true);
  }
});

test('the opening offers Learn more on landscape screens', async ({ page }) => {
  for (const [width, height, landscape] of [[1280, 800, true], [844, 390, true], [768, 1024, false], [390, 844, false]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.doorway').getByRole('link', { name: 'Learn more', exact: true }))
      .toBeVisible({ visible: landscape });
  }
  await expect(page.locator('.doorway .explore')).toHaveAttribute('href', '#story');
});

test('the closing logo is clear of its words at every width', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.farewell h2')).toBeAttached();
  for (const width of [1280, 1000, 900, 800, 761, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const overlap = await page.evaluate(() => {
      const d = document.querySelector('.farewell .door')!.getBoundingClientRect();
      return [...document.querySelectorAll('.farewell-text > *')].some(el => {
        const c = el.getBoundingClientRect();
        return c.right > d.left && c.left < d.right && c.bottom > d.top && c.top < d.bottom;
      });
    });
    expect(overlap, `${width}px`).toBe(false);
  }
});

test('the bar slides in once the doorway has gone, with Install', async ({ page }) => {
  await page.goto('/');
  await expect(ring(page)).toBeVisible();
  for (const width of [1280, 390, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(bar(page)).toBeHidden();
    await pastDoorway(page);
    await expect(bar(page)).toBeVisible();
    await expect.poll(async () => Math.round((await bar(page).boundingBox())!.y)).toBe(0);
    const install = bar(page).getByRole('link', { name: 'Install', exact: true });
    await expect(install).toHaveAttribute('href', '/install/');
    await expect(install).toHaveClass(/\bprimary\b/);
    expect(await install.evaluate(a => a.getBoundingClientRect().right), `${width}px`).toBeLessThanOrEqual(width);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(bar(page)).toBeHidden();
  }
});

test('the ring zooms out, then opens the install page', async ({ page }) => {
  await page.goto('/');
  await ring(page).click();
  await expect(page.locator('.landing-portal')).toBeAttached();
  await expect(page).toHaveURL(/\/install\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Install WenPad', exact: true })).toBeVisible();
});

test('Enter on the focused ring zooms too', async ({ page }) => {
  await page.goto('/');
  await ring(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.landing-portal')).toBeAttached();
  await expect(page).toHaveURL(/\/install\/$/);
});

test('the closing ring installs WenPad too', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.farewell .ring')).toHaveAccessibleName('Install WenPad');
  await page.locator('.farewell .ring').click();
  await expect(page.locator('.landing-portal')).toBeAttached();
  await expect(page).toHaveURL(/\/install\/$/);
});

/** The document listener runs after the ring's own handler; it records whether the ring cancelled the click, then
 * cancels the navigation itself. */
const recordRingClick = (page: Page) => page.evaluate(() => document.addEventListener('click', e => {
  (window as any).ringPrevented = e.defaultPrevented;
  e.preventDefault();
}, { once: true }));

test('with reduced motion the ring is a plain link', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await recordRingClick(page);
  await ring(page).click();
  expect(await page.evaluate(() => (window as any).ringPrevented)).toBe(false);
  await expect(page.locator('.landing-portal')).toHaveCount(0);
});

test('a modified click on the ring keeps the browser default', async ({ page }) => {
  await page.goto('/');
  await recordRingClick(page);
  await ring(page).click({ modifiers: ['ControlOrMeta'] });
  expect(await page.evaluate(() => (window as any).ringPrevented)).toBe(false);
  await expect(page.locator('.landing-portal')).toHaveCount(0);
});

test('coming back from the install page shows the landing, not the zoom', async ({ page }) => {
  await page.goto('/');
  await ring(page).click();
  await expect(page).toHaveURL(/\/install\/$/);
  await page.goBack();
  await expect(ring(page)).toBeVisible();
  await expect(page.locator('.landing-portal')).toHaveCount(0);
});

test('a Light or Dark choice made in the app applies on the site', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/tests/browser/app/#/home');
  await page.getByRole('button', { name: 'Main menu', exact: true }).click();
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('the demonstrations are screenshots of the app and stay out of the way', async ({ page }) => {
  await page.goto('/');
  const demos = page.locator('#story .demo');
  await expect(demos).toHaveCount(6);
  for (const demo of await demos.all()) {
    await expect(demo).toHaveAttribute('aria-hidden', 'true');
    await expect(demo).toHaveAttribute('inert', '');
  }
  const shots = (demo: number) =>
    demos.nth(demo).locator('.shot').evaluateAll(list => list.map(shot => (shot as HTMLElement).dataset.shot));
  expect(await shots(0)).toEqual(['git-history']);
  expect(await shots(1)).toEqual(['github-sync']);
  expect(await shots(2)).toEqual(['write-edit', 'write-preview']);
  expect(await shots(3)).toEqual(['files']);
  expect(await shots(4)).toEqual(['folder']);
  expect(await shots(5)).toEqual(['history-diff', 'history-versions']);
  // Every variant the page can ask for exists as a WebP image.
  const sources = await page.locator('#story picture').evaluateAll(pictures => pictures.flatMap(picture =>
    [...picture.querySelectorAll('source')].map(source => source.srcset).concat(picture.querySelector('img')!.getAttribute('src')!)));
  expect(sources).toHaveLength(28);
  for (const source of sources) {
    const response = await page.request.get(source);
    expect(response.ok(), source).toBe(true);
    expect(response.headers()['content-type'], source).toContain('image/webp');
  }
});

for (const [width, theme, size] of [[1280, 'light', 'desktop'], [1280, 'dark', 'desktop'], [390, 'light', 'phone'], [390, 'dark', 'phone']] as const)
  test(`only the ${theme} ${size} screenshots load (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: theme });
    const requested: string[] = [];
    page.on('request', request => { if (request.url().includes('/landing/')) requested.push(new URL(request.url()).pathname); });
    await page.goto('/');
    await expect(ring(page)).toBeVisible();
    for (const demo of await page.locator('#story .demo').all()) {
      await demo.scrollIntoViewIfNeeded();
      for (const image of await demo.locator(`.shot-${theme} img`).all())
        await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    }
    // The desktop app's shots have no phone size: phones load their desktop image.
    const desktopOnly = /\/(git-history|github-sync)-/;
    expect(requested.length).toBe(8);
    expect(requested.every(path => path.endsWith(`-${theme}-${desktopOnly.test(path) ? 'desktop' : size}.webp`))).toBe(true);
  });

test('a screenshot that cannot load leaves its demo out', async ({ page }) => {
  await page.route('**/landing/**', route => route.abort());
  await page.goto('/');
  for (const demo of await page.locator('#story .demo').all()) {
    await demo.evaluate(element => element.parentElement!.scrollIntoView());
    await expect(demo).toBeHidden();
  }
});

test('shared links preview with an image that exists, and the new description', async ({ page }) => {
  await page.goto('/');
  const image = new URL((await page.locator('meta[property="og:image"]').getAttribute('content'))!);
  expect(image.origin).toBe('https://wenpad.com');
  const response = await page.request.get(image.pathname);
  expect(response.headers()['content-type']).toBe('image/png');
  for (const selector of ['meta[name="description"]', 'meta[property="og:description"]'])
    expect(await page.locator(selector).getAttribute('content')).toBe(description);
});

test('the story leads with git and GitHub, then four more sections, the questions and the close', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#story h2')).toHaveText([
    'Every save, in git.', 'Sync with GitHub.', 'Write, then preview.', 'More than Markdown.', 'Bring the whole folder.',
    'Nothing gets lost.', 'A few things to know', 'Bring a file. Start writing.',
  ]);
  await expect(page.locator('#story .feature-number')).toHaveText(['01', '02', '03', '04', '05', '06']);
  await expect(page.locator('#story .feature li')).toHaveText([
    "Git is built in, so there's nothing else to install", 'Start a repository to give any folder git history',
    'Your files go to GitHub only when you sync or publish', 'WenPad asks you to sign in only when GitHub needs it',
    'Tables, maths, diagrams and emoji render in Preview', 'Preview never changes your source',
    'Plain text, JSON, YAML, HTML, CSS, JavaScript and TypeScript', 'Any other text file opens as plain text',
    'Unsaved changes wait until you save', 'A dot marks files with unsaved changes',
    'Up to 20 recent saves of each file, kept on your device', 'Your file only changes when you save',
  ]);
  await expect(page.locator('.landing-faq dt')).toHaveText([
    'Do I need an account?', 'Where are unsaved changes kept?', 'Does Preview change my Markdown?', 'Can I work offline?',
  ]);
  await expect(page.locator('.landing-faq dd')).toHaveText([
    'No. WenPad has no accounts of its own; it can sign in to GitHub to sync repositories.',
    'In the app, on this device, until you save. Quitting asks about every unsaved file.',
    "No. Preview is read-only and shows source snippets for anything it can't render fully. Switching views leaves "
      + 'your source and undo history unchanged.',
    'Yes. Everything except GitHub sign-in, clone, sync and publish works without a connection.',
  ]);
  await expect(page.locator('.landing-faq details')).toHaveCount(0);
  await expect(page.locator('.farewell p')).toHaveText('No account needed.');
});

test('the footer links to the policies and the notices', async ({ page }) => {
  await page.goto('/');
  const legal = page.getByRole('navigation', { name: 'Legal', exact: true });
  await expect(legal.getByRole('link')).toHaveText(['Privacy Policy', 'Terms of Service', 'Third-party notices']);
  for (const [name, href] of [['Privacy Policy', '/privacy.html'], ['Terms of Service', '/terms.html'], ['Third-party notices', '/THIRD_PARTY_NOTICES.txt']])
    await expect(legal.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
});

test('no sideways scroll anywhere on the page', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.site-footer')).toBeAttached();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    expect(await noSidewaysScroll(page), `${width}px`).toBe(true);
  }
});

test('the site and Home are titled WenPad', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('WenPad');
  await page.goto('/tests/browser/app/#/home');
  await expect(page.locator('#home')).toBeVisible();
  await expect(page).toHaveTitle('WenPad');
});
