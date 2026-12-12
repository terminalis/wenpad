// Where the writer's files are on disk, for File details and Home.
import type { Identity } from '../documents/types';
import { diskJoin } from '../sources/disk';
import { FolderSource } from '../sources/folder';
import { rememberedFiles, sourceFor } from '../sources/registry';
import { SingleFileSource } from '../sources/single-file';

/** A file's full path on disk: its folder's path joined with its path in the folder, with the folder's own
 * separator, or the path of a file opened on its own. */
export function diskPath(identity: Identity) {
  if (identity.kind !== 'source') return null;
  const source = sourceFor(identity);
  if (source instanceof FolderSource) return diskJoin(source.root, identity.path);
  return source instanceof SingleFileSource ? source.path : null;
}
/** Home's line under a file opened on its own: the folder holding `path`, from the user folder `home` when it is
 * inside it (the user folder's own name when directly in it), else from the drive or root, with › between folders. */
export function folderLine(home: string, path: string) {
  const parts = (text: string) => text.split(/[\\/]+/).filter(Boolean);
  // Windows paths, with a drive letter, ignore case.
  const fold = (part: string) => (/^[a-z]:/i.test(path) ? part.toLowerCase() : part);
  const folder = parts(path).slice(0, -1), user = parts(home);
  const inHome = user.length > 0 && user.every((part, i) => fold(part) === fold(folder[i] ?? ''));
  const shown = inHome ? folder.slice(user.length) : folder;
  return (shown.length ? shown : folder.slice(-1)).join(' › ');
}
/** The folder line of a remembered file opened on its own, or nothing for any other file. */
export function fileFolder(home: string, identity: Identity) {
  const path = identity.kind === 'source'
    ? rememberedFiles().find(row => row.id === identity.sourceId)?.locator : undefined;
  return path ? folderLine(home, path) : '';
}
