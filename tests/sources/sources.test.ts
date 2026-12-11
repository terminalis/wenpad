import { expect, test } from 'vitest';
import { blobVersion } from '../../src/sources/version';
import { fragment, imageType, isWithin, relativePath, resolvePath } from '../../src/sources/paths';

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

import { describe } from 'vitest';
import { FolderSource } from '../../src/sources/folder';
import { fakeDirectory } from './fake-directory';

const text = (value: Uint8Array) => new TextDecoder().decode(value);

export function describeFolder(name: string, make: (files: Record<string, string>) => { source: FolderSource }) {
  describe(name, () => {
    test('lists one level, directories first, and reads with a version', async () => {
      const { source } = make({ 'b.md': 'B', 'a/x.md': 'X' });
      expect(await source.list('')).toEqual([
        { path: 'a', kind: 'directory' },
        { path: 'b.md', kind: 'file' },
      ]);
      expect(await source.list('a')).toEqual([{ path: 'a/x.md', kind: 'file' }]);
      const read = await source.read('a/x.md');
      expect(text(read.bytes)).toBe('X');
      expect(read.version).toBe(await blobVersion(bytes('X')));
    });
  });
}

/** `change` edits a file behind the source's back. */
export function describeWrites(
  name: string,
  make: (files: Record<string, string>) =>
    { source: FolderSource; change(path: string, text: string): void; text(path: string): string | undefined }
) {
  describe(name + ' writes', () => {
    test('writes only when the expected version matches, and null overwrites', async () => {
      const { source, change, text: disk } = make({ 'a.md': 'one' });
      const { version } = await source.read('a.md');
      const written = await source.write('a.md', bytes('two'), version);
      expect(written).toEqual({ kind: 'written', version: await blobVersion(bytes('two')) });
      change('a.md', 'external');
      expect(await source.write('a.md', bytes('three'), version)).toEqual({ kind: 'conflict', version: await blobVersion(bytes('external')) });
      expect(disk('a.md')).toBe('external');
      expect((await source.write('a.md', bytes('forced'), null)).kind).toBe('written');
      expect(disk('a.md')).toBe('forced');
    });
    test('creates new files and reports existing ones', async () => {
      const { source, text: disk } = make({ 'a.md': 'A' });
      expect(await source.create('a.md', bytes('')))
        .toEqual({ kind: 'exists', existing: { path: 'a.md', kind: 'file' } });
      expect((await source.create('b.md', bytes('B'))).kind).toBe('created');
      expect(disk('b.md')).toBe('B');
    });
    test('a new file whose name differs only in case, from a file or folder, already exists', async () => {
      const { source, text: disk } = make({ 'notes.md': 'N', 'docs/a.md': 'A' });
      expect(await source.create('Notes.md', bytes('')))
        .toEqual({ kind: 'exists', existing: { path: 'notes.md', kind: 'file' } });
      expect(disk('notes.md')).toBe('N');
      expect(await source.create('Docs', bytes('')))
        .toEqual({ kind: 'exists', existing: { path: 'docs', kind: 'directory' } });
    });
  });
}

export function describeManagedSource(
  name: string,
  make: (files: Record<string, string>) => {
    source: FolderSource;
    text(path: string): string | undefined;
    kind(path: string): 'file' | 'directory' | undefined;
  }
) {
  describe(name + ' file management', () => {
    test('creates folders and reports names already in use', async () => {
      const { source, kind } = make({ 'a.md': 'A', 'docs/b.md': 'B' });
      expect(await source.createFolder('docs/img')).toBe('created');
      expect(kind('docs/img')).toBe('directory');
      expect(await source.createFolder('docs')).toBe('exists');
      expect(await source.createFolder('a.md')).toBe('exists');
    });
    test('renames and moves files, refusing a name already in use', async () => {
      const { source, text } = make({ 'a.md': 'A', 'b.md': 'B', 'docs/c.md': 'C', 'readme.md': 'R' });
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
      const { source, text, kind } = make({ 'a.md': 'A', 'docs/b.md': 'B', 'docs/img/c.png': 'C' });
      await source.remove('a.md');
      expect(text('a.md')).toBeUndefined();
      await source.remove('docs');
      expect(kind('docs')).toBeUndefined();
      expect(await source.list('')).toEqual([]);
    });
  });
}

const folder = (files: Record<string, string>) => {
  const fake = fakeDirectory('project', files);
  return { source: new FolderSource('folder-1', fake.handle), change: fake.put, text: fake.text, kind: fake.kind };
};
describeFolder('FolderSource', folder);
describeWrites('FolderSource', folder);
describeManagedSource('FolderSource', folder);

import { SingleFileSource } from '../../src/sources/single-file';

