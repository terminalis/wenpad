import type { ExportType } from './file-types';
import { encodeSource } from '../editor/source-projection';
import { pickSaveLocation } from '../sources/pickers';
import { writeHandle } from '../sources/handle';
/** Exports a copy to a place the person picks.
 * The save picker opens at once, within the click; `contents` runs after it and returns null to cancel.
 * Resolves true once the copy is written. */
export async function exportFile(name: string, type: ExportType, contents: () => Promise<string | Uint8Array | null>) {
  const picker = pickSaveLocation(name, type);
  const data = await contents();
  const handle = await picker;
  if (data === null || !handle) return false;
  await writeHandle(handle, typeof data === 'string' ? encodeSource(data) : data, null);
  return true;
}
