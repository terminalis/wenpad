import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { $, browser, expect } from '@wdio/globals';
import { launcher } from '@wdio/tauri-service';
import { app, service } from './wdio.conf';

/** The folder the app keeps its state in and reads its dialog answers from. */
export const data = process.env.WENPAD_E2E_DATA!;

/** A new folder with these files in it, by path within the folder: text, or bytes. It is made in the test data
 * folder, which goes when the run ends. */
export async function folder(files: Record<string, string | number[]>) {
  const root = mkdtempSync(join(data, 'folder-'));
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

/** Runs git in a folder and returns what it prints. git's user-wide settings are the app's, in the test data folder,
 * and the machine's are left out, so the runner's own, such as signing every commit, don't reach the tests. */
export const git = (root: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, GIT_CONFIG_GLOBAL: join(data, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
  });

/** Answers the next file dialogs in turn: a path picks it, null cancels. */
export function offer(...answers: (string | null)[]) {
  writeFileSync(join(data, 'dialogs.json'), JSON.stringify(answers));
}

/** Starts the app's page again with no state, no dialog answers and nothing opened, and collects the page's errors
 * from now on. */
export async function reset() {
  // The page saves its drafts as it unloads, so the state goes once a new page has loaded.
  await browser.refresh();
  await ready();
  rmSync(join(data, 'state'), { recursive: true, force: true });
  rmSync(join(data, 'dialogs.json'), { force: true });
  rmSync(join(data, 'opened.json'), { force: true });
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

// A page restoring a 1 MiB draft, as Preview's test leaves, takes as long as opening the file.
const ready = () => browser.waitUntil(
  () => browser.execute(() => !!document.getElementById('app') && !document.getElementById('app')!.inert),
  { timeout: 30000, timeoutMsg: '#app never became interactive' });

export const onDisk = (path: string) => readFileSync(path, 'utf8');

/** The URLs and paths the app handed to the system's browser, mail app or file app since reset(), which the test
 * app notes instead of opening. */
export function opened(): string[] {
  try { return JSON.parse(readFileSync(join(data, 'opened.json'), 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
}

let relaunched: launcher | undefined, restarting: (() => Promise<void>) | undefined, overwritten = false;
/** Quits the app by closing its window, as a person does, and starts it again with the same state folder, handing it
 * these files as the system's "Open with" does. The test's session ends first and a second session closes the window,
 * so no session is left in the app that quit; the next session starts in the new app. When the test's last session
 * ends, the new app stops, and the runner starts its own again for the next spec. */
export async function restart(...files: string[]) {
  const server = `http://${browser.options.hostname}:${browser.options.port}`;
  const second = await fetch(`${server}/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ capabilities: {} }),
  }).then(response => response.json()).then(({ value }) => value.sessionId as string);
  restarting = async () => {
    await fetch(`${server}/session/${second}/window`, { method: 'DELETE' });
    while (await fetch(`${server}/status`).then(() => true, () => false)) await setTimeout(100);
    const capabilities = { ...structuredClone(app), 'wdio:tauriServiceOptions': { appArgs: files } };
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

// The clipboard through the system's own tools. Windows' runs in a single-threaded apartment, as its clipboard needs,
// and stops at the first error; the text travels as base64, which the console's code page can't change.
const powershell = (script: string) => execFileSync('powershell',
  ['-NoProfile', '-NonInteractive', '-Sta', '-Command',
    `$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.Windows.Forms; ${script}`],
  { encoding: 'utf8' });
const formatted = 'The clipboard holds formatted content; copy plain text or clear it before running the Paste test.';
const notUtf8 = 'The clipboard holds text that is not offered as UTF-8; copy other text or clear it before running the '
  + 'Paste test.';
// The formats that keep what the test writes out of Windows' clipboard history and off its cloud clipboard.
const unrecorded = "'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard'";

/** The text on the system clipboard; '' when it is empty. Anything besides plain text is refused before the test
 * writes, as only plain text can be put back. */
function readClipboard() {
  if (process.platform === 'win32')
    return Buffer.from(powershell('$clipboard = [Windows.Forms.Clipboard]::GetDataObject(); '
      + `$plain = 'UnicodeText', 'Text', 'OEMText', 'Locale', 'System.String', ${unrecorded}; `
      + 'if ($clipboard -and ($clipboard.GetFormats() | Where-Object { $plain -notcontains $_ })) '
      + `{ throw '${formatted}' } `
      + 'if ([Windows.Forms.Clipboard]::ContainsText()) { '
      + '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())) }').trim(),
    'base64').toString('utf8');
  const xclip = (target: string) =>
    execFileSync('xclip', ['-selection', 'clipboard', '-t', target, '-o'], { encoding: 'utf8', stdio: 'pipe' });
  let targets: string[];
  try { targets = xclip('TARGETS').split('\n').filter(Boolean); }
  catch (error) {
    // xclip's answer when nothing owns the clipboard.
    if (/target TARGETS not available/.test(String((error as { stderr?: string }).stderr))) return '';
    throw error;
  }
  const plain = ['TARGETS', 'TIMESTAMP', 'MULTIPLE', 'SAVE_TARGETS', 'UTF8_STRING', 'STRING', 'TEXT', 'COMPOUND_TEXT'];
  if (targets.some(target => !plain.includes(target) && !target.startsWith('text/plain'))) throw new Error(formatted);
  if (!targets.length) return '';
  if (!targets.includes('UTF8_STRING')) throw new Error(notUtf8);
  return xclip('UTF8_STRING');
}

/** Puts text on the system clipboard; '' empties it. */
function writeClipboard(text: string) {
  if (process.platform === 'win32')
    powershell('$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('
      + `'${Buffer.from(text).toString('base64')}')); `
      + 'if ($text) { $data = New-Object Windows.Forms.DataObject; $data.SetText($text); '
      + `foreach ($format in ${unrecorded}) `
      + '{ $data.SetData($format, [IO.MemoryStream]::new([BitConverter]::GetBytes([UInt32]0))) } '
      + '[Windows.Forms.Clipboard]::SetDataObject($data, $true) } else { [Windows.Forms.Clipboard]::Clear() }');
  // xclip stays behind to serve the clipboard, holding open any output it was given.
  else execFileSync('xclip', ['-selection', 'clipboard'], { input: text, stdio: ['pipe', 'ignore', 'ignore'] });
}

/** Runs `test` with `text` on the system clipboard, and puts back the text that was there whether it passes or not.
 * Nothing is written when the clipboard can't be read. */
export async function withClipboard(text: string, test: () => Promise<void>) {
  const kept = readClipboard();
  let failure: { error: unknown } | undefined;
  try {
    writeClipboard(text);
    await test();
  } catch (error) { failure = { error }; }
  try { writeClipboard(kept); }
  catch (error) {
    if (!failure) throw error;
    console.error('The clipboard could not be put back:', error);
  }
  if (failure) throw failure.error;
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

/** Sets the size of the page in CSS pixels. The window is sized in device pixels at the page's own scale, which a
 * forced scale factor sets apart from the system's. */
export async function windowSize(width: number, height: number) {
  await browser.tauri.execute((_, width, height) => {
    const tauri = (window as any).__TAURI__;
    return tauri.window.getCurrentWindow()
      .setSize(new tauri.dpi.PhysicalSize(width * devicePixelRatio, height * devicePixelRatio));
  }, width, height);
  await browser.waitUntil(() => browser.execute((width, height) => innerWidth === width && innerHeight === height,
    width, height), { timeoutMsg: `the page never became ${width}×${height}` });
}

/** Saves the appearance as Home's main menu does, and loads the page again in it. */
export async function theme(t: 'light' | 'dark') {
  await home();
  await $('button[aria-label="Main menu"]').click();
  await $('#home-menu').$(`[aria-label="${t[0].toUpperCase() + t.slice(1)}"]`).click();
  await browser.waitUntil(async () => (await rows<{ theme?: string }>('preferences'))[0]?.theme === t,
    { timeoutMsg: `the ${t} appearance was never saved` });
  await browser.refresh();
  await ready();
  await browser.waitUntil(() => browser.execute(t => document.documentElement.dataset.theme === t, t),
    { timeoutMsg: `the page never loaded in the ${t} appearance` });
}

/** Stops the page's clock at a local time: Date.now() and new Date() give it until the page loads again. */
export async function fixClock(iso: string) {
  await browser.execute(iso => {
    const real: DateConstructor = (window as any).realDate ??= Date, time = new real(iso).getTime();
    (window as any).Date = class extends real {
      constructor(...args: any[]) { super(...(args.length ? args : [time]) as [number]); }
      static now() { return time; }
    };
  }, iso);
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
