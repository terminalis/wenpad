import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { $, browser, expect } from '@wdio/globals';
import { launcher } from '@wdio/tauri-service';
import { app, service } from './wdio.conf';

/** The folder the app keeps its state in and reads its dialog answers from. */
export const data = process.env.WENPAD_E2E_DATA!;

/** A new folder with these files in it, by path within the folder: text, or bytes. */
export async function folder(files: Record<string, string | number[]>) {
  const root = mkdtempSync(join(tmpdir(), 'wenpad-folder-'));
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : Buffer.from(content));
  }
  return root;
}

/** A new folder with these files committed in a git repository, through the system's git. */
export async function repository(files: Record<string, string | number[]>) {
  const root = await folder(files);
  git(root, 'init');
  git(root, 'config', 'user.name', 'WenPad Tests');
  git(root, 'config', 'user.email', 'tests@wenpad.invalid');
  git(root, 'add', '-A');
  git(root, 'commit', '-m', 'Initial commit');
  return root;
}

/** Runs git in a folder and returns what it prints. */
export const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' });

/** Answers the next file dialogs in turn: a path picks it, null cancels. */
export function offer(...answers: (string | null)[]) {
  writeFileSync(join(data, 'dialogs.json'), JSON.stringify(answers));
}

/** Starts the app's page again with no state and no dialog answers, and collects the page's errors from now on. */
export async function reset() {
  // The page saves its drafts as it unloads, so the state goes once a new page has loaded.
  await browser.refresh();
  await ready();
  rmSync(join(data, 'state'), { recursive: true, force: true });
  rmSync(join(data, 'dialogs.json'), { force: true });
  await browser.refresh();
  await ready();
  await collectErrors();
}

const collectErrors = () => browser.execute(() => {
  const errors: string[] = [];
  (window as any).pageErrors = errors;
  addEventListener('error', event => errors.push(event.message));
  addEventListener('unhandledrejection', event => errors.push(String(event.reason?.message ?? event.reason)));
});

/** Uncaught errors and unhandled rejections in the page since reset() or restart(); expect none at the end of a
 * test. */
export const pageErrors = () => browser.execute(() => (window as any).pageErrors as string[]);

const ready = () => browser.waitUntil(
  () => browser.execute(() => !!document.getElementById('app') && !document.getElementById('app')!.inert),
  { timeoutMsg: '#app never became interactive' });

export const onDisk = (path: string) => readFileSync(path, 'utf8');

let relaunched: launcher | undefined, restarting: (() => Promise<void>) | undefined, overwritten = false;
/** Quits the app by closing its window, as a person does, and starts it again with the same state folder.
 * The test's session ends first and a second session closes the window, so no session is left in the app that quit;
 * the next session starts in the new app. When the test's last session ends, the new app stops, and the runner starts
 * its own again for the next spec. */
export async function restart() {
  const server = `http://${browser.options.hostname}:${browser.options.port}`;
  const second = await fetch(`${server}/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capabilities: {} }),
  }).then(response => response.json()).then(({ value }) => value.sessionId as string);
  restarting = async () => {
    await fetch(`${server}/session/${second}/window`, { method: 'DELETE' });
    while (await fetch(`${server}/status`).then(() => true, () => false)) await setTimeout(100);
    const capabilities = structuredClone(app);
    relaunched = new launcher(service, capabilities, {});
    await relaunched.onPrepare({}, [capabilities]);
  };
  if (!overwritten) {
    overwritten = true;
    (browser.overwriteCommand as (name: string, run: (end: (...args: unknown[]) => Promise<unknown>,
      ...args: unknown[]) => Promise<unknown>) => void)('deleteSession', async (end, ...args) => {
      await end(...args);
      const run = restarting;
      restarting = undefined;
      if (run) return run();
      await relaunched?.onComplete();
      relaunched = undefined;
    });
  }
  await browser.reloadSession();
  await browser.tauri.switchWindow('main');
  await ready();
  await collectErrors();
}

/** Every row of one of the app's state stores. */
export async function rows<T>(store: string): Promise<T[]> {
  const directory = join(data, 'state', store);
  let names: string[];
  try { names = readdirSync(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  return names.filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(join(directory, name), 'utf8')) as T);
}

const named = (text: string) => `button=${text}`;
const labelled = (label: string) => `[aria-label="${label}"]`;

/** Goes to Home, from its link in the document's header, and waits until New file and Open file can be used. */
export async function home() {
  if (!(await browser.execute(() => location.hash === '#/home'))) await $('#workspace-header a.brand').click();
  await ready();
  await expect($(named('New file'))).toBeEnabled();
  await expect($(named('Open file'))).toBeEnabled();
}

/** Opens a folder through Home's Open folder, and returns its path. */
export async function openFolder(root: string) {
  offer(root);
  await home();
  await $(named('Open folder')).click();
  return root;
}

/** Opens a new file with this text or these bytes through Home's Open file, and returns its path. */
export async function openFile(name: string, content: string | number[]) {
  const path = join(await folder({ [name]: content }), name);
  offer(path);
  await home();
  await $(named('Open file')).click();
  await expect($('#document-title')).toHaveText(name);
  return path;
}

export const palette = () => $(`dialog${labelled('Search commands and settings')}`);

/** Runs a command from command search (Ctrl+Shift+P). */
export async function command(label: string) {
  await browser.keys(['Control', 'Shift', 'p']);
  const search = palette().$('input[type=search]');
  await expect(search).toBeFocused();
  await search.setValue(label);
  await palette().$(`button${labelled(label)}`).click();
}
