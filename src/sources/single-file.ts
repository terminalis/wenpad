import { disk, diskName, readVersioned } from './disk';
import type { FileSource } from './types';
/** One individually opened or saved file; `path` is its full path. */
export class SingleFileSource implements FileSource {
  readonly kind = 'file';
  readonly label: string;
  readonly path: string;
  constructor(readonly id: string, target: { path: string; name?: string }) {
    this.path = target.path;
    this.label = target.name ?? diskName(target.path);
  }
  read(_path?: string) { return readVersioned(this.path); }
  write(_path: string, bytes: Uint8Array, expected: string | null) {
    return disk.write(this.path, bytes, expected);
  }
}
