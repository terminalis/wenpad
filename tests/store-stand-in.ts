import { isDeepStrictEqual } from 'node:util';
import { useStore, type Store, type StoreName } from '../src/documents/store';

/** A pretend state store, installed as the store. Like the Rust side, rows go through JSON, and a change applies
 * only when its expectation holds: the row's field equals the value, a missing row or field reading as null. */
export function memoryStore() {
  const stores = new Map<StoreName, Map<string, unknown>>();
  const rows = (name: StoreName) => stores.get(name) ?? stores.set(name, new Map()).get(name)!;
  const copy = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T;
  const store: Store = {
    get: async <T>(name: StoreName, key: string) => rows(name).has(key) ? copy<T>(rows(name).get(key)) : undefined,
    all: async <T>(name: StoreName) => [...rows(name).values()].map(row => copy<T>(row)),
    change: async (changes, expect) => {
      if (expect) {
        const row = rows(expect.store).get(expect.key) as Record<string, unknown> | undefined;
        if (!isDeepStrictEqual(row?.[expect.field] ?? null, expect.value)) return false;
      }
      for (const { store: name, key, value } of changes)
        if (value === null) rows(name).delete(key);
        else rows(name).set(key, copy(value));
      return true;
    },
  };
  useStore(store);
  return { store, rows };
}
