import { beforeEach, expect, test, vi } from 'vitest';
import type { DraftRecord } from '../../src/documents/drafts';
import { diskJoin, within } from '../../src/sources/disk';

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

let drafts: typeof import('../../src/documents/drafts');
beforeEach(async () => {
  memory.stores.clear();
  vi.resetModules();
  drafts = await import('../../src/documents/drafts');
});

test('diskJoin keeps the root separator under drive and share roots', () => {
  expect(diskJoin('C:\\', 'a/b.md')).toBe('C:\\a\\b.md');
  expect(diskJoin('C:\\project', 'a/b.md')).toBe('C:\\project\\a\\b.md');
  expect(diskJoin('\\\\server\\share', 'a.md')).toBe('\\\\server\\share\\a.md');
  expect(diskJoin('/home/me/notes', 'a/b.md')).toBe('/home/me/notes/a/b.md');
  expect(diskJoin('/', 'a.md')).toBe('/a.md');
  expect(diskJoin('C:\\project', '')).toBe('C:\\project');
});
test('within gives the path inside the root, or null outside it', () => {
  expect(within('C:\\project', 'C:\\project\\docs\\a.md')).toBe('docs/a.md');
  expect(within('C:\\project', 'C:\\projects\\a.md')).toBeNull();
  expect(within('/', '/a/b.md')).toBe('a/b.md');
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

