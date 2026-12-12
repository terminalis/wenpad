import { vi } from 'vitest';
import { useDisk, type Disk } from '../src/sources/disk';
import { blobVersion } from '../src/sources/version';

/** A pretend disk holding `files` under `root`, installed as the disk. Windows separators show they're kept. Like
 * the Rust side, it rejects with a message string, lists a link to a folder as a folder, and skips `.git`; its
 * dialogs answer with what `offer` gave them, in turn, and cancel once those run out. */
export function memoryDisk(files: Record<string, string>, root = 'C:\\project') {
  const separator = root.includes('\\') ? '\\' : '/';
  const nodes = new Map<string, Uint8Array | 'directory'>([[root, 'directory']]), answers: (string | null)[] = [];
  // Not `instanceof Uint8Array`: under jsdom, encoded text comes from another realm's Uint8Array.
  const isFile = (node: Uint8Array | 'directory' | undefined): node is Uint8Array => node !== undefined && node !== 'directory';
  const at = (path: string) => [root, ...path.split('/')].join(separator);
  const parent = (path: string) => path.slice(0, path.lastIndexOf(separator));
  const put = (path: string, text: string) => {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) nodes.set(at(parts.slice(0, i).join('/')), 'directory');
    nodes.set(at(path), new TextEncoder().encode(text));
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  const refused = (path: string) => Promise.reject(`WenPad can't reach ${path}.`);
  const inside = (path: string) => [...nodes.keys()].filter(key => key.startsWith(path + separator));
  const answer = async () => answers.shift() ?? null;
  const disk: Disk = {
    openFile: vi.fn(answer),
    chooseFolder: vi.fn(answer),
    saveAs: vi.fn(async () => {
      const path = await answer();
      if (path && !nodes.has(path)) nodes.set(path, new Uint8Array());
      return path;
    }),
    read: async path => { const node = nodes.get(path); return isFile(node) ? node : refused(path); },
    write: async (path, bytes, expected) => {
      if (expected !== null) {
        const node = nodes.get(path);
        if (!isFile(node)) return refused(path);
        const version = await blobVersion(node);
        if (version !== expected) return { kind: 'conflict', version };
      } else if (nodes.get(parent(path)) !== 'directory') return refused(path);
      nodes.set(path, bytes);
      return { kind: 'written', version: await blobVersion(bytes) };
    },
    list: async path => nodes.get(path) !== 'directory' ? refused(path) : inside(path)
      .filter(key => !key.slice(path.length + 1).includes(separator))
      .map(key => ({ name: key.slice(path.length + 1), directory: nodes.get(key) === 'directory' }))
      .filter(entry => entry.name !== '.git'),
    kind: async path => { const node = nodes.get(path); return node === undefined ? null : node === 'directory' ? 'directory' : 'file'; },
    mkdir: async path => {
      if (nodes.has(path) || nodes.get(parent(path)) !== 'directory') return refused(path);
      nodes.set(path, 'directory');
    },
    move: async (from, to) => {
      if (!nodes.has(from)) return refused(from);
      for (const key of [from, ...inside(from)]) {
        const node = nodes.get(key)!;
        nodes.delete(key);
        nodes.set(to + key.slice(from.length), node);
      }
    },
    remove: async path => {
      if (!nodes.has(path)) return refused(path);
      for (const key of [path, ...inside(path)]) nodes.delete(key);
    },
    openExternally: vi.fn(async () => {}),
  };
  useDisk(disk);
  const text = (path: string) => { const node = nodes.get(at(path)); return isFile(node) ? new TextDecoder().decode(node) : undefined; };
  const kind = (path: string) => { const node = nodes.get(at(path)); return node === undefined ? undefined : node === 'directory' ? 'directory' as const : 'file' as const; };
  return { disk, put, text, kind, offer: (...given: (string | null)[]) => { answers.push(...given); } };
}
