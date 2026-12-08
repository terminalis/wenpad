import { permission, readHandle, writeHandle, type FileHandle } from './handle';
import type { FileSource } from './types';
/** One individually opened or saved file. */
export class SingleFileSource implements FileSource {
  readonly kind = 'file';
  readonly writable = true;
  readonly label: string;
  constructor(readonly id: string, private readonly target: { handle: FileHandle; name?: string }) {
    this.label = target.name ?? target.handle.name ?? 'Untitled file';
  }
  get handle() { return this.target.handle; }
  async list(_directory?: string) { return [{ path: this.label, kind: 'file' as const }]; }
  async permission(ask: boolean) { return permission(this.target.handle, ask); }
  async read(_path?: string) { return readHandle(this.target.handle); }
  async write(_path: string, bytes: Uint8Array, expected: string | null) {
    return writeHandle(this.target.handle, bytes, expected);
  }
}
