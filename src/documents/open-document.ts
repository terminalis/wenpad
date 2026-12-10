import type { DraftAutosave } from './drafts';
import type { FileType } from './file-types';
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