const single = (files: Record<string, string>) => {
  const fake = fakeDirectory('outside', files);
  const [path] = Object.keys(files);
  // Look the file up on every call: `change` replaces the stored file, as an external edit would.
  return {
    source: new SingleFileSource('file-1', {
      handle: {
        name: path,
        getFile: async () => (await fake.handle.getFileHandle(path)).getFile(),
        createWritable: async () => (await fake.handle.getFileHandle(path)).createWritable(),
        move: async () => {},
      },
    }),
    change: fake.put,
    text: fake.text,
  };
};
test('SingleFileSource reads its one file', async () => {
  const { source } = single({ 'a.md': 'A' });
  expect(text((await source.read('a.md')).bytes)).toBe('A');
});
test('SingleFileSource writes with the version check', async () => {
  const { source, change, text: disk } = single({ 'a.md': 'one' });
  const { version } = await source.read('a.md');
  expect((await source.write('a.md', bytes('two'), version)).kind).toBe('written');
  change('a.md', 'external');
  expect((await source.write('a.md', bytes('three'), version)).kind).toBe('conflict');
  expect(disk('a.md')).toBe('external');
});
import { countFiles, findFiles, findFolders, holdsRepository } from '../../src/sources/search';
test('file search skips .git and node_modules and reports its cap', async () => {
  const { source } = folder({ 'a/notes.md': '', '.git/notes.md': '', 'node_modules/x/notes.md': '', 'b.md': '', 'Notes.txt': '' });
  expect(await findFiles(source, 'notes')).toEqual({ paths: ['Notes.txt', 'a/notes.md'], limited: false });
  expect(await findFiles(source, 'notes', 1)).toEqual({ paths: [], limited: true });
});
test('countFiles counts everything under a folder, .git included', async () => {
  const { source } = folder({ 'docs/a.md': '', 'docs/.git/HEAD': '', 'docs/img/b.png': '', 'c.md': '' });
  expect(await countFiles(source, 'docs')).toBe(3);
});
test('findFolders lists the root first, then folders breadth first, skipping .git and node_modules', async () => {
  const { source } = folder({ 'docs/img/a.png': '', 'notes/b.md': '', '.git/HEAD': '', 'node_modules/x/y.js': '' });
  expect(await findFolders(source)).toEqual(['', 'docs', 'notes', 'docs/img']);
});

import { pruneVersions, type VersionMeta } from '../../src/documents/versions';
const meta = (key: string, savedAt: number, size: number): VersionMeta =>
  ({ id: key + savedAt, key, kind: 'saved', savedAt, version: 'v' + savedAt, size });
test('versions keep 20 per file, then the oldest go until the total fits the budget', () => {
  const many = Array.from({ length: 22 }, (_, i) => meta('a', i, 1));
  expect(pruneVersions(many, 20, 1000).map(v => v.savedAt)).toEqual([0, 1]);
  const big = [meta('a', 1, 40), meta('b', 2, 40), meta('a', 3, 40)];
  expect(pruneVersions(big, 20, 100).map(v => v.id)).toEqual(['a1']);
});
test('fragment returns what follows # in a reference, or nothing', () => {
  expect(fragment('setup.md#install')).toBe('install');
  expect(fragment('setup.md?x=1#caf%C3%A9')).toBe('caf%C3%A9');
  expect(fragment('setup.md')).toBe('');
});
test('imageType names known image extensions only, whatever their case', () => {
  expect(imageType('docs/Logo.SVG')).toBe('image/svg+xml');
  expect(imageType('a/b.png')).toBe('image/png');
  expect(imageType('page.html')).toBeUndefined();
  expect(imageType('notes')).toBeUndefined();
  // Names an object already has are not extensions.
  expect(imageType('x.constructor')).toBeUndefined();
  expect(imageType('x.__proto__')).toBeUndefined();
});

import { DesktopDirectoryHandle, DesktopFileHandle, installPickers, revive, useDisk, type Disk } from '../../src/native/files';

