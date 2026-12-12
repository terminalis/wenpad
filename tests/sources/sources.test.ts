import { expect, test } from 'vitest';
import { pruneVersions, type VersionMeta } from '../../src/documents/versions';
import { FolderSource } from '../../src/sources/folder';
import { isWithin, relativePath, resolvePath } from '../../src/sources/paths';
import { holdsRepository } from '../../src/sources/search';
import { blobVersion } from '../../src/sources/version';
import { memoryDisk } from '../disk-stand-in';

const bytes = (text: string) => new TextEncoder().encode(text);

test('blob versions match Git', async () => {
  expect(await blobVersion(bytes(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391');
  expect(await blobVersion(bytes('hello\n'))).toBe('ce013625030ba8dba906f756967f9e9ca394464a');
});

test('relative paths resolve against the document folder and never leave the root', () => {
  expect(resolvePath('docs/guide.md', 'img/a.png')).toBe('docs/img/a.png');
  expect(resolvePath('docs/guide.md', '../logo.svg')).toBe('logo.svg');
  expect(resolvePath('docs/guide.md', './a%20b.png?x#y')).toBe('docs/a b.png');
  expect(resolvePath('docs/guide.md', '/root.png')).toBe('root.png');
  expect(resolvePath('guide.md', '../outside.png')).toBeNull();
  expect(resolvePath('guide.md', 'https://example.com/a.png')).toBeNull();
  expect(resolvePath('guide.md', '//example.com/a.png')).toBeNull();
  expect(relativePath('docs/guide.md', 'docs/img/a.png')).toBe('img/a.png');
  expect(relativePath('docs/guide.md', 'logo.svg')).toBe('../logo.svg');
  expect(relativePath('guide.md', 'img/a.png')).toBe('img/a.png');
});
test('isWithin matches a path itself and anything under it, not lookalike siblings', () => {
  expect(isWithin('docs', 'docs')).toBe(true);
  expect(isWithin('docs/a.md', 'docs')).toBe(true);
  expect(isWithin('docs-old/a.md', 'docs')).toBe(false);
  expect(isWithin('a.md', 'docs')).toBe(false);
});

const meta = (key: string, savedAt: number, size: number): VersionMeta =>
  ({ id: key + savedAt, key, kind: 'saved', savedAt, version: 'v' + savedAt, size });
test('versions keep 20 per file, then the oldest go until the total fits the budget', () => {
  const many = Array.from({ length: 22 }, (_, i) => meta('a', i, 1));
  expect(pruneVersions(many, 20, 1000).map(v => v.savedAt)).toEqual([0, 1]);
  const big = [meta('a', 1, 40), meta('b', 2, 40), meta('a', 3, 40)];
  expect(pruneVersions(big, 20, 100).map(v => v.id)).toEqual(['a1']);
});
/** A folder on a pretend disk, opened with Open folder. */
const desktopFolder = (files: Record<string, string>) => {
  const stand = memoryDisk(files);
  return { source: new FolderSource('desktop-1', 'C:\\project'), text: stand.text, kind: stand.kind };
};

test('creates new files and reports existing ones', async () => {
  const { source, text: disk } = desktopFolder({ 'a.md': 'A' });
  expect(await source.create('a.md', bytes('')))
    .toEqual({ kind: 'exists', existing: { path: 'a.md', kind: 'file' } });
  expect((await source.create('b.md', bytes('B'))).kind).toBe('created');
  expect(disk('b.md')).toBe('B');
});
test('a new file whose name differs only in case, from a file or folder, already exists', async () => {
  const { source, text: disk } = desktopFolder({ 'notes.md': 'N', 'docs/a.md': 'A' });
  expect(await source.create('Notes.md', bytes('')))
    .toEqual({ kind: 'exists', existing: { path: 'notes.md', kind: 'file' } });
  expect(disk('notes.md')).toBe('N');
  expect(await source.create('Docs', bytes('')))
    .toEqual({ kind: 'exists', existing: { path: 'docs', kind: 'directory' } });
});
test('creates folders and reports names already in use', async () => {
  const { source, kind } = desktopFolder({ 'a.md': 'A', 'docs/b.md': 'B' });
  expect(await source.createFolder('docs/img')).toBe('created');
  expect(kind('docs/img')).toBe('directory');
  expect(await source.createFolder('docs')).toBe('exists');
  expect(await source.createFolder('a.md')).toBe('exists');
});
test('renames and moves files, refusing a name already in use', async () => {
  const { source, text } = desktopFolder({ 'a.md': 'A', 'b.md': 'B', 'docs/c.md': 'C', 'readme.md': 'R' });
  expect(await source.move('a.md', 'renamed.md')).toBe('moved');
  expect(text('renamed.md')).toBe('A');
  expect(text('a.md')).toBeUndefined();
  expect(await source.move('renamed.md', 'docs/renamed.md')).toBe('moved');
  expect(text('docs/renamed.md')).toBe('A');
  expect(await source.move('b.md', 'docs/c.md')).toBe('exists');
  expect(text('b.md')).toBe('B');
  expect(text('docs/c.md')).toBe('C');
  // File systems that ignore case would overwrite docs/c.md, so a differing case is still a clash.
  expect(await source.move('b.md', 'docs/C.md')).toBe('exists');
  expect(text('b.md')).toBe('B');
  expect(text('docs/c.md')).toBe('C');
  // A case-only rename of the file itself is not a clash.
  expect(await source.move('readme.md', 'README.md')).toBe('moved');
  expect(text('README.md')).toBe('R');
});
test('deletes a file, or a folder and everything in it', async () => {
  const { source, text, kind } = desktopFolder({ 'a.md': 'A', 'docs/b.md': 'B', 'docs/img/c.png': 'C' });
  await source.remove('a.md');
  expect(text('a.md')).toBeUndefined();
  await source.remove('docs');
  expect(kind('docs')).toBeUndefined();
  expect(await source.list('')).toEqual([]);
});
test('a folder holds a repository when it or a folder below it has a .git folder, which the desktop handle hides', async () => {
  const { source } = desktopFolder({
    'plain/a.md': '', 'project/a.md': '', 'project/.git/HEAD': '', 'outer/inner/a.md': '', 'outer/inner/.git/HEAD': '',
    'linked/a.md': '', 'linked/.git': 'gitdir: elsewhere',
  });
  expect(await holdsRepository(source, 'plain')).toBe(false);
  expect(await holdsRepository(source, 'project')).toBe(true);
  expect(await holdsRepository(source, 'outer')).toBe(true);
  expect(await holdsRepository(source, 'linked')).toBe(false);
});
