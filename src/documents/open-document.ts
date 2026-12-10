import { FolderSource } from '../sources/folder';
import { sourceFor } from '../sources/registry';
import type { DraftAutosave } from './drafts';
import type { FileType } from './file-types';
import { hasUnsavedChanges } from './save-state';
import type { DocumentSession } from './session';
import type { Mode, SavedBaseline } from './types';
export interface DiskText { source: string; version: string }
export interface OpenDocument {
  session: DocumentSession;
  autosave: DraftAutosave;
  readonly title: string;
  readonly fileType: FileType;
  readonly favourite: boolean;
  readonly localBaseline: SavedBaseline | null;
  mode: Mode;
  fileStatus: string;
  /** The revision the file status describes; the status footer drops it once the text changes. */
  fileStatusRevision?: number;
  scrollTop?: number;
  /** Disk contents found on reopening that differ from both the draft and its saved baseline. */
  diskChange?: DiskText;
}
/** Whether a file opened from a source has changes its file lacks. */
export const unsaved = ({ session, localBaseline }: OpenDocument) =>
  hasUnsavedChanges(session.identity, session.current, localBaseline);
/** An open file's folder, where WenPad can rename, move and delete files; null for a file opened on its own or only in
 * this app. */
export const folderOf = ({ session }: OpenDocument) => {
  const source = sourceFor(session.identity);
  return source instanceof FolderSource ? source : null;
};
/** An open file's path in its source; empty for a file only in this app. */
export const pathOf = ({ session: { identity } }: OpenDocument) => identity.kind === 'source' ? identity.path : '';
