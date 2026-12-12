import { lead, type Visitor } from '../../website/platform.js';

// User agents as these browsers send them: Chromium's reduced form with its platform hint, and Firefox's own.
const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const browsers: [string, Visitor, ReturnType<typeof lead>][] = [
  ['Chrome on Windows', { userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`, platform: 'Windows' }, 'windows'],
  ['Firefox on Windows', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0' }, 'windows'],
  ['Chrome on Linux', { userAgent: `Mozilla/5.0 (X11; Linux x86_64) ${chrome}`, platform: 'Linux' }, 'linux'],
  ['Firefox on Ubuntu', { userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0' }, 'linux'],
  ['Firefox on ARM Linux', { userAgent: 'Mozilla/5.0 (X11; Linux aarch64; rv:144.0) Gecko/20100101 Firefox/144.0' }, undefined],
  ['Chrome on Android', { userAgent: `Mozilla/5.0 (Linux; Android 10; K) ${chrome.replace('Safari', 'Mobile Safari')}`, platform: 'Android' }, undefined],
  ['a browser that names no platform', { userAgent: 'Mozilla/5.0' }, undefined],
];

for (const [name, visitor, leads] of browsers)
  it(`${name}: ${leads ?? 'the page order'} leads`, () => {
    expect(lead(visitor)).toBe(leads);
  });
