// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { unsaved, type OpenDocument } from '../src/documents/open-document';
import { extend } from '../src/extensions';
import { newDraft, retain } from '../src/open-documents';
import { createSaving } from '../src/saving';
import type { Workspace } from '../src/screens/workspace';
import type { Disk } from '../src/sources/disk';
import { addFolder } from '../src/sources/registry';
import { blobVersion } from '../src/sources/version';
import { memoryDisk } from './disk-stand-in';
import { buttonNamed, openDialog, useDom } from './native/stand-ins';
import { memoryStore } from './store-stand-in';

let files: ReturnType<typeof memoryDisk>, sourceId: string, settles: boolean;
const opened: OpenDocument[] = [];
beforeEach(async () => {
  useDom();
  memoryStore();
  extend({});
  files = memoryDisk({ 'a.md': 'old' });
  sourceId = (await addFolder('C:\\project')).id;
  settles = true;
});
afterEach(() => { for (const doc of opened.splice(0)) doc.autosave.dispose(); });

/** a.md opened when the disk held 'old', its text now `text`. */
async function openFile(text = 'mine') {
  const version = await blobVersion(new TextEncoder().encode('old'));
  const doc = retain({ ...newDraft({ source: text, title: 'a.md' }),
    identity: { kind: 'source', sourceId, path: 'a.md' }, localBaseline: { source: 'old', revision: 0, version } });
  opened.push(doc);
  return doc;
}
/** Saving with `doc` on screen; `settle` answers as the test set `settles`. */
function savingOf(doc: OpenDocument) {
  const workspace = { document: doc, fileStatus: vi.fn(), controller: { setComparison: vi.fn() } };
  const saving = createSaving({
    workspace: () => workspace as unknown as Workspace, settle: async () => settles, rebuild: async () => {},
  });
  return { ...saving, workspace };
}
/** Holds the disk's writes until `release`; `written` counts those started. */
function holdWrites() {
  const write = files.disk.write;
  let release!: () => void, written = 0;
  const gate = new Promise<void>(done => { release = done; });
  files.disk.write = async (...args: Parameters<Disk['write']>) => { written++; await gate; return write(...args); };
  return { release, written: () => written };
}
const edit = (doc: OpenDocument, text: string) => doc.session.applyWriteSource(text, 'typing', doc.session.bookmark);

test('an edit made while a save is in flight stays unsaved, and the baseline is what was written', async () => {
  const doc = await openFile('first'), { writeFile } = savingOf(doc), held = holdWrites();
  const saving = writeFile(doc, false);
  await vi.waitFor(() => expect(held.written()).toBe(1));
  edit(doc, 'second');
  held.release();
  expect(await saving).toBe(true);
  expect(files.text('a.md')).toBe('first');
  expect(doc.localBaseline).toMatchObject({ source: 'first', version: await blobVersion(new TextEncoder().encode('first')) });
  expect(doc.session.current.source).toBe('second');
  expect(unsaved(doc)).toBe(true);
  expect(doc.fileStatus).toBe('Later edits are not saved yet.');
});

test('a cancelled Save as leaves no baseline and keeps the text', async () => {
  const doc = retain(newDraft({ source: 'only here', title: 'notes.md' }));
  opened.push(doc);
  const { writeFile } = savingOf(doc);
  files.offer(null);
  expect(await writeFile(doc, true)).toBe(false);
  expect(doc.localBaseline).toBeNull();
  expect(doc.session.identity.kind).toBe('local');
  expect(doc.session.current.source).toBe('only here');
  expect(doc.fileStatus).toBe('Save canceled. Your changes are still kept in this app.');
});

test('Save writes nothing while text is being composed', async () => {
  const doc = await openFile(), { writeFile } = savingOf(doc), held = holdWrites();
  settles = false;
  expect(await writeFile(doc, false)).toBe(false);
  expect(held.written()).toBe(0);
  expect(files.text('a.md')).toBe('old');
  expect(doc.localBaseline?.source).toBe('old');
});

test("the disk-conflict dialog's Overwrite, Use disk version and Cancel each do what they say", async () => {
  /** a.md, edited to 'mine' while the disk changed to 'theirs', and the dialog its save raised. */
  const conflict = async () => {
    files.put('a.md', 'old');
    const doc = await openFile(), saving = savingOf(doc);
    files.put('a.md', 'theirs');
    expect(await saving.writeFile(doc, false)).toBe(false);
    expect(openDialog()?.querySelector('h2')?.textContent).toBe('File changed on disk');
    return { doc, saving, dialog: openDialog()! };
  };
  const theirs = await blobVersion(new TextEncoder().encode('theirs'));

  let { doc, saving, dialog } = await conflict();
  buttonNamed('Cancel', dialog)!.click();
  expect(openDialog()).toBeNull();
  expect(files.text('a.md')).toBe('theirs');
  expect(doc.session.current.source).toBe('mine');
  expect(doc.localBaseline?.source).toBe('old');

  ({ doc, saving, dialog } = await conflict());
  buttonNamed('Use disk version', dialog)!.click();
  expect(openDialog()).toBeNull();
  await vi.waitFor(() => expect(doc.localBaseline).toMatchObject({ source: 'theirs', version: theirs }));
  expect(doc.session.current.source).toBe('theirs');
  expect(files.text('a.md')).toBe('theirs');

  ({ doc, saving, dialog } = await conflict());
  buttonNamed('Overwrite', dialog)!.click();
  expect(openDialog()).toBeNull();
  expect(await saving.underWay()).toBe(true);
  expect(files.text('a.md')).toBe('mine');
  expect(doc.localBaseline).toMatchObject({ source: 'mine', version: await blobVersion(new TextEncoder().encode('mine')) });
});

test('a failed save says why and leaves the disk as it was', async () => {
  const doc = await openFile(), { writeFile, workspace } = savingOf(doc);
  files.disk.write = () => Promise.reject('The disk is full.');
  expect(await writeFile(doc, false)).toBe(false);
  expect(doc.fileStatus).toBe('The disk is full.');
  expect(workspace.fileStatus).toHaveBeenCalledWith('The disk is full.');
  expect(files.text('a.md')).toBe('old');
  expect(doc.localBaseline?.source).toBe('old');
  expect(unsaved(doc)).toBe(true);
});

test('a second Save while one is under way joins it rather than writing twice', async () => {
  const doc = await openFile(), { saveFile, underWay } = savingOf(doc), held = holdWrites();
  saveFile(false);
  const first = underWay();
  await vi.waitFor(() => expect(held.written()).toBe(1));
  saveFile(false);
  expect(underWay()).toBe(first);
  held.release();
  expect(await first).toBe(true);
  expect(held.written()).toBe(1);
  expect(underWay()).toBeUndefined();
  expect(files.text('a.md')).toBe('mine');
});