/** A folder on a pretend disk for the desktop handles. Windows separators show they're kept. */
function fakeDisk(files: Record<string, string>) {
  const root = 'C:\\project', nodes = new Map<string, Uint8Array | 'directory'>([[root, 'directory']]), links = new Set<string>();
  const at = (path: string) => [root, ...path.split('/')].join('\\');
  const put = (path: string, text: string) => {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) nodes.set(at(parts.slice(0, i).join('/')), 'directory');
    nodes.set(at(path), new TextEncoder().encode(text));
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  // Tauri rejects with a message string.
  const missing = (path: string) => Promise.reject(`${path} not found`);
  const disk: Disk = {
    readFile: async path => { const node = nodes.get(path); return node instanceof Uint8Array ? node : missing(path); },
    writeFile: async (path, data) => { nodes.set(path, data); },
    // Like Tauri's, a link to a folder is listed as a link, not as a folder.
    readDir: async path => [...nodes.keys()]
      .filter(key => key.startsWith(path + '\\') && !key.slice(path.length + 1).includes('\\'))
      .map(key => ({ name: key.slice(path.length + 1), isDirectory: nodes.get(key) === 'directory' && !links.has(key), isSymlink: links.has(key) })),
    stat: async path => (nodes.has(path) ? { isDirectory: nodes.get(path) === 'directory' } : missing(path)),
    mkdir: async path => { nodes.set(path, 'directory'); },
    remove: async path => { for (const key of [...nodes.keys()]) if (key === path || key.startsWith(path + '\\')) nodes.delete(key); },
    rename: async (from, to) => { const node = nodes.get(from)!; nodes.delete(from); nodes.set(to, node); },
  };
  useDisk(disk);
  const text = (path: string) => { const node = nodes.get(at(path)); return node instanceof Uint8Array ? new TextDecoder().decode(node) : undefined; };
  const kind = (path: string) => { const node = nodes.get(at(path)); return node === undefined ? undefined : node === 'directory' ? 'directory' as const : 'file' as const; };
  return { handle: new DesktopDirectoryHandle(root), put, text, kind, link: (path: string) => links.add(at(path)) };
}
const desktopFolder = (files: Record<string, string>) => {
  const fake = fakeDisk(files);
  return { source: new FolderSource('desktop-1', fake.handle), change: fake.put, text: fake.text, kind: fake.kind };
};
describeFolder('FolderSource on the desktop', desktopFolder);
describeWrites('FolderSource on the desktop', desktopFolder);
describeManagedSource('FolderSource on the desktop', desktopFolder);

test('desktop handles survive storage as plain data and find files inside their folder', async () => {
  const fake = fakeDisk({ 'docs/a.md': 'A' });
  // What IndexedDB keeps of a handle.
  const revived = revive(structuredClone(fake.handle)) as DesktopDirectoryHandle;
  expect(await revived.isSameEntry(fake.handle)).toBe(true);
  const source = new FolderSource('desktop-2', revived);
  expect(await source.locate(new DesktopFileHandle('C:\\project\\docs\\a.md'))).toBe('docs/a.md');
  expect(await source.locate(new DesktopFileHandle('C:\\elsewhere\\a.md'))).toBeNull();
});
test('a folder and a file stored by 1.0.0 are read from disk again', async () => {
  fakeDisk({ 'docs/a.md': 'A' });
  const folder = revive({ path: 'C:\\project', name: 'project', kind: 'directory' } as unknown as DesktopDirectoryHandle);
  const file = revive({ path: 'C:\\project\\docs\\a.md', name: 'a.md', kind: 'file' } as unknown as DesktopFileHandle);
  expect(text((await new FolderSource('folder-1', folder as DesktopDirectoryHandle).read('docs/a.md')).bytes)).toBe('A');
  const source = new SingleFileSource('file-1', { handle: file as DesktopFileHandle });
  expect(source.label).toBe('a.md');
  expect(text((await source.read()).bytes)).toBe('A');
});
test('a drive or root folder is named by its path, and its children sit directly under it', () => {
  const drive = new DesktopDirectoryHandle('D:\\');
  expect(drive.name).toBe('D:\\');
  expect(drive.child('a.md')).toBe('D:\\a.md');
  expect(new DesktopDirectoryHandle('/').name).toBe('/');
  expect(new DesktopDirectoryHandle('/').child('a.md')).toBe('/a.md');
  expect(new DesktopDirectoryHandle('C:\\project').name).toBe('project');
});
test('a link to a folder is listed as a folder', async () => {
  const fake = fakeDisk({ 'docs/a.md': 'A', 'b.md': 'B' });
  fake.link('docs');
  const entries: string[] = [];
  for await (const entry of fake.handle.values()) entries.push(entry.kind + ' ' + entry.name);
  expect(entries.sort()).toEqual(['directory docs', 'file b.md']);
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

import { vi } from 'vitest';
const dialog = vi.hoisted(() => ({ save: vi.fn<() => Promise<string | null>>() }));
vi.mock('@tauri-apps/plugin-dialog', () => dialog);
test('the save picker creates a file that is not there yet and leaves an existing one alone', async () => {
  const fake = fakeDisk({ 'old.md': 'OLD' });
  vi.stubGlobal('window', {});
  installPickers();
  const { showSaveFilePicker } = window as unknown as { showSaveFilePicker(options: { suggestedName: string }): Promise<DesktopFileHandle> };
  dialog.save.mockResolvedValueOnce('C:\\project\\new.md');
  expect((await showSaveFilePicker({ suggestedName: 'new.md' })).path).toBe('C:\\project\\new.md');
  expect(fake.text('new.md')).toBe('');
  dialog.save.mockResolvedValueOnce('C:\\project\\old.md');
  await showSaveFilePicker({ suggestedName: 'old.md' });
  expect(fake.text('old.md')).toBe('OLD');
  vi.unstubAllGlobals();
});
