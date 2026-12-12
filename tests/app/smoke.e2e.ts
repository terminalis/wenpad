import { basename, join } from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import { home, onDisk, openFolder, reset, rows } from './kit';

describe('the test app', () => {
  beforeEach(reset);

  it('opens a folder, saves an edit to disk and remembers the folder', async () => {
    const root = await openFolder({ 'a.txt': 'A' });
    await $(`dialog[aria-label="Open a file in ${basename(root)}"] button[title="a.txt"]`).click();
    await expect($('#document-title')).toHaveText('a.txt');
    const editor = $('.md-mode .ProseMirror');
    await editor.click();
    await browser.keys(['Control', 'End']);
    await browser.keys('x');
    await $('#save-file').click();
    await expect($('#save-state')).toHaveText('Saved');
    expect(onDisk(join(root, 'a.txt'))).toBe('Ax');

    await browser.refresh();
    await home();
    await expect($('#folders').$(`button=${basename(root)}`)).toBeDisplayed();
    expect(await rows<{ locator: string }>('sources')).toEqual([expect.objectContaining({ locator: root })]);
  });
});
