import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { $, browser, expect } from '@wdio/globals';
import { command, folder, home, openFile, opened, pageErrors, reset, restart, withClipboard } from './kit';
import { app } from './wdio.conf';

const mainMenu = () => $('#home-menu');
async function openMainMenu() {
  await home();
  await $('button[aria-label="Main menu"]').click();
  await expect(mainMenu()).toBeDisplayed();
}

describe('system', () => {
  beforeEach(reset);
  afterEach(async () => expect(await pageErrors()).toEqual([]));

  it('F5 and Ctrl+R do not reload WenPad', async () => {
    await openFile('a.md', 'A');
    await browser.execute(() => { (window as any).kept = 1; });
    for (const key of [['F5'], ['Control', 'r']]) {
      await browser.keys(key);
      // A reload the key started has replaced the page by the time both round trips come back.
      await setTimeout(500);
      expect(await browser.execute(() => document.readyState)).toBe('complete');
      await setTimeout(500);
      expect(await browser.execute(() => (window as any).kept)).toBe(1);
    }
    await expect($('#document-title')).toHaveText('a.md');
  });

  it('policy and feedback links, Open link and Open in mail app leave the window on WenPad', async () => {
    /** Clicks a control and expects its target handed to the system, with the window where it was and no second
     * window. */
    const handsOver = async (control: ReturnType<typeof $>, target: string) => {
      const url = await browser.getUrl();
      await control.click();
      await browser.waitUntil(async () => opened().includes(target),
        { timeoutMsg: `${target} was never handed to the system` });
      expect(await browser.getUrl()).toBe(url);
      expect(await browser.getWindowHandles()).toHaveLength(1);
    };

    await openMainMenu();
    await handsOver(mainMenu().$('a=Privacy Policy'), 'https://wenpad.com/privacy.html');
    await handsOver(mainMenu().$('a=Terms of Service'), 'https://wenpad.com/terms.html');
    await handsOver(mainMenu().$('button=Send feedback'), 'https://github.com/terminalis/wenpad/issues/new');
    await mainMenu().$('[aria-label="Close main menu"]').click();

    await openFile('a.md', '[Web](https://example.com/)');
    // The link's icon takes keyboard focus for its details, as Tab gives it; the driver's keys don't move focus.
    const target = await $('#editor [aria-label="Link to https://example.com/"]');
    await browser.execute(target => (target as unknown as HTMLElement).focus(), target);
    await handsOver($('[aria-label="Link details"]').$('a=Open link'), 'https://example.com/');

    await command('Email this draft');
    await handsOver($('dialog[aria-label="Email this draft"]').$('button=Open in mail app'),
      'mailto:?subject=a.md&body=%5BWeb%5D(https%3A%2F%2Fexample.com%2F)');
  });

  it('Edit › Paste reads the system clipboard', async () => {
    await openFile('a.md', 'A');
    await $('#editor .ProseMirror').click();
    await browser.keys(['Control', 'End']);
    await withClipboard('Pasted', async () => {
      const menus = $('nav[aria-label="Document menus"]');
      await menus.$('summary=Edit').click();
      await menus.$('button[aria-label="Paste"]').click();
      await expect($('#editor .ProseMirror')).toHaveText('APasted');
    });
  });

  it('files handed over at launch all open, and a second launch adds its file', async () => {
    const root = await folder({ 'a.md': 'A', 'b.md': 'B', 'c.md': 'C' });
    await restart(join(root, 'a.md'), join(root, 'b.md'));
    await expect($('#document-title')).toHaveText('a.md');

    // The second launch hands its file to the running app and exits.
    execFileSync(app['tauri:options']!.application!, [join(root, 'c.md')], { timeout: 30000 });
    for (const name of ['a.md', 'b.md', 'c.md'])
      await expect($('#open-documents').$(`button=${name}`)).toBeExisting();
  });
});
