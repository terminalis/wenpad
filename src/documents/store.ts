// The page's saved state: rows the desktop app keeps as files (src-tauri/src/state.rs), typed, with a stand-in for
// tests. Commands that fail reject with a message.
import { invoke } from '@tauri-apps/api/core';

export type StoreName = 'documents' | 'preferences' | 'sources' | 'versions' | 'version-bodies';
/** Sets the row at `key` to `value`; null deletes it. */
export type Change = { store: StoreName; key: string; value: unknown | null };
/** Holds when the row's `field` equals `value`; null when there is no row or no field. */
export type Expect = { store: StoreName; key: string; field: string; value: unknown | null };
export interface Store {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  all<T>(store: StoreName): Promise<T[]>;
  /** Applies the changes together, unless `expect` fails first; false then, with nothing written. */
  change(changes: Change[], expect?: Expect): Promise<boolean>;
}
const tauri: Store = {
  get: async <T>(name: StoreName, key: string) =>
    (await invoke<T | null>('state_get', { store: name, key })) ?? undefined,
  all: name => invoke('state_all', { store: name }),
  change: (changes, expect) => invoke('state_change', { changes, expect: expect ?? null }),
};
export let store: Store = tauri;
export const useStore = (stand: Store) => { store = stand; };

/** Goes through every row of a store and applies the outcome in one change: a row `update` returns replaces that
 * one, null deletes it and undefined leaves it. */
export async function updateRows<T extends { id: string }>(name: StoreName, update: (row: T) => T | null | undefined) {
  const changes: Change[] = [];
  for (const row of await store.all<T>(name)) {
    const next = update(row);
    if (next !== undefined) changes.push({ store: name, key: row.id, value: next });
  }
  if (changes.length) await store.change(changes);
}
