// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { openFolderPath } from '../../src/app';
import { openClone } from '../../src/native/clone';
import type { Cloned, Listed } from '../../src/native/github';
import { memoryDisk } from '../disk-stand-in';
import { memoryStore } from '../store-stand-in';
import { buttonNamed, field, noticeText, octocat, openDialog, useDom, useGitHubStand } from './stand-ins';

vi.mock('../../src/app', () => ({ openFolderPath: vi.fn(async () => {}) }));
let stand: ReturnType<typeof memoryDisk>, state: ReturnType<typeof memoryStore>;
beforeEach(() => {
  useDom();
  vi.mocked(openFolderPath).mockClear();
  stand = memoryDisk({}, '/work');
  state = memoryStore();
});

const repository = (n: number): Listed =>
  ({ fullName: `octocat/notes-${n}`, cloneUrl: `https://github.com/octocat/notes-${n}.git`, private: n === 100 });
const area = () => openDialog()!.querySelector('.clone-repositories')!;

test("signed in, the area has the list's height while loading, and every page is listed, filtered and fills the address", async () => {
  let release = () => {};
  const pages = [Array.from({ length: 100 }, (_, n) => repository(n + 1)), [repository(101)]];
  const github = useGitHubStand({
    account: vi.fn(async () => octocat),
    repositories: vi.fn(async (page: number) => {
      if (page === 1) await new Promise<void>(resolve => { release = resolve; });
      return pages[page - 1];
    }),
  });
  openClone();
  await vi.waitFor(() => expect(area().textContent).toBe('Loading your repositories…'));
  expect(area().classList.contains('listing')).toBe(true);
  release();
  await vi.waitFor(() => expect(openDialog()!.querySelectorAll('.clone-list li')).toHaveLength(101));
  expect(github.repositories).toHaveBeenCalledTimes(2);
  const filter = field('Your repositories');
  filter.value = 'notes-10';
  filter.dispatchEvent(new Event('input'));
  expect([...openDialog()!.querySelectorAll('.clone-list button')].map(b => b.textContent))
    .toEqual(['octocat/notes-10', 'octocat/notes-100 (private)', 'octocat/notes-101']);
  buttonNamed('octocat/notes-101', openDialog()!)!.click();
  expect(field('Repository address').value).toBe('https://github.com/octocat/notes-101.git');
  expect(document.activeElement).toBe(buttonNamed('Clone…', openDialog()!));
});

test("an address that isn't https:// is refused before the picker; Clone… picks the folder, clones and opens it", async () => {
  const github = useGitHubStand({
    clone: vi.fn(async (_url: string, _folder: string, progress: (step: { phase: 'receiving'; done: number; total: number }) => void) => {
      progress({ phase: 'receiving', done: 5, total: 10 });
      return { folder: '/work/notes', filtered: ['big.bin'] };
    }),
  });
  stand.offer('/work');
  openClone();
  field('Repository address').value = 'git@github.com:owner/notes.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(openDialog()!.textContent).toContain('copy the HTTPS address from the Code button'));
  expect(stand.disk.chooseFolder).not.toHaveBeenCalled();
  field('Repository address').value = 'https://github.com/owner/notes.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(openFolderPath).toHaveBeenCalled());
  expect(stand.disk.chooseFolder).toHaveBeenCalledWith({ title: 'Clone into', start: undefined });
  expect(github.clone).toHaveBeenLastCalledWith('https://github.com/owner/notes.git', '/work', expect.any(Function));
  expect(openFolderPath).toHaveBeenCalledWith('/work/notes');
  expect(openDialog()).toBeNull();
  expect(noticeText()).toContain('big.bin');
});

test('a cancelled picker clones nothing, and the next Clone… starts where the last clone went', async () => {
  const github = useGitHubStand();
  stand.offer(null, '/work', '/work');
  openClone();
  field('Repository address').value = 'https://github.com/owner/notes.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(stand.disk.chooseFolder).toHaveBeenCalledTimes(1));
  await new Promise(resolve => setTimeout(resolve));
  expect(github.clone).not.toHaveBeenCalled();
  expect(buttonNamed('Clone…', openDialog()!)!.disabled).toBe(false);
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(openFolderPath).toHaveBeenCalled());
  expect(state.rows('preferences').get('device')).toEqual({ cloneFolder: '/work' });
  openClone();
  field('Repository address').value = 'https://github.com/owner/other.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(stand.disk.chooseFolder).toHaveBeenCalledTimes(3));
  expect(stand.disk.chooseFolder).toHaveBeenLastCalledWith({ title: 'Clone into', start: '/work' });
});

test('a failed read of the saved clone folder says so and starts nothing', async () => {
  const github = useGitHubStand();
  state.store.get = async () => { throw 'The state folder could not be read.'; };
  openClone();
  field('Repository address').value = 'https://github.com/owner/notes.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(openDialog()!.textContent).toContain('The state folder could not be read.'));
  expect(stand.disk.chooseFolder).not.toHaveBeenCalled();
  expect(github.clone).not.toHaveBeenCalled();
  expect(buttonNamed('Clone…', openDialog()!)!.disabled).toBe(false);
});

test('Cancel during a clone stops it', async () => {
  let finish = (_cloned: Cloned) => {};
  const github = useGitHubStand({ clone: vi.fn(() => new Promise<Cloned>(resolve => { finish = resolve; })) });
  stand.offer('/work');
  openClone();
  field('Repository address').value = 'https://github.com/owner/notes.git';
  buttonNamed('Clone…', openDialog()!)!.click();
  await vi.waitFor(() => expect(github.clone).toHaveBeenCalled());
  buttonNamed('Cancel', openDialog()!)!.click();
  expect(github.cancelClone).toHaveBeenCalled();
  finish({ folder: '/work/notes', filtered: ['big.bin'] });
  await new Promise(resolve => setTimeout(resolve));
  expect(openFolderPath).not.toHaveBeenCalled();
  expect(noticeText()).toBe('');
});
