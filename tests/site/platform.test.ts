import { lead, type Visitor } from '../../src/site/platform';

// User agents as these browsers send them: Chromium's reduced form with its platform hint, Safari's and Firefox's own.
const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';
const macSafari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) '
  + 'Version/18.6 Safari/605.1.15';
const browsers: [string, Visitor, ReturnType<typeof lead>][] = [
  ['Chrome on Windows', { userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`, platform: 'Windows' }, 'windows'],
  ['Firefox on Windows', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0' }, 'windows'],
  ['Chrome on Linux', { userAgent: `Mozilla/5.0 (X11; Linux x86_64) ${chrome}`, platform: 'Linux' }, 'linux'],
  ['Firefox on Ubuntu', { userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:144.0) Gecko/20100101 Firefox/144.0' }, 'linux'],
  ['Firefox on ARM Linux', { userAgent: 'Mozilla/5.0 (X11; Linux aarch64; rv:144.0) Gecko/20100101 Firefox/144.0' }, undefined],
  ['Safari on a Mac', { userAgent: macSafari }, undefined],
  ['Chrome on a Mac', { userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome}`, platform: 'macOS' }, undefined],
  ['Firefox on a Mac', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:144.0) Gecko/20100101 Firefox/144.0' }, undefined],
  ['Safari on an iPhone', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1' }, undefined],
  ['Safari on an iPad', { userAgent: macSafari }, undefined],
  ['Chrome on Android', { userAgent: `Mozilla/5.0 (Linux; Android 10; K) ${chrome.replace('Safari', 'Mobile Safari')}`, platform: 'Android' }, undefined],
  ['Firefox on Android', { userAgent: 'Mozilla/5.0 (Android 15; Mobile; rv:144.0) Gecko/144.0 Firefox/144.0' }, undefined],
  ['Chrome on ChromeOS', { userAgent: `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${chrome}`, platform: 'Chrome OS' }, undefined],
  ['a browser that names no platform', { userAgent: 'Mozilla/5.0' }, undefined],
];

for (const [name, visitor, leads] of browsers)
  it(`${name}: ${leads ?? 'the page order'} leads`, () => {
    expect(lead(visitor)).toBe(leads);
  });
