import { change, getAll } from '../documents/database';
import type { Identity } from '../documents/types';
import { FolderSource } from './folder';
import type { SourceInfo } from './info';
import { isWithin } from './paths';
import { SingleFileSource } from './single-file';
import type { FileSource, SourceKind } from './types';
/** A source as remembered across reloads. `locator` is the full path that reopens it; `hidden` takes a folder off
 * Home's list until it is opened again. */
interface SourceRecord { id: string; kind: SourceKind; label: string; locator: string | null; lastOpened: number; hidden?: boolean }
const records = new Map<string, SourceRecord>();
const open = new Map<string, FileSource>();
export async function loadSources() {
  for (const row of await getAll<SourceRecord>('sources')) records.set(row.id, row);
}
export const recentFolders = () =>
  [...records.values()].filter(row => row.kind === 'folder' && row.locator).sort((a, b) => b.lastOpened - a.lastOpened);
/** The folders Home lists: the three opened most recently, less any taken off it since they were last opened. */
export const homeFolders = () => recentFolders().filter(row => !row.hidden).slice(0, 3);
/** Takes a folder off Home's list. WenPad still remembers it, so its files stay in Recently worked on. */
export async function hideFolder(id: string) {
  const row = records.get(id);
  if (!row) return;
  const hidden = { ...row, hidden: true };
  records.set(id, hidden);
  // Best effort, as remember: kept for this session if IndexedDB can't store it.
  try { await change(['sources'], tx => tx.objectStore('sources').put(hidden)); } catch {}
}
/** The files opened on their own, with the full path that reopens each. */
export const rememberedFiles = () =>
  [...records.values()].filter(row => row.kind === 'file' && row.locator)
    .map(({ id, label, locator }) => ({ id, label, locator: locator! }));
export function sourceInfo(id: string): SourceInfo | undefined {
  const row = records.get(id);
  // A remembered path can be restored, so the source counts as open before the editor restores it.
  return row && { kind: row.kind, label: row.label, open: open.has(id) || !!row.locator };
}
/** True when the document is the file at `path`, or inside the folder at `path`. */
export function isAt(identity: Identity, sourceId: string, path: string): boolean {
  return identity.kind === 'source' && identity.sourceId === sourceId && isWithin(identity.path, path);
}
export function sourceFor(identity: Identity): FileSource | undefined {
  return identity.kind === 'source' ? open.get(identity.sourceId) : undefined;
}
export function sourceInfoFor(identity: Identity): SourceInfo | undefined {
  return identity.kind === 'source' ? sourceInfo(identity.sourceId) : undefined;
}
async function remember(source: FileSource, locator: SourceRecord['locator']) {
  const row = { id: source.id, kind: source.kind, label: source.label, locator, lastOpened: Date.now() };
  records.set(row.id, row);
  open.set(source.id, source);
  // Best effort: a source IndexedDB can't store still works for this session.
  try { await change(['sources'], tx => tx.objectStore('sources').put(row)); } catch {}
}
const existing = (kind: SourceKind, path: string) =>
  [...records.values()].find(row => row.kind === kind && row.locator === path)?.id;
export async function addFolder(path: string) {
  const source = new FolderSource(existing('folder', path) ?? crypto.randomUUID(), path);
  await remember(source, path);
  return source;
}
export async function addFile(target: { path: string }) {
  const source = new SingleFileSource(existing('file', target.path) ?? crypto.randomUUID(), target);
  await remember(source, target.path);
  return source;
}
/** Recreate a remembered source from its path. Undefined when it cannot be restored. */
export async function restoreSource(id: string): Promise<FileSource | undefined> {
  if (open.has(id)) return open.get(id);
  const row = records.get(id);
  if (!row?.locator) return undefined;
  const source = row.kind === 'folder'
    ? new FolderSource(id, row.locator)
    : new SingleFileSource(id, { path: row.locator, name: row.label });
  open.set(id, source);
  return source;
}
/** The remembered folder that holds the file, and the file's path in it. */
export function folderHolding(file: string): { source: FolderSource; path: string } | null {
  for (const row of recentFolders()) {
    const live = open.get(row.id);
    const source = live instanceof FolderSource ? live : new FolderSource(row.id, row.locator!);
    const path = source.locate(file);
    if (path === null) continue;
    open.set(source.id, source);
    return { source, path };
  }
  return null;
}
