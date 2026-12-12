import type { ExportType } from './file-types';
import { encodeSource } from '../editor/source-projection';
import { disk, saveLocation } from '../sources/disk';
/** Exports a copy to a place the person picks.
 * The save dialog opens at once, within the click; `contents` runs after it and returns null to cancel.
 * Resolves true once the copy is written. */
export async function exportFile(name: string, type: ExportType, contents: () => Promise<string | Uint8Array | null>) {
  const location = saveLocation(name, type);
  const data = await contents();
  const path = await location;
  if (data === null || !path) return false;
  await disk.write(path, typeof data === 'string' ? encodeSource(data) : data, null);
  return true;
}
