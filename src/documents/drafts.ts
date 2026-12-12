import { fileName, fileTypeForName, type FileType } from './file-types';
import { store, updateRows } from './store';
import { encodeSource } from '../editor/source-projection';
import { basename, join, suffixed } from '../sources/paths';
import { isAt, sourceInfo } from '../sources/registry';
import type { DocumentSession } from './session';
import type { Identity, SavedBaseline, SourceVersion } from './types';
import { signal } from '../signal';
interface DraftMetadata {
  title: string;
  fileType: FileType;
  favourite: boolean;
  localBaseline: SavedBaseline | null;
}
export interface DraftRecord extends DraftMetadata {
  id: string;
  identity: Identity;
  current: SourceVersion;
  lastOpened: number;
  storageRevision: number;
}
export type DraftSummary = Pick<
  DraftRecord,
  'id' | 'identity' | 'title' | 'lastOpened' | 'fileType' | 'favourite'
> & { previewSource?: string; unsaved: boolean };
export type DraftWrite =
  | { kind: 'saved'; storageRevision: number }
  | { kind: 'conflict'; stored: DraftRecord }
  | { kind: 'error'; message: string };
const message = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : 'Local storage is unavailable.';
export async function loadDraft(id: string): Promise<DraftRecord | null> {
  return (await store.get<DraftRecord>('documents', id)) ?? null;
}
export async function listRecent(): Promise<DraftSummary[]> {
  const rows = await store.all<DraftRecord>('documents');
  return rows
    .sort((a, b) => b.lastOpened - a.lastOpened)
    .map(({ id, identity, title, lastOpened, fileType, favourite, current, localBaseline }) => ({
      fileType, favourite,
      // Home only needs a bounded excerpt of visible favourites, not every file body.
      previewSource: favourite ? current.source.slice(0, 2000) : undefined,
      id, identity, title, lastOpened,
      unsaved: identity.kind === 'local' || current.source !== localBaseline?.source,
    }));
}
export async function findDraft(sourceId: string, path: string): Promise<DraftRecord | null> {
  const rows = await store.all<DraftRecord>('documents');
  return rows.find(row => isAt(row.identity, sourceId, path)) ?? null;
}
export async function deleteDraft(id: string): Promise<void> {
  await store.change([{ store: 'documents', key: id, value: null }]);
}
/** Point a stored draft that is not open at its file's new path, in another source when `toSourceId` says so;
 * its title follows the file name. */
export function moveDraft(sourceId: string, from: string, to: string, toSourceId = sourceId): Promise<void> {
  return updateRows<DraftRecord>('documents', row => isAt(row.identity, sourceId, from) ? {
    ...row, identity: { kind: 'source', sourceId: toSourceId, path: to }, title: basename(to),
    fileType: fileTypeForName(to), storageRevision: row.storageRevision + 1,
  } : undefined);
}
/** Change a stored draft that no open document holds: its name and type, or whether it is a favourite. */
export async function updateDraft(id: string, patch: Partial<Pick<DraftRecord, 'title' | 'fileType' | 'favourite'>>) {
  const row = await store.get<DraftRecord>('documents', id);
  if (!row) return;
  const { storageRevision } = row;
  await store.change([{ store: 'documents', key: id, value: { ...row, ...patch, storageRevision: storageRevision + 1 } }],
    { store: 'documents', key: id, field: 'storageRevision', value: storageRevision });
}
/** Delete the drafts of a deleted file, or of every file under a deleted folder. */
export function deleteDraftsAt(sourceId: string, path: string): Promise<void> {
  return updateRows<DraftRecord>('documents', row => isAt(row.identity, sourceId, path) ? null : undefined);
}
/** Store the draft if the stored copy is still at `expectedStorageRevision`. */
export async function saveDraft(record: DraftRecord, expectedStorageRevision: number): Promise<DraftWrite> {
  try {
    const storageRevision = expectedStorageRevision + 1;
    if (await store.change([{ store: 'documents', key: record.id, value: { ...record, storageRevision } }], {
      store: 'documents', key: record.id, field: 'storageRevision',
      value: expectedStorageRevision === 0 ? null : expectedStorageRevision,
    })) return { kind: 'saved', storageRevision };
    const stored = await store.get<DraftRecord>('documents', record.id);
    return stored
      ? { kind: 'conflict', stored }
      : { kind: 'error', message: 'The stored draft was removed. Save a recovery copy.' };
  } catch (error) {
    return { kind: 'error', message: message(error) };
  }
}
interface DraftBackup { format: 'wenpad-drafts'; version: 1; exportedAt: string; drafts: DraftRecord[] }
async function exportDrafts(): Promise<DraftBackup> {
  const drafts = await store.all<DraftRecord>('documents');
  return { format: 'wenpad-drafts', version: 1, exportedAt: new Date().toISOString(), drafts };
}
const listFile = 'wenpad-drafts.json', notBackup = 'This file is not a WenPad drafts backup.';
export async function exportDraftsArchive(): Promise<Uint8Array> {
  const { zipSync, strToU8 } = await import('fflate');
  const backup = await exportDrafts();
  const files: Record<string, Uint8Array> = { [listFile]: strToU8(JSON.stringify(backup, null, 2)) };
  const taken = new Set([listFile]);
  for (const draft of backup.drafts) {
    const { identity } = draft, info = identity.kind === 'source' ? sourceInfo(identity.sourceId) : undefined;
    const path = identity.kind === 'local' ? fileName(draft.title, draft.fileType)
      : info && info.kind !== 'file' ? join(info.label, identity.path) : identity.path;
    let name = path;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = suffixed(path, String(n));
    taken.add(name.toLowerCase());
    files[name] = encodeSource(draft.current.source);
  }
  return zipSync(files);
}
export async function readBackup(file: Blob): Promise<unknown> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const text = bytes[0] === 0x50 && bytes[1] === 0x4b
    ? import('fflate').then(({ unzipSync, strFromU8 }) =>
      strFromU8(unzipSync(bytes, { filter: entry => entry.name === listFile })[listFile]))
    : Promise.resolve(new TextDecoder().decode(bytes));
  try { return JSON.parse(await text); } catch { throw Error(notBackup); }
}
function isBackup(value: unknown): value is DraftBackup {
  const backup = value as DraftBackup;
  return !!backup && backup.format === 'wenpad-drafts' && backup.version === 1 && Array.isArray(backup.drafts) &&
    backup.drafts.every(d => !!d && typeof d.id === 'string' && typeof d.title === 'string' && typeof d.current?.source === 'string' &&
      typeof d.current.revision === 'number' && typeof d.lastOpened === 'number' && typeof d.storageRevision === 'number' && !!d.identity);
}
/** Add backed-up drafts that are not on this device; an existing draft with the same id is never replaced. */
export async function importDrafts(value: unknown): Promise<{ restored: number; kept: number }> {
  if (!isBackup(value)) throw Error(notBackup);
  let restored = 0, kept = 0;
  for (const draft of value.drafts) {
    if (await store.change([{ store: 'documents', key: draft.id, value: draft }],
      { store: 'documents', key: draft.id, field: 'id', value: null })) restored++;
    else kept++;
  }
  return { restored, kept };
}
export type DraftStatus =
  | { kind: 'pending' }
  | { kind: 'saving'; revision: number }
  | { kind: 'saved'; revision: number }
  | Exclude<DraftWrite, { kind: 'saved' }>;
