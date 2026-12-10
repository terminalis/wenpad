// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import type { OpenDocument } from '../../src/documents/open-document';
import { addFolder } from '../../src/sources/registry';
import { DesktopDirectoryHandle } from '../../src/native/files';
import { useGit, type Git, type LogEntry } from '../../src/native/git';
import { openHistory } from '../../src/native/history';
import { buttonNamed, openDialog, useDom } from './stand-ins';

let doc: OpenDocument, outside: OpenDocument;
const entries = (count: number, from = 0): LogEntry[] =>
  Array.from({ length: count }, (_, i) => ({ id: `c${from + i}`, message: `Edit ${from + i}`, author: 'Ada', time: 1_700_000_000 }));
const log = vi.fn(async (_root: string, _path: string, _skip: number, _take: number): Promise<LogEntry[]> => []);
const show = vi.fn(async (_root: string, _commit: string, _path: string) => new TextEncoder().encode('# Then\n'));
const use = { compare: vi.fn(), restore: vi.fn() };

beforeEach(async () => {
  useDom();
  vi.clearAllMocks();
  const repository = await addFolder(new DesktopDirectoryHandle('/work'));
  const plain = await addFolder(new DesktopDirectoryHandle('/plain'));
  const file = (sourceId: string) => ({ session: { identity: { kind: 'source', sourceId, path: 'notes.md' } } }) as unknown as OpenDocument;
  doc = file(repository.id);
  outside = file(plain.id);
  useGit({
    repositories: async (folder: string) => (folder === '/work' ? [''] : []),
    log, show,
  } as unknown as Git);
});

test('a file outside a repository is left to Version history', async () => {
  expect(await openHistory(outside, use)).toBe(false);
  expect(openDialog()).toBeNull();
});

test('fifty commits offer older ones, and the next page skips those shown', async () => {
  log.mockResolvedValueOnce(entries(50)).mockResolvedValueOnce(entries(2, 50));
  expect(await openHistory(doc, use)).toBe(true);
  await vi.waitFor(() => expect(buttonNamed('Show older commits', openDialog()!)).toBeTruthy());
  expect(log).toHaveBeenLastCalledWith('/work', 'notes.md', 0, 50);
  buttonNamed('Show older commits', openDialog()!)!.click();
  await vi.waitFor(() => expect(openDialog()!.querySelectorAll('.version-list li')).toHaveLength(52));
  expect(log).toHaveBeenLastCalledWith('/work', 'notes.md', 50, 50);
  expect(buttonNamed('Show older commits', openDialog()!)).toBeUndefined();
});

test('Restore hands over the commit\'s text', async () => {
  log.mockResolvedValueOnce(entries(1));
  await openHistory(doc, use);
  await vi.waitFor(() => expect(buttonNamed('Restore', openDialog()!)).toBeTruthy());
  buttonNamed('Restore', openDialog()!)!.click();
  await vi.waitFor(() => expect(use.restore).toHaveBeenCalledWith('# Then\n'));
  expect(show).toHaveBeenCalledWith('/work', 'c0', 'notes.md');
});
