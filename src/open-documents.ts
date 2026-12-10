import { DraftAutosave, type DraftRecord } from './documents/drafts';
import { fileTypeForName, otherTs, type FileType } from './documents/file-types';
import type { DiskText, OpenDocument } from './documents/open-document';
import { DocumentSession } from './documents/session';
import { decodeSource } from './editor/source-projection';
import { basename, suffixed } from './sources/paths';
import { isAt } from './sources/registry';
import type { FileSource } from './sources/types';
/** Every open document, by id. */
export const documents = new Map<string, OpenDocument>();
/** A new draft, only in this app. */
export function newDraft(
  { source = '', title = 'Untitled file', fileType = 'markdown' as FileType } = {}
): DraftRecord {
  const id = crypto.randomUUID();
  return { id, identity: { kind: 'local', id }, current: { source, revision: 0 }, title, fileType,
    favourite: false, localBaseline: null, lastOpened: Date.now(), storageRevision: 0 };
}
/** A copy of the document, only in this app, titled "name (suffix).ext". */
export function copyOf(doc: OpenDocument, suffix: string) {
  return newDraft({ source: doc.session.current.source, title: suffixed(doc.title, suffix), fileType: doc.fileType });
}
export function retain(record: DraftRecord) {
  const existing = documents.get(record.id);
  if (existing) return existing;
  const session = new DocumentSession(record.current.source, {
    id: record.id,
    identity: record.identity,
    revision: record.current.revision,
  });
  const doc: OpenDocument = {
    session,
    autosave: new DraftAutosave(session, record),
    get title() { return this.autosave.metadata.title; },
    get fileType() { return this.autosave.metadata.fileType; },
    get favourite() { return this.autosave.metadata.favourite; },
    get localBaseline() { return this.autosave.metadata.localBaseline; },
    mode: 'markdown',
    fileStatus: '',
    diskChange: undefined,
  };
  documents.set(session.id, doc);
  return doc;
}
/** The open document for the file at `path`. */
export const openAt = (sourceId: string, path: string): OpenDocument | undefined =>
  [...documents.values()].find(doc => isAt(doc.session.identity, sourceId, path));
/** Points an open document at its file's new place; its title follows the file name. */
export function relocate(doc: OpenDocument, sourceId: string, path: string): Promise<boolean> {
  doc.session.identity = { kind: 'source', sourceId, path };
  // A save report names the old file.
  doc.fileStatus = '';
  return doc.autosave.updateMetadata({ title: basename(path), fileType: fileTypeForName(path) });
}
/** Store every open document's draft. Resolves true when all of them are stored. */
export async function flushAll() {
  const saved = await Promise.all([...documents.values()].map(doc => doc.autosave.flush()));
  return saved.every(Boolean);
}
export async function readDisk(source: FileSource, path: string): Promise<DiskText> {
  const read = await source.read(path), name = basename(path);
  let text: string | null = null;
  try { text = decodeSource(read.bytes); } catch {}
  const other = otherTs(name, text);
  if (other) throw Error(`${name} is ${other}, not TypeScript, so WenPad can't open it.`);
  if (text === null) throw Error(`${name} is not a UTF-8 text file, so WenPad can't open it.`);
  return { source: text, version: read.version };
}
/** Takes the file on disk as the saved version; `replace` also puts its text in the document. */
export async function adopt(doc: OpenDocument, disk: DiskText, replace: boolean) {
  if (replace) doc.session.applyWriteSource(disk.source, 'replace', doc.session.bookmark);
  const { source, version } = disk, { revision } = doc.session.current;
  await doc.autosave.updateMetadata({ localBaseline: { source, revision, version } });
}
/** A draft without unsaved changes follows the disk quietly (undoable); an edited one gets the banner. */
export async function reconcile(doc: OpenDocument, disk: DiskText) {
  doc.diskChange = undefined;
  if (doc.localBaseline?.version === disk.version) return;
  if (doc.localBaseline?.source === doc.session.current.source) await adopt(doc, disk, true);
  else doc.diskChange = disk;
}
