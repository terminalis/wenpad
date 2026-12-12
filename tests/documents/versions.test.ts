// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { clearVersionsAt, listVersions, moveVersions, recordVersion, versionKey, versionSource } from '../../src/documents/versions';
import { openVersionHistory } from '../../src/ui/version-history';
import { buttonNamed, openDialog, useDom } from '../native/stand-ins';
import { memoryStore } from '../store-stand-in';

beforeEach(() => { memoryStore(); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1000); });
afterEach(() => vi.useRealTimers());
/** Records `source` as saved, a second after the version before. */
const save = (key: string, source: string, version = source) => {
  vi.setSystemTime(Date.now() + 1000);
  return recordVersion(key, 'saved', source, version);
};
const a = versionKey('f', 'a.md');

test('recordVersion skips a version equal to the latest', async () => {
  await save(a, 'one');
  await save(a, 'one');
  expect(await listVersions(a)).toHaveLength(1);
  await save(a, 'two');
  await save(a, 'one');
  expect((await listVersions(a)).map(v => v.version)).toEqual(['one', 'two', 'one']);
});

test('listVersions is newest first and versionSource gives the text', async () => {
  await save(a, 'first', 'v1');
  await save(a, 'second', 'v2');
  await save(versionKey('f', 'b.md'), 'other', 'v3');
  const versions = await listVersions(a);
  expect(versions.map(v => v.version)).toEqual(['v2', 'v1']);
  expect(await Promise.all(versions.map(v => versionSource(v.id)))).toEqual(['second', 'first']);
});

test('moveVersions follows a rename', async () => {
  const b = versionKey('f', 'b.md');
  await save(a, 'one');
  await save(a, 'two');
  await moveVersions(a, b);
  expect(await listVersions(a)).toEqual([]);
  expect((await listVersions(b)).map(v => v.version)).toEqual(['two', 'one']);
});

test("clearVersionsAt clears a folder's files, not a sibling's", async () => {
  const keys = [versionKey('f', 'notes/a.md'), versionKey('f', 'notes/sub/b.md'), versionKey('f', 'notes2/c.md'),
    versionKey('g', 'notes/a.md')];
  for (const key of keys) await save(key, key);
  await clearVersionsAt('f', 'notes');
  expect(await Promise.all(keys.map(async key => (await listVersions(key)).length))).toEqual([0, 0, 1, 1]);
});

test('Restore in Version history hands the stored text to use.restore', async () => {
  useDom();
  await save(a, 'stored text');
  const use = { compare: vi.fn(), restore: vi.fn() };
  openVersionHistory(a, use);
  await vi.waitFor(() => expect(buttonNamed('Restore', openDialog()!)).toBeDefined());
  buttonNamed('Restore', openDialog()!)!.click();
  await vi.waitFor(() => expect(use.restore).toHaveBeenCalledWith('stored text'));
  expect(openDialog()).toBeNull();
  expect(use.compare).not.toHaveBeenCalled();
});
