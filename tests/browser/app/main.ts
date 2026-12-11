import { start } from '../../../src/app';
import type { DirectoryHandle, FileHandle } from '../../../src/sources/handle';

const key = (path: string) => 'test-disk:' + path;
const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
const decode = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const offered: { name: string; bytes: Uint8Array }[] = [];
const writes: { name: string; bytes: Uint8Array }[] = [];
let cancelSave = false;

class TestFileHandle implements FileHandle {
  readonly kind = 'file';
  readonly name: string;
  constructor(readonly path: string) { this.name = path.slice(path.lastIndexOf('/') + 1); }
  async getFile() {
    const stored = localStorage.getItem(key(this.path));
    if (stored === null) throw new DOMException(`${this.name} is not on disk.`, 'NotFoundError');
    return new File([decode(stored) as BlobPart], this.name);
  }
  async createWritable() {
    let bytes = new Uint8Array();
    return {
      write: async (data: Blob) => { bytes = new Uint8Array(await data.arrayBuffer()); },
      close: async () => { localStorage.setItem(key(this.path), encode(bytes)); writes.push({ name: this.name, bytes }); },
      abort: async () => {},
    };
  }
  async move() { throw Error('Only a file in a folder moves.'); }
  async isSameEntry(other: unknown) { return other instanceof TestFileHandle && other.path === this.path; }
}
const testDisk = {
  offer(name: string, bytes: number[]) { offered.push({ name, bytes: Uint8Array.from(bytes) }); },
  cancelNextSave() { cancelSave = true; },
  writes,
};
const own = (name: string) => {
  const picker = (window as any)[name];
  return typeof picker === 'function' && !/\{\s*\[native code\]\s*\}/.test(String(picker));
};
const pickers = {
  showOpenFilePicker: async () => {
    const file = offered.shift();
    if (!file) throw new DOMException('No file was offered.', 'AbortError');
    const path = `/opened/${crypto.randomUUID()}/${file.name}`;
    localStorage.setItem(key(path), encode(file.bytes));
    return [new TestFileHandle(path)];
  },
  showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
    if (cancelSave) { cancelSave = false; throw new DOMException('Save was canceled.', 'AbortError'); }
    return new TestFileHandle(`/saved/${crypto.randomUUID()}/${suggestedName}`);
  },
  showDirectoryPicker: async (): Promise<DirectoryHandle> =>
    (await navigator.storage.getDirectory()).getDirectoryHandle('project', { create: true }) as Promise<unknown> as Promise<DirectoryHandle>,
};
Object.assign(window, { testDisk }, Object.fromEntries(Object.entries(pickers).filter(([name]) => !own(name))));
start({
  extensions: (window as any).testExtensions,
  revive: stored => (stored.kind === 'file' && 'path' in stored ? new TestFileHandle(stored.path as string) : stored),
});
