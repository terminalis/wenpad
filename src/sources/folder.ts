import { disk, diskJoin, diskName, readVersioned, within } from './disk';
import { dirname, basename, join } from './paths';
import { sortEntries, type FileSource, type TreeEntry } from './types';
/** A folder picked with Open folder; `root` is its full path. */
export class FolderSource implements FileSource {
  readonly kind = 'folder';
  constructor(readonly id: string, readonly root: string) {}
  get label() { return diskName(this.root); }
  private at(path: string) { return diskJoin(this.root, path); }
  /** The file or folder beside `path` with the same name, ignoring case as Windows and macOS do,
   * other than `self`. */
  private async existing(path: string, self?: string) {
    const name = basename(path).toLowerCase(), entries = await this.list(dirname(path));
    return entries.find(entry => entry.path !== self && basename(entry.path).toLowerCase() === name);
  }
  async list(directory: string): Promise<TreeEntry[]> {
    const entries = await disk.list(this.at(directory));
    return sortEntries(entries.map(entry =>
      ({ path: join(directory, entry.name), kind: entry.directory ? 'directory' : 'file' })));
  }
  /** Whether `directory` holds a folder named .git, which `list` leaves out. */
  async hasHistory(directory: string) {
    return (await disk.kind(this.at(join(directory, '.git')))) === 'directory';
  }
  read(path: string) { return readVersioned(this.at(path)); }
  write(path: string, bytes: Uint8Array, expected: string | null) {
    return disk.write(this.at(path), bytes, expected);
  }
  /** `existing` is the file or folder already using the name, whose letter case may differ. */
  async create(path: string, bytes: Uint8Array) {
    const existing = await this.existing(path);
    if (existing) return { kind: 'exists', existing } as const;
    const written = await disk.write(this.at(path), bytes, null);
    return { kind: 'created', version: written.version } as const;
  }
  async createFolder(path: string) {
    if (await this.existing(path)) return 'exists' as const;
    await disk.mkdir(this.at(path));
    return 'created' as const;
  }
  /** Renames or moves a file (never a folder) within the folder. */
  async move(from: string, to: string) {
    if (await this.existing(to, from)) return 'exists' as const;
    await disk.move(this.at(from), this.at(to));
    return 'moved' as const;
  }
  /** Deletes a file, or a folder and all it holds: permanently, not to the Recycle Bin. */
  async remove(path: string) {
    await disk.remove(this.at(path));
  }
  /** The path of a file inside this folder, from its full path, or null when it lies outside. */
  locate(path: string) {
    return within(this.root, path);
  }
}
