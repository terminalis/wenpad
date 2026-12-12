import { basename } from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import { folder, home, openFolder, pageErrors, reset, restart } from './kit';

const mainMenu = () => $('#home-menu');
async function openMainMenu() {
  await home();
  await $('button[aria-label="Main menu"]').click();
  await expect(mainMenu()).toBeDisplayed();
}
const closeMainMenu = () => mainMenu().$('[aria-label="Close main menu"]').click();

describe('state', () => {
  beforeEach(reset);
  afterEach(async () => expect(await pageErrors()).toEqual([]));

  it('drafts, preferences and recent folders survive a restart', async () => {
    const root = await folder({ 'a.md': 'A' });
    await openFolder(root);
    await $(`dialog[aria-label="Open a file in ${basename(root)}"]`).$('button=Close').click();
    await home();
    await $('button=New file').click();
    await $('#editor .ProseMirror').click();
    await browser.keys('Kept');
    await openMainMenu();
    await mainMenu().$('label=Show favourites').$('input').click();
    await closeMainMenu();

    await restart();

    await home();
    await expect($('#folders').$(`button=${basename(root)}`)).toBeDisplayed();
    await openMainMenu();
    await expect(mainMenu().$('label=Show favourites').$('input')).not.toBeSelected();
    await closeMainMenu();
    await $('#recent .recent-open').click();
    await expect($('#editor .ProseMirror')).toHaveText('Kept');
  });

  it('the saved theme is in place at first paint', async () => {
    await openMainMenu();
    await mainMenu().$('[aria-label="Dark"]').click();
    await closeMainMenu();

    await restart();

    expect(await browser.execute(() => [document.documentElement.dataset.theme, (window as any).wenpadTheme]))
      .toEqual(['dark', 'dark']);
  });
});
