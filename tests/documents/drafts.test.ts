import { afterEach, expect, test, vi } from 'vitest';
import { unzipSync } from 'fflate';
import {
  deleteDraftsAt,
  DraftAutosave,
  exportDraftsArchive,
  importDrafts,
  readBackup,
  saveDraft,
  type DraftWrite,
  type DraftRecord,
} from '../../src/documents/drafts';
import { DocumentSession } from '../../src/documents/session';
import { saveState } from '../../src/documents/save-state';
import { memoryStore } from '../store-stand-in';
afterEach(() => vi.useRealTimers());
const edit = (s: DocumentSession, text: string) =>
  s.applyWriteSource(text, 'typing', s.bookmark);
/** A new draft's metadata, before it was first stored. */
const draft = {
  title: 'a.md',
  fileType: 'markdown',
  favourite: false,
  localBaseline: null,
  storageRevision: 0,
} as const;
/** A save that waits: each call is kept until the test answers it. */
function heldWrites() {
  const pending: { record: DraftRecord; expected: number; done(result: DraftWrite): void }[] = [];
  const save = (record: DraftRecord, expected: number) =>
    new Promise<DraftWrite>(done => pending.push({ record, expected, done }));
  return { pending, save };
}
test('revision 4 acknowledgement cannot mark revision 5 saved; pending writes coalesce and serialize', async () => {
  const s = new DocumentSession('0');
  const { pending, save } = heldWrites(), a = new DraftAutosave(s, draft, save);
  for (const text of ['1', '2', '3', '4']) edit(s, text);
  const flushing = a.flush();
  expect(pending[0].record.current).toEqual({ revision: 4, source: '4' });
  edit(s, '5');
  pending[0].done({ kind: 'saved', storageRevision: 1 });
  await Promise.resolve();
  await Promise.resolve();
  expect(a.status.kind).not.toBe('saved');
  expect(pending).toHaveLength(2);
  expect(pending[1].expected).toBe(1);
  expect(pending[1].record.current).toEqual({ revision: 5, source: '5' });
  pending[1].done({ kind: 'saved', storageRevision: 2 });
  expect(await flushing).toBe(true);
  expect(a.status).toMatchObject({ kind: 'saved', revision: 5 });
  a.dispose();
});
test('initial unedited source saves; accepted changes debounce at 500ms with a 2s maximum', async () => {
  vi.useFakeTimers();
  const s = new DocumentSession('initial'),
    sources: string[] = [];
  const a = new DraftAutosave(s, draft, async (record) => {
    sources.push(record.current.source);
    return { kind: 'saved', storageRevision: sources.length };
  });
  await vi.advanceTimersByTimeAsync(499);
  expect(sources).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sources).toEqual(['initial']);
  for (let i = 0; i < 6; i++) {
    edit(s, String(i));
    await vi.advanceTimersByTimeAsync(350);
  }
  expect(sources).toEqual(['initial', '5']);
  a.dispose();
});
test('a failed save retains work and retries; provisional composition is never scheduled', async () => {
  vi.useFakeTimers();
  const s = new DocumentSession('base');
  let fail = true;
  const a = new DraftAutosave(s, draft, async () =>
    fail
      ? { kind: 'error', message: 'Quota exceeded' }
      : { kind: 'saved', storageRevision: 1 }
  );
  s.beginComposition();
  edit(s, 'candidate');
  await vi.advanceTimersByTimeAsync(500);
  expect(s.current.source).toBe('base');
  expect(a.status).toMatchObject({ kind: 'error', message: 'Quota exceeded' });
  s.endComposition();
  expect(s.current.source).toBe('candidate');
  fail = false;
  expect(await a.flush()).toBe(true);
  expect(a.status).toMatchObject({ kind: 'saved', revision: 1 });
  a.dispose();
});
test.each([
  ['a draft', (a: DraftAutosave) => a.flush()],
  ['a rename', (a: DraftAutosave) => a.updateMetadata({ title: 'Rename' })],
])('a conflict saving %s is reported, never claims saved and keeps both versions', async (_name, write) => {
  const s = new DocumentSession('mine');
  const stored: DraftRecord = {
    id: s.id, identity: s.identity, current: { source: 'theirs', revision: 8 }, title: 'Other window', fileType: 'text',
    favourite: true, localBaseline: null, lastOpened: 1, storageRevision: 4,
  };
  const a = new DraftAutosave(s, draft, async () => ({ kind: 'conflict', stored }));
  expect(await write(a)).toBe(false);
  expect(a.status).toMatchObject({ kind: 'conflict', stored });
  expect(s.current.source).toBe('mine');
  a.dispose();
});
test('metadata changes racing autosave drain after older writes without losing source, baseline or revision', async () => {
  const session = new DocumentSession('opened');
  const { pending, save } = heldWrites();
  const autosave = new DraftAutosave(session, { ...draft, title: 'Untitled file' }, save);
  const flush = autosave.flush();
  const baseline = { revision: 0, source: 'opened' };
  const metadata = autosave.updateMetadata({ title: 'Renamed', fileType: 'javascript', favourite: true, localBaseline: baseline });
  session.applyWriteSource('later typing', 'typing', session.bookmark);
  pending[0].done({ kind: 'saved', storageRevision: 1 });
  await Promise.resolve(); await Promise.resolve();
  expect(pending[1].expected).toBe(1);
  expect(pending[1].record).toMatchObject({ title: 'Renamed', fileType: 'javascript', favourite: true, localBaseline: baseline, current: { revision: 1, source: 'later typing' } });
  pending[1].done({ kind: 'saved', storageRevision: 2 });
  expect(await flush).toBe(true); expect(await metadata).toBe(true);
  expect(autosave.status).toEqual({ kind: 'saved', revision: 1 });
  const restored = autosave.updateMetadata({ favourite: false });
  pending[2].done({ kind: 'saved', storageRevision: 3 });
  expect(await restored).toBe(true);
  expect(autosave.metadata).toMatchObject({ localBaseline: baseline, favourite: false });
  autosave.dispose();
});
test('recovery preserves the stored content revision with a fresh undo history', async () => {
  const session = new DocumentSession('recovered', { revision: 7 });
  expect(session.current).toEqual({ source: 'recovered', revision: 7 });
  expect(session.undo()).toBe(false);
  edit(session, 'next');
  expect(session.current).toEqual({ source: 'next', revision: 8 });
});
test('a document keeps its id when its identity moves to a file', () => {
  const s = new DocumentSession('text', { id: 'doc-1', identity: { kind: 'local', id: 'doc-1' } });
  s.identity = { kind: 'source', sourceId: 'folder-1', path: 'notes/a.md' };
  expect(s.id).toBe('doc-1');
  expect(new DocumentSession('x', { identity: { kind: 'source', sourceId: 'f', path: 'a.md' } }).id).toMatch(/^[0-9a-f-]{36}$/);
});
test('save state says whether a file is saved, unsaved or not saved yet', () => {
  const current = { source: 'a', revision: 2 };
  expect(saveState({ kind: 'local', id: 'x' }, current, null)).toBe('Not saved yet');
  const identity = { kind: 'source', sourceId: 'f', path: 'a.md' } as const;
  expect(saveState(identity, current, { source: 'a', revision: 1, version: 'v' })).toBe('Saved');
  expect(saveState(identity, current, { source: 'b', revision: 1, version: 'v' })).toBe('Unsaved changes (kept in this app)');
});
const record = (id: string, storageRevision: number): DraftRecord => ({
  ...draft, id, identity: { kind: 'local', id }, current: { source: id, revision: 0 }, lastOpened: 1, storageRevision,
});
test('saveDraft refuses a write whose storage revision moved on, and reports the stored row', async () => {
  const { rows } = memoryStore(), stored = record('a', 2);
  rows('documents').set('a', stored);
  expect(await saveDraft({ ...record('a', 1), title: 'mine' }, 1)).toEqual({ kind: 'conflict', stored });
  expect(rows('documents').get('a')).toEqual(stored);
  expect(await saveDraft(record('a', 2), 2)).toEqual({ kind: 'saved', storageRevision: 3 });
  expect(await saveDraft(record('b', 0), 0)).toEqual({ kind: 'saved', storageRevision: 1 });
});
test('saveDraft on a removed draft says so', async () => {
  const { rows } = memoryStore();
  expect(await saveDraft(record('a', 1), 1))
    .toEqual({ kind: 'error', message: 'The stored draft was removed. Save a recovery copy.' });
  expect(rows('documents').size).toBe(0);
});
test('importDrafts never replaces a draft already on this device', async () => {
  const { rows } = memoryStore(), mine = { ...record('a', 5), title: 'mine' };
  rows('documents').set('a', mine);
  const backup = { format: 'wenpad-drafts', version: 1, exportedAt: '', drafts: [record('a', 1), record('b', 1)] };
  expect(await importDrafts(backup)).toEqual({ restored: 1, kept: 1 });
  expect(rows('documents').get('a')).toEqual(mine);
  expect(rows('documents').get('b')).toEqual(record('b', 1));
});
const at = (id: string, sourceId: string, path: string): DraftRecord =>
  ({ ...record(id, 1), identity: { kind: 'source', sourceId, path } });
