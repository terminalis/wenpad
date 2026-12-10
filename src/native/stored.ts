/** A value kept in localStorage under `key`; reading gives null and writing does nothing when storage is unavailable. */
export function stored(key: string) {
  return {
    get(): string | null { try { return localStorage.getItem(key); } catch { return null; } },
    set(value: string) { try { localStorage.setItem(key, value); } catch {} },
  };
}
