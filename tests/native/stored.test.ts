// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { stored } from '../../src/native/stored';

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

test('a stored value is kept under its key', () => {
  const clone = stored('wenpad-clone-folder');
  expect(clone.get()).toBeNull();
  clone.set('/work');
  expect(clone.get()).toBe('/work');
  expect(localStorage.getItem('wenpad-clone-folder')).toBe('/work');
});

test('when storage is unavailable, reading gives null and writing does nothing', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  const clone = stored('wenpad-clone-folder');
  expect(() => clone.set('/work')).not.toThrow();
  expect(clone.get()).toBeNull();
});
