import { beforeEach, expect, test, vi } from 'vitest';
import type { FileHandle } from '../../src/sources/handle';
import type { DraftRecord } from '../../src/documents/drafts';
import { fakeDirectory } from './fake-directory';

/** IndexedDB stand-in: each store holds rows by id. */
const memory = vi.hoisted(() => {
  const stores = new Map<string, Map<string, { id: string }>>();
  const store = (name: string) => stores.get(name) ?? stores.set(name, new Map()).get(name)!;
  return {
    stores,
    getAll: async (name: string) => [...store(name).values()],
    get: async (name: string, id: string) => store(name).get(id),
    updateRows: async (name: string, update: (row: { id: string }) => { id: string } | null | undefined) => {
      for (const row of [...store(name).values()]) {
        const next = update(row);
        if (next) store(name).set(row.id, next);
        else if (next === null) store(name).delete(row.id);
      }
    },
    change: async (_names: string[], work: (tx: unknown) => void) => {
      work({
        objectStore: (name: string) => ({
          put: (row: { id: string }) => store(name).set(row.id, row),
          delete: (id: string) => store(name).delete(id),
        }),
      });
      await new Promise(resolve => setTimeout(resolve));
    },
  };
});
vi.mock('../../src/documents/database', () => ({
  getAll: memory.getAll, get: memory.get, change: memory.change, updateRows: memory.updateRows,
}));

let registry: typeof import('../../src/sources/registry');
let drafts: typeof import('../../src/documents/drafts');
beforeEach(async () => {
  memory.stores.clear();
  vi.resetModules();
  registry = await import('../../src/sources/registry');
  drafts = await import('../../src/documents/drafts');
});

const fileIn = async (folder: ReturnType<typeof fakeDirectory>, path: string): Promise<FileHandle> => {
  const parts = path.split('/'), name = parts.pop()!;
  let directory = folder.handle;
  for (const part of parts) directory = await directory.getDirectoryHandle(part);
  return directory.getFileHandle(name);
};

test('folderHolding finds a file in a remembered folder and names its path there', async () => {
  const project = fakeDirectory('project', { 'docs/a.md': 'A' });
  const folder = await registry.addFolder(project.handle);
  const held = await registry.folderHolding(await fileIn(project, 'docs/a.md'));
  expect(held?.source).toBe(folder);
  expect(held?.path).toBe('docs/a.md');
});
test('folderHolding makes a folder remembered from an earlier visit live, and only when it holds the file', async () => {
  const project = fakeDirectory('project', { 'a.md': 'A' });
  memory.stores.set('sources', new Map([['folder-1', { id: 'folder-1', kind: 'folder', label: 'project', locator: project.handle, lastOpened: 1 }]]));
  await registry.loadSources();
  const inFolder = { kind: 'source', sourceId: 'folder-1', path: 'a.md' } as const;
  expect(registry.sourceFor(inFolder)).toBeUndefined();
  expect(await registry.folderHolding(await fileIn(fakeDirectory('other', { 'a.md': 'A' }), 'a.md'))).toBeNull();
  expect(registry.sourceFor(inFolder)).toBeUndefined();
  const held = await registry.folderHolding(await fileIn(project, 'a.md'));
  expect(held?.source.id).toBe('folder-1');
  expect(registry.sourceFor(inFolder)).toBe(held?.source);
});
test('folderHolding is null for a file outside every remembered folder', async () => {
  await registry.addFolder(fakeDirectory('project', { 'a.md': 'A' }).handle);
  expect(await registry.folderHolding(await fileIn(fakeDirectory('elsewhere', { 'a.md': 'A' }), 'a.md'))).toBeNull();
});

const stored = (id: string, sourceId: string, path: string): DraftRecord => ({
  id, identity: { kind: 'source', sourceId, path }, current: { source: id, revision: 0 }, title: path, fileType: 'markdown',
  favourite: false, localBaseline: null, lastOpened: 1, storageRevision: 3,
});
test('moveDraft can point a stored draft at a path in another source, and keeps the source otherwise', async () => {
  const documents = new Map<string, { id: string }>(
    [stored('one', 'file-1', 'a.md'), stored('two', 'file-2', 'a.md')].map(draft => [draft.id, draft]));
  memory.stores.set('documents', documents);
  await drafts.moveDraft('file-1', 'a.md', 'docs/a.md', 'folder-1');
  expect(await drafts.findDraft('file-1', 'a.md')).toBeNull();
  expect(await drafts.findDraft('folder-1', 'docs/a.md')).toMatchObject({
    id: 'one', title: 'a.md', storageRevision: 4, current: { source: 'one' },
  });
  expect(await drafts.findDraft('file-2', 'a.md')).toMatchObject({ id: 'two', storageRevision: 3 });
  await drafts.moveDraft('folder-1', 'docs/a.md', 'b.md');
  expect(await drafts.findDraft('folder-1', 'b.md')).toMatchObject({ id: 'one', storageRevision: 5 });
});

test('Home lists the three folders opened most recently, less any taken off it until they are opened again', async () => {
  const folders = [];
  for (const name of ['a', 'b', 'c', 'd']) {
    folders.push(await registry.addFolder(fakeDirectory(name, {}).handle));
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  expect(registry.homeFolders().map(row => row.label)).toEqual(['d', 'c', 'b']);
  await registry.hideFolder(folders[2].id);
  expect(registry.homeFolders().map(row => row.label)).toEqual(['d', 'b', 'a']);
  expect(registry.recentFolders()).toHaveLength(4);
  await registry.addFolder(folders[2].root);
  expect(registry.homeFolders().map(row => row.label)).toEqual(['c', 'd', 'b']);
});
