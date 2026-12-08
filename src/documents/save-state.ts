import type { Identity, SavedBaseline, SourceVersion } from './types';
import type { SourceKind } from '../sources/types';
/** What the registry knows about a document's source; `open` is false when it could not be restored. */
export interface SourceInfo { kind: SourceKind; label: string; open: boolean }
/** Status wording for a draft that differs from its file on disk. */
const UNSAVED = `Unsaved changes (kept in this app)`;
/** Whether a file's text differs from the file it came from, whatever the status says; a browser-only file has none. */
export function hasUnsavedChanges(identity: Identity, current: SourceVersion, baseline: SavedBaseline | null): boolean {
  return identity.kind === 'source' && baseline?.source !== current.source;
}
export function saveState(identity: Identity, current: SourceVersion, baseline: SavedBaseline | null, source: SourceInfo | undefined): string {
  if (identity.kind === 'local') return 'Not saved yet';
  return hasUnsavedChanges(identity, current, baseline) ? UNSAVED : 'Saved';
}
export function locationText(identity: Identity, source: SourceInfo | undefined): string {
  if (identity.kind === 'local') return `Only in this app`;
  if (!source) return `Only in this app`;
  if (!source.open) return source.kind === 'folder' ? `Folder unavailable: ${source.label} › ${identity.path}` : `Only in this app (from ${source.label})`;
  // Browsers never reveal a single file's folder, and its name is already shown beside this.
  return source.kind === 'file' ? 'Opened on its own' : `${source.label} › ${identity.path}`;
}
/** Home's line under a recent file's name: its folder and subfolders, since the name is already shown. A file in no
 * folder WenPad knows has none; File details says where it is. */
export function recentFolder(identity: Identity, source: SourceInfo | undefined): string {
  if (identity.kind !== 'source' || source?.kind !== 'folder') return '';
  return [source.label, ...identity.path.split('/').slice(0, -1)].join(' › ');
}