test('deleteDraftsAt removes the drafts at and under a path, not a sibling with the same prefix', async () => {
  const { rows } = memoryStore();
  const drafts = [at('file', 'f', 'notes'), at('inside', 'f', 'notes/a.md'), at('deeper', 'f', 'notes/sub/b.md'),
    at('sibling', 'f', 'notes2/c.md'), at('elsewhere', 'g', 'notes/a.md'), record('local', 1)];
  for (const draft of drafts) rows('documents').set(draft.id, draft);
  await deleteDraftsAt('f', 'notes');
  expect([...rows('documents').keys()].sort()).toEqual(['elsewhere', 'local', 'sibling']);
});
test('a drafts backup restores every draft into an empty store', async () => {
  const { rows } = memoryStore(), drafts = [record('a', 3), { ...record('b', 1), title: 'b.md' }, at('c', 'f', 'notes/c.md')];
  for (const draft of drafts) rows('documents').set(draft.id, draft);
  const archive = await exportDraftsArchive();
  const fresh = memoryStore();
  expect(await importDrafts(await readBackup(new Blob([archive as BlobPart])))).toEqual({ restored: 3, kept: 0 });
  expect(Object.fromEntries(fresh.rows('documents'))).toEqual(Object.fromEntries(drafts.map(d => [d.id, d])));
});
test('backup entries with the same path are numbered', async () => {
  const { rows } = memoryStore();
  for (const [id, title] of [['one', 'a.md'], ['two', 'a.md'], ['three', 'A.md']])
    rows('documents').set(id, { ...record(id, 1), title });
  const files = unzipSync(await exportDraftsArchive());
  const text = (name: string) => new TextDecoder().decode(files[name]);
  expect(Object.keys(files).sort()).toEqual(['A (3).md', 'a (2).md', 'a.md', 'wenpad-drafts.json']);
  expect([text('a.md'), text('a (2).md'), text('A (3).md')]).toEqual(['one', 'two', 'three']);
});
