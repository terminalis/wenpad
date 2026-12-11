// What the desktop page's tests share: the modal dialogs and notice host jsdom lacks, and stand-ins for git and GitHub.
import { vi } from 'vitest';
import type { OpenDocument } from '../../src/documents/open-document';
import { useGit, type Git } from '../../src/native/git';
import { useGitHub, type Account, type GitHub } from '../../src/native/github';

export const octocat: Account = { login: 'octocat', avatar: 'https://avatars.githubusercontent.com/u/583231', scopes: ['repo'] };

/** Opens and closes dialogs as an attribute, gives notices their host and the clipboard a stand-in. */
export function useDom() {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); };
  document.body.innerHTML = '<div id="notice"></div>';
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => {}) }, configurable: true });
}
export const openDialog = () => document.querySelector<HTMLDialogElement>('dialog[open]');
/** The button with this text, tooltip or name, inside `within`. Icon buttons carry their name as a tooltip too, and
 * jsdom doesn't turn an `ariaLabel` set as a property into the attribute. */
export const buttonNamed = (name: string, within: ParentNode = document) =>
  [...within.querySelectorAll<HTMLButtonElement>('button')]
    .find(button => button.textContent === name || button.title === name || button.getAttribute('aria-label') === name);
/** The input of the open dialog whose label starts with this text. */
export const field = (label: string) =>
  [...openDialog()!.querySelectorAll('label')].find(item => item.textContent?.startsWith(label))!.querySelector('input')!;
export const noticeText = () => document.querySelector('#notice span')?.textContent ?? '';

/** The Folder panel as an open folder leaves it, on the page. */
export function folderPanel() {
  const panel = document.createElement('aside');
  panel.innerHTML = '<div class="folder-header"><h2>Current Folder</h2></div>';
  document.body.append(panel);
  return panel;
}

/** An open document of a source, changed from `before` to `after`. */
export const openDocument = (sourceId: string, path: string, before = 'old', after = 'new') => ({
  title: path, session: { id: path, identity: { kind: 'source', sourceId, path }, current: { source: after, revision: 1 } },
  localBaseline: { source: before, revision: 0 },
}) as unknown as OpenDocument;

/** Git whose only repository is the folder /work, committing whatever it is given, until a test says otherwise. */
export const useGitStand = (overrides: Partial<Git> = {}) => useGit({
  repositories: async folder => (folder === '/work' ? [''] : []),
  commit: async () => ({ kind: 'committed', hooks: false, leftOut: [] }),
  ...overrides,
} as Git);

/** GitHub signed out, with nothing to fetch, until a test says otherwise. */
export function useGitHubStand(overrides: Partial<GitHub> = {}) {
  const stand: GitHub = {
    deviceCode: vi.fn(async () => ({ userCode: 'WDJB-MJHT', verificationUri: 'https://github.com/login/device', expiresIn: 900 })),
    deviceWait: vi.fn(async () => ({ kind: 'cancelled' as const })),
    cancelSignIn: vi.fn(async () => {}),
    account: vi.fn(async () => null),
    signOut: vi.fn(async () => {}),
    repositories: vi.fn(async () => []),
    clone: vi.fn(async () => ({ folder: '/work/notes', filtered: [] })),
    cancelClone: vi.fn(async () => {}),
    remote: vi.fn(async () => ({ remotes: true, url: 'https://github.com/owner/notes.git', github: true, unsent: [] as string[] })),
    fetch: vi.fn(async () => ({ kind: 'upToDate' as const, fetched: 'abc123' })),
    sync: vi.fn(async () => ({ kind: 'done' as const, pushed: false, published: false, hooks: false })),
    publish: vi.fn(async () => ({ kind: 'done' as const, pushed: true, published: true, hooks: false })),
    publishable: vi.fn(async () => {}),
    ...overrides,
  };
  useGitHub(stand);
  return stand;
}
