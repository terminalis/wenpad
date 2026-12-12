import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import shots from '../../website/landing-shots.js';

// The website is plain files served as they are, so its links and assets are checked on disk.
const website = fileURLToPath(new URL('../../website/', import.meta.url));
const read = (path: string) => readFileSync(website + path, 'utf8');
const pages = ['index.html', 'install/index.html', 'privacy.html', 'terms.html'];
// THIRD_PARTY_NOTICES.txt is added by the Pages workflow at deploy.
const deployed = ['/THIRD_PARTY_NOTICES.txt'];

/** The site path a page's reference names, or undefined for another site, a fragment and the like. */
function local(reference: string) {
  const path = reference.replace(/^https:\/\/wenpad\.com\//, '/');
  return path.startsWith('/') ? path.replace(/[?#].*$/, '') : undefined;
}
const exists = (path: string) => existsSync(website + (path.endsWith('/') ? path + 'index.html' : path).slice(1));

it('the install page links to the Store listing and the Flatpak, with the install command', () => {
  const page = read('install/index.html');
  expect(page).toContain('href="https://apps.microsoft.com/detail/9N5TJDKJHTXD"');
  expect(page).toContain('href="https://terminalis.github.io/packages/flatpak/wenpad.flatpakref"');
  expect(page).toContain(
    '<code tabindex="0">flatpak install --user https://terminalis.github.io/packages/flatpak/wenpad.flatpakref</code>');
});

it('the landing page links to /install/, and that page exists', () => {
  expect(read('index.html')).toContain('href="/install/"');
  expect(exists('/install/')).toBe(true);
});

it('every local file the pages reference exists', () => {
  const references = pages.flatMap(page => {
    const html = read(page);
    const attributes = [...html.matchAll(/\s(?:src|href|srcset)="([^"]+)"/g)].flatMap(([, value]) =>
      value.split(',').map(candidate => candidate.trim().split(/\s+/)[0]));
    const image = [...html.matchAll(/property="og:image" content="([^"]+)"/g)].map(([, value]) => value);
    return [...attributes, ...image].map(local).filter(path => path !== undefined).map(path => [page, path]);
  });
  const images = Object.entries(shots).flatMap(([name, sizes]) => Object.keys(sizes).flatMap(size =>
    ['light', 'dark'].map(theme => ['landing-shots.js', `/landing/${name}-${theme}-${size}.webp`])));
  const missing = [...references, ...images].filter(([, path]) => !deployed.includes(path) && !exists(path));
  expect(references.length).toBeGreaterThan(10);
  expect(missing).toEqual([]);
});
