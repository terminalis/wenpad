import { fileDescriptor, fileName, type ExportType } from '../documents/file-types';
import type { DirectoryHandle, FileHandle } from './handle';
type Pickers = {
  showDirectoryPicker(options?: { mode?: 'readwrite' }): Promise<DirectoryHandle>;
  showOpenFilePicker(): Promise<FileHandle[]>;
  showSaveFilePicker(options: unknown): Promise<FileHandle>;
};
const pickers = () => window as unknown as Pickers;
/** What the picker returns, or null when the person cancels it. Opens the picker synchronously. */
async function pick<T>(open: () => Promise<T>): Promise<T | null> {
  try {
    return await open();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
}
export async function chooseFile(): Promise<FileHandle | null> {
  return (await pick(() => pickers().showOpenFilePicker()))?.[0] ?? null;
}
export function chooseFolder(): Promise<DirectoryHandle | null> {
  return pick(() => pickers().showDirectoryPicker({ mode: 'readwrite' }));
}
/** Call directly from the click handler, before other asynchronous work. */
export function pickSaveLocation(name: string, type: ExportType): Promise<FileHandle | null> {
  const descriptor = fileDescriptor(type);
  const types = descriptor
    ? [{ description: descriptor.label, accept: { [descriptor.mime]: [...descriptor.extensions] } }]
    : undefined;
  const options = { suggestedName: fileName(name, type), ...(types ? { types } : {}) };
  return pick(() => pickers().showSaveFilePicker(options));
}
