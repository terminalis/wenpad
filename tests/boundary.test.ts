import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared code runs in the desktop app and on the browser tests' page, so it must not depend on what only the
// desktop app or the website has, and those two must not depend on each other.
const root = fileURLToPath(new URL('..', import.meta.url));
const src = join(root, 'src');
const within = (folder: string) => (path: string) => path === folder || path.startsWith(folder + sep);
const inNative = within(join(src, 'native')), inSite = within(join(src, 'site'));
const area = (path: string) => (inNative(path) ? 'native' : inSite(path) ? 'site' : 'shared');
const show = (path: string) => relative(root, path).replace(/\\/g, '/');
const files = readdirSync(src, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && /\.(ts|js|css)$/.test(entry.name))
  .map(entry => join(entry.parentPath, entry.name));
const specifiers = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(match => match[1]);

it('the desktop app and the website import only shared code and their own', () => {
  // Relative specifiers in `from '…'`, `import '…'`, `import('…')` and CSS `@import "…"`.
  const crossings = files.flatMap(file => specifiers(file).filter(s => s.startsWith('.'))
    .map(s => resolve(dirname(file), s))
    .filter(target => area(target) !== 'shared' && area(target) !== area(file))
    .map(target => `${show(file)} imports ${show(target)}`));
  expect(crossings).toEqual([]);
});
it('documents and sources import no interface code, and the editor no screen or app code', () => {
  const app = ['screens', 'app', 'open-documents', 'saving'];
  const barred: Record<string, string[]> = { documents: ['ui', ...app], sources: ['ui', ...app], editor: app };
  const crossings = Object.entries(barred).flatMap(([folder, names]) =>
    files.filter(within(join(src, folder))).flatMap(file => specifiers(file).filter(s => s.startsWith('.'))
      .map(s => resolve(dirname(file), s))
      .filter(target => names.some(name => within(join(src, name))(target)))
      .map(target => `${show(file)} imports ${show(target)}`)));
  expect(crossings).toEqual([]);
});
it('only the desktop app imports Tauri', () => {
  const tauri = files.filter(file => !inNative(file) && specifiers(file).some(s => s.startsWith('@tauri-apps/')));
  expect(tauri.map(show)).toEqual([]);
});
it('the website imports only its own code and the shared palette', () => {
  const base = join(src, 'base.css');
  const crossings = files.filter(inSite).flatMap(file => specifiers(file).filter(s => s.startsWith('.'))
    .map(s => resolve(dirname(file), s))
    .filter(target => !inSite(target) && target !== base)
    .map(target => `${show(file)} imports ${show(target)}`));
  expect(crossings).toEqual([]);
});
it("the browser tests' page imports only shared code", () => {
  const page = join(root, 'tests', 'browser', 'app');
  const crossings = readdirSync(page).filter(name => name.endsWith('.ts')).map(name => join(page, name))
    .flatMap(file => specifiers(file).filter(s => s.startsWith('.')).map(s => resolve(dirname(file), s))
      .filter(target => !within(src)(target) || area(target) !== 'shared')
      .map(target => `${show(file)} imports ${show(target)}`));
  expect(crossings).toEqual([]);
});
