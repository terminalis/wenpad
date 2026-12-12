import type { Page } from '@playwright/test';

export const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

/** Keeps what the page copies from now on; the returned function reads it. */
export async function recordCopies(page: Page) {
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { (window as any).copied = text; } },
    }));
  return () => page.evaluate(() => (window as any).copied as string);
}
