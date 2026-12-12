import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { $, browser, expect } from '@wdio/globals';
import { command, folder, git, offer, onDisk, openFile, openFolder, pageErrors, repository, reset, rows } from './kit';

/** Opens a folder through Home and one of its files from the dialog that follows. */
async function openInFolder(root: string, path: string) {
  await openFolder(root);
  await $(`dialog[aria-label="Open a file in ${basename(root)}"] button[title="${path}"]`).click();
  await expect($('#document-title')).toHaveText(basename(path));
}

/** Types text at the end of the open document. */
async function typeAtEnd(text: string) {
  await $('#editor .ProseMirror').click();
  await browser.keys(['Control', 'End']);
  await browser.keys(text);
}

const dialog = (label: string) => $(`dialog[aria-label="${label}"]`);
const folderPanel = () => $('#repository-panel');
/** Runs an item of a ⋯ menu in the Folder panel. */
async function folderAction(target: string, item: string) {
  await folderPanel().$(`[aria-label="Actions for ${target}"]`).click();
  await folderPanel().$('[role=menu]').$(`button=${item}`).click();
}
async function answerName(title: string, name: string, action: string) {
  const input = dialog(title).$('input');
  await input.setValue(name);
  await dialog(title).$(`button=${action}`).click();
  await expect(dialog(title)).not.toBeExisting();
}

describe('files', () => {
  beforeEach(reset);
  afterEach(async () => expect(await pageErrors()).toEqual([]));

  it('opening and saving keeps exact bytes, BOM and CRLF included, under an unknown extension', async () => {
    const path = await openFile('notes.weird', [0xef, 0xbb, 0xbf, 0x41, 0x0d, 0x0a, 0x42]);
    await typeAtEnd('x');
    await $('#save-file').click();
    await expect($('#save-state')).toHaveText('Saved');
    expect([...readFileSync(path)]).toEqual([0xef, 0xbb, 0xbf, 0x41, 0x0d, 0x0a, 0x42, 0x78]);
  });

  it('Save as writes the new file and the document follows it', async () => {
    const path = await openFile('a.md', 'A');
    const next = join(await folder({}), 'b.md');
    await typeAtEnd('x');
    offer(next);
    await command('Save as…');
    await expect($('#document-title=b.md')).toBeExisting();
    await expect($('#save-state')).toHaveText('Saved');
    expect(onDisk(next)).toBe('Ax');

    await typeAtEnd('y');
    await $('#save-file').click();
    await expect($('#save-state')).toHaveText('Saved');
    expect(onDisk(next)).toBe('Axy');
    expect(onDisk(path)).toBe('A');
  });

  it('New folder, rename and delete reach the disk', async () => {
    const root = await folder({ 'a.md': 'A' });
    await openInFolder(root, 'a.md');

    await folderAction(basename(root), 'New folder');
    await answerName('New folder', 'sub', 'Create');
    await browser.waitUntil(() => existsSync(join(root, 'sub')), { timeoutMsg: 'sub was never made' });
    expect(statSync(join(root, 'sub')).isDirectory()).toBe(true);

    await folderAction('a.md', 'Rename…');
    await answerName('Rename file', 'b.md', 'Rename');
    expect(existsSync(join(root, 'a.md'))).toBe(false);
    expect(onDisk(join(root, 'b.md'))).toBe('A');
    await expect($('#document-title')).toHaveText('b.md');

    await folderAction('b.md', 'Delete…');
    await dialog('Delete b.md?').$('button=Delete').click();
    await browser.waitUntil(() => !existsSync(join(root, 'b.md')), { timeoutMsg: 'b.md was never deleted' });
  });

  it('a save in a git folder reaches its commit', async () => {
    const root = await repository({ 'a.md': 'A' });
    await openInFolder(root, 'a.md');
    await typeAtEnd('x');
    await $('#save-file').click();
    await dialog('Save and commit').$('button=Save').click();
    await browser.waitUntil(() => git(root, 'rev-list', '--count', 'HEAD').trim() === '2',
      { timeoutMsg: 'the save was never committed' });
    expect(git(root, 'log', '-1', '--name-only', '--format=').trim()).toBe('a.md');
    expect(onDisk(join(root, 'a.md'))).toBe('Ax');
  });

  it("closing an edited file in a git folder: Don't save deletes the draft, Cancel keeps it open", async () => {
    const root = await repository({ 'a.md': 'A' });
    await openInFolder(root, 'a.md');
    await typeAtEnd('x');

    await command('Close file');
    await dialog('Close with unsaved changes?').$('button=Cancel').click();
    await expect($('#document-title')).toHaveText('a.md');
    expect(await rows<{ current: { source: string } }>('documents'))
      .toEqual([expect.objectContaining({ current: expect.objectContaining({ source: 'Ax' }) })]);

    await command('Close file');
    await dialog('Close with unsaved changes?').$("button=Don't save").click();
    await expect($('button=Open file')).toBeDisplayed();
    expect(await rows('documents')).toEqual([]);
    expect(onDisk(join(root, 'a.md'))).toBe('A');
    expect(git(root, 'rev-list', '--count', 'HEAD').trim()).toBe('1');
  });
});
