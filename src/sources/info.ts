import type { Identity } from '../documents/types';
import type { SourceKind } from './types';
/** What the registry knows about a document's source; `open` is false when it could not be restored. */
export interface SourceInfo { kind: SourceKind; label: string; open: boolean }
export function locationText(identity: Identity, source: SourceInfo | undefined): string {
  if (identity.kind === 'local') return `Only in this app`;
  if (!source) return `Only in this app`;
  if (!source.open) return source.kind === 'folder' ? `Folder unavailable: ${source.label} › ${identity.path}` : `Only in this app (from ${source.label})`;
  // Its name is already shown beside this, and extensions.diskPath says where it is.
  return source.kind === 'file' ? 'Opened on its own' : `${source.label} › ${identity.path}`;
}
/** Home's line under a recent file's name: its folder and subfolders, since the name is already shown. A file in no
 * folder WenPad knows has none; File details says where it is. */
export function recentFolder(identity: Identity, source: SourceInfo | undefined): string {
  if (identity.kind !== 'source' || source?.kind !== 'folder') return '';
  return [source.label, ...identity.path.split('/').slice(0, -1)].join(' › ');
}
