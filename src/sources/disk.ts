// The writer's files on disk, by full path: the desktop app's file commands (src-tauri/src/main.rs), typed, with a
// stand-in for tests. Commands that fail reject with a message; a dialog the writer closes gives null.
import { invoke } from '@tauri-apps/api/core';
import { fileDescriptor, fileName, type ExportType } from '../documents/file-types';
import type { WriteResult } from './types';
import { blobVersion } from './version';

export interface Entry { name: string; directory: boolean }
export interface Disk {
  openFile(): Promise<string | null>;
  chooseFolder(options?: { title?: string; start?: string }): Promise<string | null>;
  /** The file is there, empty if it is new, once this resolves. */
  saveAs(name: string, filters: { name: string; extensions: string[] }[]): Promise<string | null>;
  read(path: string): Promise<Uint8Array>;
  /** Writes when the file still has the `expected` version; null creates or replaces it. */
  write(path: string, bytes: Uint8Array, expected: string | null): Promise<WriteResult>;
  /** A folder's entries, less `.git`, with a link to a folder listed as a folder. */
  list(path: string): Promise<Entry[]>;
  kind(path: string): Promise<'file' | 'directory' | null>;
  mkdir(path: string): Promise<void>;
  /** Replaces anything already at `to`. */
  move(from: string, to: string): Promise<void>;
  /** Removes a file, or a folder with everything in it. */
  remove(path: string): Promise<void>;
  /** Opens the file in the system's app for it. */
  openExternally(path: string): Promise<void>;
}
const tauri: Disk = {
  openFile: () => invoke('files_open_file'),
  chooseFolder: (options = {}) => invoke('files_choose_folder', options),
  saveAs: (name, filters) => invoke('files_save_as', { name, filters }),
  read: async path => new Uint8Array(await invoke<ArrayBuffer>('files_read', { path })),
  // The bytes go as the request's body; headers carry only ASCII, so the path and version are URI-encoded.
  write: (path, bytes, expected) => invoke('files_write', bytes, { headers: {
    path: encodeURIComponent(path), ...(expected === null ? {} : { expected: encodeURIComponent(expected) }),
  } }),
  list: path => invoke('files_list', { path }),
  kind: path => invoke('files_kind', { path }),
  mkdir: path => invoke('files_mkdir', { path }),
  move: (from, to) => invoke('files_move', { from, to }),
  remove: path => invoke('files_remove', { path }),
  openExternally: path => invoke('files_open_externally', { path }),
};
export let disk: Disk = tauri;
export const useDisk = (stand: Disk) => { disk = stand; };

const separator = (root: string) => (root.includes('\\') ? '\\' : '/');
/** A path inside `root`, given with `/`, written with the separator the system gave `root`. */
export function diskJoin(root: string, relative: string) {
  if (!relative) return root;
  const between = separator(root);
  return root.replace(/[\\/]$/, '') + between + relative.split('/').join(between);
}
/** `path`'s place inside `root`, with `/`, or null when it lies outside. */
export function within(root: string, path: string) {
  const prefix = root.replace(/[\\/]$/, '') + separator(root);
  return path.startsWith(prefix) ? path.slice(prefix.length).split(/[\\/]/).join('/') : null;
}
/** A path's last part. A drive or `/` has none, so it is named by its path. */
export const diskName = (path: string) =>
  path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1) || path;
/** Where to save a file of this type, picked in the system's dialog; null when the writer cancels. */
export function saveLocation(name: string, type: ExportType) {
  const descriptor = fileDescriptor(type);
  const filters = descriptor
    ? [{ name: descriptor.label, extensions: descriptor.extensions.map(extension => extension.slice(1)) }] : [];
  return disk.saveAs(fileName(name, type), filters);
}
/** A file's bytes and their version. */
export async function readVersioned(path: string) {
  const bytes = await disk.read(path);
  return { bytes, version: await blobVersion(bytes) };
}
