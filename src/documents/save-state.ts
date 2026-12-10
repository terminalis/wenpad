import type { Identity, SavedBaseline, SourceVersion } from './types';
import type { SourceInfo } from '../sources/info';
/** Status wording for a draft that differs from its file on disk. */
const UNSAVED = `Unsaved changes (kept in this app)`;
/** Whether a file's text differs from the file it came from, whatever the status says; a file only in this app has none. */
export function hasUnsavedChanges(identity: Identity, current: SourceVersion, baseline: SavedBaseline | null): boolean {
  return identity.kind === 'source' && baseline?.source !== current.source;
}
export function saveState(identity: Identity, current: SourceVersion, baseline: SavedBaseline | null, source: SourceInfo | undefined): string {
  if (identity.kind === 'local') return 'Not saved yet';
  return hasUnsavedChanges(identity, current, baseline) ? UNSAVED : 'Saved';
}
