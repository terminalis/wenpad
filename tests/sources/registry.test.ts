import { beforeEach, expect, test } from 'vitest';
import { findDraft, moveDraft, type DraftRecord } from '../../src/documents/drafts';
import { diskJoin, within } from '../../src/sources/disk';
import { memoryStore } from '../store-stand-in';

let rows: ReturnType<typeof memoryStore>['rows'];
beforeEach(() => { rows = memoryStore().rows; });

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
  for (const draft of [stored('one', 'file-1', 'a.md'), stored('two', 'file-2', 'a.md')]) rows('documents').set(draft.id, draft);
  await moveDraft('file-1', 'a.md', 'docs/a.md', 'folder-1');
  expect(await findDraft('file-1', 'a.md')).toBeNull();
  expect(await findDraft('folder-1', 'docs/a.md')).toMatchObject({
    id: 'one', title: 'a.md', storageRevision: 4, current: { source: 'one' },
  });
  expect(await findDraft('file-2', 'a.md')).toMatchObject({ id: 'two', storageRevision: 3 });
  await moveDraft('folder-1', 'docs/a.md', 'b.md');
  expect(await findDraft('folder-1', 'b.md')).toMatchObject({ id: 'one', storageRevision: 5 });
});

