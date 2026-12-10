export type Mode = 'preview' | 'markdown' | 'diff';
export type Theme = 'light' | 'dark' | 'system';
type Revision = number;
export type Identity =
  | { kind: 'local'; id: string }
  | { kind: 'source'; sourceId: string; path: string };
export type SourceEdit = { from: number; to: number; insert: string };
export type Bookmark = {
  mode: Mode;
  anchor: number;
  head: number;
  sourceAnchor: number;
  scrollTop: number;
};
export type EditKind = 'typing' | 'delete' | 'composition' | 'paste' | 'command' | 'replace';
export type Snapshot = { source: string; selection: Bookmark };
export type SourceVersion = { revision: Revision; source: string };
/** The file on disk as of the last open or save; `version` is its Git blob SHA. */
export type SavedBaseline = SourceVersion & { version?: string };
export type SyntaxIssue = { from: number; to: number; reason: string };