/** Own one instance per open session. Different tabs/instances are guarded by storage CAS. */
export class DraftAutosave {
  status: DraftStatus = { kind: 'pending' };
  private storageRevision: number;
  private acknowledged?: SourceVersion;
  private metadataVersion = 0;
  private acknowledgedMetadata = -1;
  private metadataValue: DraftMetadata;
  get metadata(): Readonly<DraftMetadata> { return this.metadataValue; }
  /** Metadata and source share one serialized CAS writer, including in-flight changes. */
  updateMetadata(patch: Partial<DraftMetadata>): Promise<boolean> {
    this.metadataValue = { ...this.metadataValue, ...patch };
    this.metadataVersion++;
    if (this.status.kind !== 'conflict' && this.status.kind !== 'error') this.update({ kind: 'pending' });
    return this.flush();
  }
  private running?: Promise<boolean>;
  private idle?: ReturnType<typeof setTimeout>;
  private maximum?: ReturnType<typeof setTimeout>;
  private unsubscribe: () => void;
  private changed = signal<DraftStatus>();
  private disposed = false;
  readonly lastOpened = Date.now();
  constructor(
    readonly session: DocumentSession,
    record: DraftMetadata & Pick<DraftRecord, 'storageRevision'>,
    private save: typeof saveDraft = saveDraft
  ) {
    const { title, fileType, favourite, localBaseline } = record;
    this.metadataValue = { title, fileType, favourite, localBaseline };
    this.storageRevision = record.storageRevision;
    this.unsubscribe = session.subscribe(() => {
      if (this.status.kind !== 'conflict' && this.status.kind !== 'error')
        this.update({ kind: 'pending' });
      this.schedule();
    });
    this.schedule(); // Initial imports/new documents need recovery even before their first edit.
  }
  /** Calls the listener with the status now and after every change. */
  subscribe(listener: (status: DraftStatus) => void) {
    const off = this.changed.on(listener);
    listener(this.status);
    return off;
  }
  private update(status: DraftStatus) {
    this.status = status;
    this.changed.emit(status);
  }
  private schedule() {
    if (this.disposed || this.status.kind === 'error' || this.status.kind === 'conflict')
      return;
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.flush(), 500);
    this.maximum ??= setTimeout(() => void this.flush(), 2000);
  }
  private clearTimers() {
    clearTimeout(this.idle);
    clearTimeout(this.maximum);
    this.idle = this.maximum = undefined;
  }
  flush(): Promise<boolean> {
    this.clearTimers();
    if (this.running) return this.running;
    this.running = this.drain().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }
  private async drain(): Promise<boolean> {
    do {
      const current = { ...this.session.current };
      const metadataVersion = this.metadataVersion;
      const metadata = this.metadata;
      if (
        this.acknowledged?.revision === current.revision &&
        this.acknowledged.source === current.source &&
        this.acknowledgedMetadata === metadataVersion
      ) {
        this.update({ kind: 'saved', revision: current.revision });
        return true;
      }
      this.update({ kind: 'saving', revision: current.revision });
      let result: DraftWrite;
      try {
        result = await this.save(
          {
            ...metadata,
            id: this.session.id,
            identity: this.session.identity,
            current,
            lastOpened: this.lastOpened,
            storageRevision: this.storageRevision,
          },
          this.storageRevision
        );
      } catch (error) {
        result = { kind: 'error', message: message(error) };
      }
      if (result.kind !== 'saved') {
        this.clearTimers();
        this.update(result);
        return false;
      }
      this.storageRevision = result.storageRevision;
      this.acknowledged = current;
      this.acknowledgedMetadata = metadataVersion;
      // Re-read accepted source after completion: a revision captured earlier cannot save later typing.
    } while (!this.disposed);
    return false;
  }
  /** Call only after a successful navigation flush; failures keep this session alive. */
  dispose() {
    this.disposed = true;
    this.clearTimers();
    this.unsubscribe();
    this.changed.clear();
  }
}
