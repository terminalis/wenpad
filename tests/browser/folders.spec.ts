import { test, expect, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import {
  EDITOR,
  chromiumOnly,
  closeOpenFile,
  command,
  disk,
  written,
  editor,
  expectDraftSaved,
  fileAction,
  home,
  homeMenu,
  menu,
  newFile,
  openFromFolder,
  readable,
  useFolder,
  offerFile,
} from './kit';

const folderPanel = (page: Page) => page.getByRole('complementary', { name: 'Folder', exact: true });
const save = (page: Page) => page.locator('#save-file').click();

/** Chromium: Open file picks this file of the "project" folder that useFolder fills. */
const pickFromFolder = (page: Page, path: string) =>
  page.evaluate((path) => {
    (window as any).showOpenFilePicker = async () => {
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
      const parts = path.split('/'), name = parts.pop()!;
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      return [await dir.getFileHandle(name)];
    };
  }, path);
const openFile = (page: Page) => page.getByRole('button', { name: 'Open file', exact: true }).click();
/** Home's rows, each as its name and the folder line under it (empty when it has none). */
const recentRows = (page: Page) =>
  page.locator('#recent .recent-row').evaluateAll((rows) =>
    rows.map((row) => [row.querySelector('.recent-open')!.textContent, row.querySelector('.recent-folder')?.textContent ?? '']));

/** Opens a.md from the folder, saves each of the texts in turn, and opens its Version history. */
async function openHistory(page: Page, ...saves: string[]) {
  await useFolder(page, { 'a.md': 'first' });
  await openFromFolder(page, 'a.md');
  for (const text of saves) {
    await editor(page).fill(text);
    await save(page);
    await expect(page.locator('#save-state')).toHaveText('Saved');
  }
  await page.getByRole('button', { name: 'Version history', exact: true }).click();
  return page.getByRole('dialog', { name: 'Version history', exact: true });
}

test.describe('writable folders', () => {
  chromiumOnly();

  test('open a folder file, edit, Save writes the bytes and reports Saved', async ({ page }) => {
    await useFolder(page, { 'docs/guide.md': '# Guide\n' });
    await openFromFolder(page, 'docs/guide.md');
    await expect(page.locator('#document-title')).toHaveText('guide.md');
    await expect(page.locator('#save-state')).toHaveText('Saved');
    await editor(page).click();
    await editor(page).press('ControlOrMeta+End');
    await editor(page).pressSequentially('More.');
    await expect(page.locator('#save-state')).toHaveText('Unsaved changes (kept in this app)');
    await save(page);
    await expect(page.locator('#save-state')).toHaveText('Saved');
    expect(await disk.read(page, 'docs/guide.md')).toBe('# Guide\nMore.');
  });

  test('Open Files, the folder tree and Save show unsaved changes', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one\n', 'b.md': 'two\n' });
    await openFromFolder(page, 'a.md');
    const openRow = page.locator('#open-documents button[aria-current="true"]');
    const treeRow = (name: string) =>
      page.locator(`#repository-panel button.folder-row[title="${name}"]`);
    const saveButton = page.locator('#save-file');
    await expect(treeRow('a.md')).toBeVisible();
    await expect(openRow).not.toHaveAttribute('data-unsaved');
    await expect(treeRow('a.md')).not.toHaveAttribute('data-unsaved');
    await expect(saveButton).toHaveCSS('background-color', 'rgb(251, 248, 242)');

    await editor(page).click();
    await editor(page).press('ControlOrMeta+End');
    await editor(page).pressSequentially('more');
    await expect(openRow).toHaveAttribute('data-unsaved', '');
    await expect(openRow).toHaveAccessibleName('a.md');
    await expect(openRow).toHaveAccessibleDescription('Unsaved changes');
    await expect(treeRow('a.md')).toHaveAttribute('data-unsaved', '');
    await expect(saveButton).toHaveCSS('background-color', 'rgb(47, 110, 98)');

    await save(page);
    await expect(page.locator('#save-state')).toHaveText('Saved');
    await expect(openRow).not.toHaveAttribute('data-unsaved');
    await expect(treeRow('a.md')).not.toHaveAttribute('data-unsaved');
    await page.mouse.move(0, 0); // the pointer is still over Save, which tints it on hover
    await expect(saveButton).toHaveCSS('background-color', 'rgb(251, 248, 242)');

    await editor(page).pressSequentially(' again');
    await treeRow('b.md').click();
    await expect(page.locator('#document-title')).toHaveText('b.md');
    await expect(treeRow('a.md')).toHaveAttribute('data-unsaved', '');
    await expect(
      page.locator('#open-documents button').filter({ hasText: /^a\.md$/ }),
    ).toHaveAttribute('data-unsaved', '');
    await expect(treeRow('b.md')).not.toHaveAttribute('data-unsaved');
  });

  test('a disk change makes Save show the conflict dialog; each choice behaves', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one' });
    await openFromFolder(page, 'a.md');
    await editor(page).fill('mine');
    await disk.write(page, 'a.md', 'theirs');
    await save(page);
    const dialog = page.getByRole('dialog', { name: 'File changed on disk', exact: true });
    await expect(dialog).toContainText('a.md changed on disk since you opened it. Your unsaved changes are safe in this app.');
    await expect(dialog.locator('.choice-row small')).toHaveText([
      'Replaces your text; Undo brings it back.',
      'Your text goes to a new file.',
      'Your text replaces the version on disk.',
    ]);
    await expect(dialog.getByRole('button', { name: 'Overwrite', exact: true })).toHaveClass(/danger/);
    await expect(dialog.locator('.disk-change-message').getByRole('button', { name: 'Compare', exact: true })).toBeVisible();
    await expect(dialog.locator('.dialog-actions > button')).toHaveText(['Cancel']);
    await dialog.getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.locator('.view-notice')).toContainText('Temporary comparison: Version on disk');
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await save(page);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await disk.read(page, 'a.md')).toBe('theirs');
    await save(page);
    await dialog.getByRole('button', { name: 'Overwrite', exact: true }).click();
    await expect(page.locator('#save-state')).toHaveText('Saved');
    expect(await disk.read(page, 'a.md')).toBe('mine');
    await editor(page).fill('mine again');
    await disk.write(page, 'a.md', 'theirs again');
    await save(page);
    await dialog.getByRole('button', { name: 'Use disk version', exact: true }).click();
    await expect(editor(page)).toHaveText('theirs again');
    await expect(page.locator('#save-state')).toHaveText('Saved');
    await editor(page).press('ControlOrMeta+z');
    await expect(editor(page)).toHaveText('mine again');
  });

  test('Save as inside the folder moves the document; the original file is untouched', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A' });
    await page.addInitScript(() => {
      (window as any).showSaveFilePicker = async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
        return dir.getFileHandle('b.md', { create: true });
      };
    });
    await page.reload();
    await openFromFolder(page, 'a.md');
    await editor(page).fill('B text');
    await menu(page, 'File', 'Save as…');
    await expect(page.locator('#document-title')).toHaveText('b.md');
    await expect(page.locator('#save-state')).toHaveText('Saved');
    // The workspace was rebuilt for the new file; the document has focus again.
    await expect(editor(page)).toBeFocused();
    expect(await disk.read(page, 'b.md')).toBe('B text');
    expect(await disk.read(page, 'a.md')).toBe('A');
  });

  test('reopening a file whose draft and disk both changed shows the banner', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one' });
    await openFromFolder(page, 'a.md');
    await editor(page).fill('mine');
    await expectDraftSaved(page);
    await disk.write(page, 'a.md', 'theirs');
    await page.goto('/tests/browser/app/#/home');
    await openFromFolder(page, 'a.md');
    await expect(editor(page)).toHaveText('mine');
    const banner = page.locator('#disk-change');
    await expect(banner).toContainText('a.md changed on disk');
    await banner.getByRole('button', { name: 'Keep my changes', exact: true }).click();
    await expect(banner).toBeHidden();
    await save(page);
    await expect(page.locator('#save-state')).toHaveText('Saved');
    expect(await disk.read(page, 'a.md')).toBe('mine');
  });

  test('Use disk version during an IME composition shows and saves the disk version', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one' });
    await openFromFolder(page, 'a.md');
    await editor(page).fill('mine');
    await expectDraftSaved(page);
    await disk.write(page, 'a.md', 'theirs');
    await page.goto('/tests/browser/app/#/home');
    await openFromFolder(page, 'a.md');
    const banner = page.locator('#disk-change');
    await expect(banner).toContainText('a.md changed on disk');
    await editor(page).press('ControlOrMeta+End');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: '漢', selectionStart: 1, selectionEnd: 1 });
    await expect(editor(page)).toHaveText('mine漢');
    await banner.getByRole('button', { name: 'Use disk version', exact: true }).click();
    await expect(editor(page)).toHaveText('theirs');
    await editor(page).press('ControlOrMeta+End');
    await editor(page).pressSequentially('!');
    await save(page);
    await expect(page.locator('#save-state')).toHaveText('Saved');
    expect(await disk.read(page, 'a.md')).toBe('theirs!');
  });

  test('reopening from Home checks the disk; after a reload Home keeps folder files available', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one', 'b.md': 'one' });
    await openFromFolder(page, 'a.md');
    await page.goto('/tests/browser/app/#/home');
    await openFromFolder(page, 'b.md');
    await editor(page).fill('mine');
    await expectDraftSaved(page);
    await page.goto('/tests/browser/app/#/home');
    await disk.write(page, 'a.md', 'theirs');
    await disk.write(page, 'b.md', 'theirs');
    const recent = page.locator('#recent');
    await recent.getByRole('button', { name: 'a.md', exact: true }).click();
    await expect(editor(page)).toHaveText('theirs');
    await page.goto('/tests/browser/app/#/home');
    await recent.getByRole('button', { name: 'b.md', exact: true }).click();
    await expect(editor(page)).toHaveText('mine');
    await expect(page.locator('#disk-change')).toContainText('b.md changed on disk');
    // Test browsers close the page when reading a stored folder handle back, so a stand-in replaces it.
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('wenpad-local');
      request.onsuccess = () => {
        const tx = request.result.transaction('sources', 'readwrite'), store = tx.objectStore('sources'), keys = store.getAllKeys();
        keys.onsuccess = () => { for (const id of keys.result) store.put({ id, kind: 'folder', label: 'project', locator: { kind: 'directory', name: 'project' }, lastOpened: 1 }); };
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    }));
    await page.goto('/tests/browser/app/#/home');
    await page.reload();
    const row = recent.locator('.recent-row').filter({ hasText: 'a.md' });
    await expect(row.locator('.recent-folder')).toHaveText('project');
    await expect(row.locator('.recent-state')).toHaveText('Saved');
  });

  test('Close with unsaved changes asks; Discard removes the draft but not the file', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one' });
    await openFromFolder(page, 'a.md');
    await editor(page).fill('changed');
    await closeOpenFile(page, 'a.md');
    const dialog = page.getByRole('dialog', { name: 'Close a.md?', exact: true });
    await dialog.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(page.locator('#home')).toBeVisible();
    await expect(page.locator('#recent')).not.toContainText('a.md');
    expect(await disk.read(page, 'a.md')).toBe('one');
  });

  test('Folder panel shows the tree, finds files and creates new ones', async ({ page }) => {
    await useFolder(page, { 'docs/guide.md': 'G', 'docs/img/a.png': 'x', 'readme.md': 'R', '.git/HEAD': 'ref' });
    await openFromFolder(page, 'docs/guide.md');
    const panel = page.getByRole('complementary', { name: 'Folder', exact: true });
    await expect(panel.getByRole('button', { name: 'guide.md', exact: true })).toHaveAttribute('aria-current', 'true');
    const search = panel.getByRole('searchbox', { name: 'Search project', exact: true });
    await expect(search).toHaveAttribute('placeholder', 'Search project');
    await search.fill('read');
    await expect(panel.getByRole('button', { name: 'readme.md', exact: true })).toBeVisible();
    await panel.getByRole('searchbox').fill('');
    // The folder's own ⋯ makes the file at its top, wherever the open file is.
    await panel.getByRole('button', { name: 'Actions for project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New file', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New file', exact: true });
    await dialog.getByLabel('File name').fill('notes.md');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('notes.md');
    expect(await disk.read(page, 'notes.md')).toBe('');
  });

  test("a subfolder's New folder makes the folder inside it and refuses a name in use", async ({ page }) => {
    await useFolder(page, { 'docs/guide.md': 'G', 'readme.md': 'R' });
    await openFromFolder(page, 'readme.md');
    const panel = folderPanel(page);
    const newFolder = async (owner: string) => {
      await panel.getByRole('button', { name: `Actions for ${owner}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'New folder', exact: true }).click();
    };
    await newFolder('docs');
    const dialog = page.getByRole('dialog', { name: 'New folder', exact: true });
    await dialog.getByLabel('Folder name').fill('img');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    // The subfolder opens to show the new folder.
    await expect(panel.locator('summary', { hasText: 'img' })).toBeVisible();
    expect(await disk.kind(page, 'docs/img')).toBe('directory');
    await newFolder('docs');
    await dialog.getByLabel('Folder name').fill('img');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('img already exists in docs.');
  });

  test('Rename… in the Folder panel renames the file on disk; its draft, history and favourite follow', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': 'one', 'docs/b.md': 'B' });
    await openFromFolder(page, 'docs/a.md');
    await page.getByRole('button', { name: 'Add favourite', exact: true }).click();
    await editor(page).fill('unsaved');
    await expectDraftSaved(page);
    const panel = folderPanel(page);
    await panel.getByRole('button', { name: 'Actions for a.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await expect(dialog).toContainText('Links to and from a.md are not updated.');
    await dialog.getByLabel('File name').fill('b.md');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(dialog.getByRole('alert')).toHaveText('b.md already exists in docs.');
    await dialog.getByLabel('File name').fill('c.md');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('c.md');
    await expect(editor(page)).toHaveText('unsaved');
    await expect(panel.getByRole('button', { name: 'c.md', exact: true })).toHaveAttribute('aria-current', 'true');
    expect(await disk.read(page, 'docs/c.md')).toBe('one');
    expect(await disk.kind(page, 'docs/a.md')).toBeNull();
    await expect(page.getByRole('button', { name: 'Remove favourite', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Version history', exact: true })).toContainText('Opened');
    await page.goto('/tests/browser/app/#/home');
    await expect(page.locator('#recent')).toContainText('c.md');
    await expect(page.locator('#recent')).not.toContainText('a.md');
  });

  test('File › Rename… and the title rename a folder file on disk', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');
    await page.locator('#document-title').click();
    const dialog = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await dialog.getByLabel('File name').fill('notes.txt');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('notes.txt');
    await expect(page.locator('#document-title')).toBeFocused();
    expect(await disk.read(page, 'notes.txt')).toBe('A');
    expect(await disk.kind(page, 'a.md')).toBeNull();
    await command(page, 'Rename…');
    await dialog.getByLabel('File name').fill('notes.md');
    await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('notes.md');
    await expect(editor(page)).toBeFocused();
    expect(await disk.read(page, 'notes.md')).toBe('A');
  });

  test('Enter pressed again while a rename is running does nothing', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');
    // The file is renamed at once, but the rename reports back only when released.
    await page.evaluate(() => {
      const handle = FileSystemFileHandle.prototype as any, move = handle.move;
      const released = new Promise<void>(resolve => { (window as any).releaseMove = resolve; });
      handle.move = async function (...args: unknown[]) { await move.apply(this, args); await released; };
    });
    await page.locator('#document-title').click();
    const dialog = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await dialog.getByLabel('File name').fill('b.md');
    await page.keyboard.press('Enter');
    await expect.poll(() => disk.kind(page, 'b.md')).toBe('file');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await expect(dialog.getByRole('alert')).toBeHidden();
    await expect(dialog.getByRole('button', { name: 'Rename', exact: true })).toBeDisabled();
    await page.evaluate(() => (window as any).releaseMove());
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#document-title')).toHaveText('b.md');
  });

  test('Move to… moves files into another folder; a closed file keeps its draft and history', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B', 'docs/c.md': 'C' });
    await openFromFolder(page, 'b.md');
    // Closing a file without changes keeps its draft (its recent entry) but leaves it closed.
    await closeOpenFile(page, 'b.md');
    await openFromFolder(page, 'a.md');
    const panel = folderPanel(page);
    await panel.getByRole('button', { name: 'Actions for b.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move to…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Move b.md', exact: true });
    await expect(dialog).toContainText('Links to and from b.md are not updated.');
    // The file's own folder is marked and can't be picked; the folders in it nest under it.
    const current = dialog.locator('.folder-row[aria-current="true"]');
    await expect(current).toHaveText('projectCurrent folder');
    await expect(current).toBeDisabled();
    await expect(dialog.locator('.folder-tree > li > ul > li > .folder-row')).toHaveText(['docs']);
    await dialog.getByRole('button', { name: 'docs', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    expect(await disk.read(page, 'docs/b.md')).toBe('B');
    expect(await disk.kind(page, 'b.md')).toBeNull();
    // The open file moves through the File menu.
    await command(page, 'Move to…');
    const moveOpen = page.getByRole('dialog', { name: 'Move a.md', exact: true });
    await moveOpen.getByRole('button', { name: 'docs', exact: true }).click();
    await expect(moveOpen).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'a.md', exact: true })).toHaveAttribute('title', 'docs/a.md');
    expect(await disk.read(page, 'docs/a.md')).toBe('A');
    await page.goto('/tests/browser/app/#/home');
    const row = page.locator('#recent .recent-row').filter({ hasText: 'b.md' });
    await expect(row.locator('.recent-folder')).toHaveText('project › docs');
    await page.locator('#recent').getByRole('button', { name: 'b.md', exact: true }).click();
    await page.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Version history', exact: true })).toContainText('Opened');
  });

  test('Move to… makes a new folder beside the file, which takes the file', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');
    await command(page, 'Move to…');
    const move = page.getByRole('dialog', { name: 'Move a.md', exact: true });
    await expect(move.locator('.folder-row')).toHaveText(['projectCurrent folder']);
    await move.getByRole('button', { name: 'New folder…', exact: true }).click();
    const naming = page.getByRole('dialog', { name: 'New folder', exact: true });
    await naming.getByLabel('Folder name').fill('notes');
    await naming.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(move.getByRole('button', { name: 'notes', exact: true })).toBeFocused();
    await move.getByRole('button', { name: 'notes', exact: true }).click();
    await expect(move).toHaveCount(0);
    expect(await disk.read(page, 'notes/a.md')).toBe('A');
  });

  test('File details lists the file and its counts; Copy path sits beside the name and in the File menu', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': '# A\n' });
    await openFromFolder(page, 'docs/a.md');
    await expectDraftSaved(page);
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: async (text: string) => { (window as any).copied = text; } },
      }));
    await page.getByRole('button', { name: 'File details', exact: true }).click();
    const details = page.getByRole('dialog', { name: 'File details', exact: true });
    await expect(details.getByRole('row')).toHaveText([
      'TypeMarkdown',
      'Locationproject › docs/a.md',
      'StateSaved',
      'Words2',
      'Characters4',
      'Lines2',
      'Size4 bytes',
    ]);
    await details.getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('.workspace-header').getByRole('button', { name: 'Copy path', exact: true }).click();
    await expect.poll(() => page.evaluate(() => (window as any).copied)).toBe('docs/a.md');
    await expect(page.locator('#notice')).toContainText('Path copied.');
    await page.locator('.menus > details > summary').filter({ hasText: /^File$/ }).click();
    await expect(page.locator('.menus .menu-items button').filter({ hasText: /^Copy path$/ })).toBeEnabled();
    await expect(page.locator('.menus .menu-items button').filter({ hasText: /^Location$/ })).toHaveCount(0);
  });

  test('Delete… asks first, then deletes the file and its draft for good', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B' });
    await openFromFolder(page, 'b.md');
    await editor(page).fill('changed');
    await expectDraftSaved(page);
    await folderPanel(page).getByRole('button', { name: 'Actions for b.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete b.md?', exact: true });
    await expect(dialog).toContainText('b.md is deleted permanently and does not go to the Recycle Bin. Unsaved changes kept in this app are deleted too.');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await disk.read(page, 'b.md')).toBe('B');
    await command(page, 'Delete file…');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#home')).toBeVisible();
    expect(await disk.kind(page, 'b.md')).toBeNull();
    await expect(page.locator('#recent')).not.toContainText('b.md');
  });

  test('Rename, Move and Delete name a file that was removed outside WenPad', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B', 'docs/c.md': 'C' });
    await openFromFolder(page, 'a.md');
    // Removed behind WenPad's back: the Folder panel still lists it until it refreshes.
    await disk.remove(page, 'b.md');
    const panel = folderPanel(page), gone = 'b.md is not in project.';
    await panel.getByRole('button', { name: 'Actions for b.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    const rename = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await rename.getByLabel('File name').fill('c.md');
    await rename.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(rename.getByRole('alert')).toHaveText(gone);
    await rename.getByRole('button', { name: 'Close', exact: true }).click();
    await panel.getByRole('button', { name: 'Actions for b.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Move to…', exact: true }).click();
    const move = page.getByRole('dialog', { name: 'Move b.md', exact: true });
    await move.getByRole('button', { name: 'docs', exact: true }).click();
    await expect(move.getByRole('alert')).toHaveText(gone);
    await move.getByRole('button', { name: 'Close', exact: true }).click();
    await panel.getByRole('button', { name: 'Actions for b.md', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    await page.getByRole('dialog', { name: 'Delete b.md?', exact: true }).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#notice')).toContainText(gone);
  });

  test('deleting a folder says how many files it holds and closes their tabs', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'docs/b.md': 'B', 'docs/img/c.png': 'C' });
    await openFromFolder(page, 'docs/b.md');
    await page.goto('/tests/browser/app/#/home');
    await openFromFolder(page, 'a.md');
    const panel = folderPanel(page);
    await panel.getByRole('button', { name: 'Actions for docs', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete docs?', exact: true });
    await expect(dialog).toContainText('docs holds 2 files. The folder and everything in it are deleted permanently and do not go to the Recycle Bin.');
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('a.md');
    await expect(page.locator('#open-documents').getByRole('button', { name: 'Actions for b.md', exact: true })).toHaveCount(0);
    await expect(panel.locator('summary', { hasText: 'docs' })).toHaveCount(0);
    await expect(editor(page)).toBeFocused();
    expect(await disk.kind(page, 'docs')).toBeNull();
  });

  test('deleting a folder says when a git repository and its history go with it', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'plain/b.md': 'B', 'outer/inner/c.md': 'C', 'outer/inner/.git/HEAD': 'ref' });
    await openFromFolder(page, 'a.md');
    const panel = folderPanel(page);
    const openDelete = async (name: string) => {
      await panel.getByRole('button', { name: `Actions for ${name}`, exact: true }).click();
      await page.getByRole('menuitem', { name: 'Delete…', exact: true }).click();
      return page.getByRole('dialog', { name: `Delete ${name}?`, exact: true });
    };
    const history = 'It holds a git repository, whose history is deleted too.';
    const plain = await openDelete('plain');
    await expect(plain).toContainText('plain holds 1 file.');
    await expect(plain).not.toContainText(history);
    await plain.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(await openDelete('outer')).toContainText(history);
  });

  test('Preview shows images by relative path and Insert › From folder… writes a relative path', async ({ page }) => {
    const png = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')];
    await useFolder(page, { 'docs/guide.md': '![dot](img/dot.png)\n', 'docs/img/dot.png': png });
    await openFromFolder(page, 'docs/guide.md');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(readable(page).locator('img')).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => readable(page).locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await editor(page).click();
    await editor(page).press('ControlOrMeta+End');
    await page.locator('.menus > details > summary').filter({ hasText: /^Insert$/ }).click();
    await page.locator('.submenu > summary').filter({ hasText: /^Image$/ }).click();
    await page.getByRole('button', { name: 'From folder…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Image from folder', exact: true });
    const choice = dialog.getByRole('button', { name: 'img/dot.png', exact: true });
    await expect(dialog.getByRole('heading', { name: 'docs/img', exact: true })).toBeVisible();
    await expect(choice.locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(choice).toHaveText('dot.png');
    await choice.click();
    await expect(editor(page)).toContainText('![](<img/dot.png>)');
  });

  test('Image from folder offers a search once there are many images', async ({ page }) => {
    const png = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')];
    const files: Record<string, string | number[]> = { 'notes.md': '' };
    for (let n = 0; n < 25; n++) files[`pics/p${n}.png`] = png;
    await useFolder(page, files);
    await openFromFolder(page, 'notes.md');
    await editor(page).click();
    await page.locator('.menus > details > summary').filter({ hasText: /^Insert$/ }).click();
    await page.locator('.submenu > summary').filter({ hasText: /^Image$/ }).click();
    await page.getByRole('button', { name: 'From folder…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Image from folder', exact: true });
    await expect(dialog.locator('.image-choice')).toHaveCount(25);
    await dialog.getByRole('searchbox', { name: 'Find an image' }).fill('p7.');
    await expect(dialog.locator('.image-choice')).toHaveCount(1);
    await dialog.getByRole('button', { name: 'pics/p7.png', exact: true }).click();
    await expect(editor(page)).toContainText('![](<pics/p7.png>)');
  });

  test('Linked resources opens relative links and images from the folder', async ({ page }) => {
    const png = [...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')];
    await useFolder(page, {
      'docs/guide.md': '[Setup](setup.md) [Readme](../readme.md#top) [Gone](gone.md) [Up](../../x.md) ![dot](img/dot.png)\n',
      'docs/setup.md': '# Setup\n', 'readme.md': '# Readme\n', 'docs/img/dot.png': png,
    });
    await openFromFolder(page, 'docs/guide.md');
    await command(page, 'Linked resources…');
    const dialog = page.getByRole('dialog', { name: 'Linked resources', exact: true });
    await expect(dialog).toContainText('Target is outside this folder.');
    await expect(dialog.getByRole('link', { name: 'Open', exact: true })).toHaveAttribute('href', /^blob:/);
    // A missing file keeps the dialog open and says so; the other links still open.
    await dialog.getByRole('button', { name: 'Open', exact: true }).nth(2).click();
    await expect(dialog).toContainText('docs/gone.md is not in project.');
    await expect(dialog.getByRole('button', { name: 'Go to line', exact: true }).nth(2)).toBeFocused();
    await dialog.getByRole('button', { name: 'Open', exact: true }).nth(1).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('#document-title')).toHaveText('readme.md');
    await expect(editor(page)).toContainText('# Readme');
  });

  test('Linked resources opens a folder image as a picture, so a script in the file never runs as WenPad', async ({ page }) => {
    await useFolder(page, {
      'docs/note.md': '![logo](logo.svg) ![page](page.html)\n',
      'docs/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/><script>localStorage.setItem("svg-ran","1")</script></svg>',
      'docs/page.html': '<script>localStorage.setItem("html-ran","1")</script>',
    });
    await openFromFolder(page, 'docs/note.md');
    await command(page, 'Linked resources…');
    const dialog = page.getByRole('dialog', { name: 'Linked resources', exact: true });
    const targets = dialog.getByRole('link', { name: 'Open', exact: true });
    await expect(targets).toHaveCount(2);
    for (const index of [0, 1]) {
      const opened = page.context().waitForEvent('page');
      await targets.nth(index).click();
      const tab = await opened;
      await tab.waitForLoadState('load');
      await expect(tab.locator('img')).toHaveCount(1);
      // The picture shows when the file is an image; a file that is not one is only a broken picture.
      if (index === 0) await expect.poll(() => tab.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
      await tab.close();
    }
    expect(await page.evaluate(() => localStorage.getItem('svg-ran'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('html-ran'))).toBeNull();
  });

  test('Open image in new tab on a folder SVG or non-image file does not run it as WenPad', async ({ page }) => {
    await useFolder(page, {
      'docs/note.md': '![logo](logo.svg) ![page](page.html)\n',
      'docs/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/><script>localStorage.setItem("svg-ran","1")</script></svg>',
      'docs/page.html': '<p>page</p>',
    });
    await openFromFolder(page, 'docs/note.md');
    // The browser's Open image in new tab opens the picture's own address as a page; a new tab here stands in for it.
    const originOf = async (src: string) => {
      const tab = await page.context().newPage();
      await tab.goto(src);
      const found = await tab.evaluate(() => origin);
      await tab.close();
      return found;
    };
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const logo = readable(page).locator('img[alt="logo"]');
    await expect(logo).toHaveAttribute('src', /^data:image\/svg\+xml/);
    expect(await originOf((await logo.getAttribute('src'))!)).toBe('null');
    expect(await page.evaluate(() => localStorage.getItem('svg-ran'))).toBeNull();
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    // A file whose extension isn't an image type is untyped, which WebKit would sniff as a page; it gets a data: address too.
    await expect(readable(page).locator('img[alt="page"]')).toHaveAttribute('src', /^data:/);
    await command(page, 'Linked resources…');
    const opened = page.context().waitForEvent('page');
    await page.getByRole('dialog', { name: 'Linked resources', exact: true }).getByRole('link', { name: 'Open', exact: true }).first().click();
    const tab = await opened;
    await expect(tab.locator('img')).toHaveAttribute('src', /^data:image\/svg\+xml/);
    expect(await originOf((await tab.locator('img').getAttribute('src'))!)).toBe('null');
    expect(await page.evaluate(() => localStorage.getItem('svg-ran'))).toBeNull();
    await expect.poll(() => tab.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  });

  test('relative links in Preview and link details open from the folder, not the WenPad host', async ({ page }) => {
    await useFolder(page, { 'docs/guide.md': '[Setup](setup.md) and [Out](../../x.md)\n', 'docs/setup.md': '# Setup\n' });
    await openFromFolder(page, 'docs/guide.md');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const preview = readable(page), address = page.url();
    // Link details' Open link is caught too: a link above the folder stays put and says why.
    await preview.getByRole('link', { name: 'Out', exact: true }).hover();
    await page.getByRole('link', { name: 'Open link', exact: true }).click();
    await expect(page.locator('#notice')).toContainText('Target is outside this folder.');
    expect(page.url()).toBe(address);
    await preview.getByRole('link', { name: 'Setup', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('setup.md');
    await expect(editor(page)).toContainText('# Setup');
  });

  test('a relative link with a #section opens its file at that heading', async ({ page }) => {
    const filler = Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join('\n\n');
    await useFolder(page, {
      'guide.md': '[Install](setup.md#install)\n',
      'setup.md': `# Setup\n\n${filler}\n\n## Install\n\nSteps.\n`,
    });
    await openFromFolder(page, 'guide.md');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await readable(page).getByRole('link', { name: 'Install', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('setup.md');
    await expect(editor(page).getByText('## Install', { exact: true })).toBeInViewport();
  });

  test('version history lists opened and saved versions, compares and restores', async ({ page }) => {
    const dialog = await openHistory(page, 'second', 'third');
    await expect(dialog.locator('li')).toHaveCount(3);
    await expect(dialog.locator('li').last()).toContainText('Opened');
    await expect(dialog).toContainText('Versions of saves made in WenPad in this app.');
    await dialog.locator('li').last().getByRole('button', { name: 'Compare', exact: true }).click();
    await expect(page.locator('.view-notice')).toContainText('Temporary comparison');
    await page.getByRole('button', { name: 'Version history', exact: true }).click();
    await dialog.locator('li').last().getByRole('button', { name: 'Restore', exact: true }).click();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await expect(editor(page)).toHaveText('first');
    await expect(page.locator('#save-state')).toHaveText('Unsaved changes (kept in this app)');
    await editor(page).press('ControlOrMeta+z');
    await expect(editor(page)).toHaveText('third');
  });

  test('version history rows keep their actions together; Clear is red and confirmed, and ✕ closes it', async ({
    page,
  }) => {
    const dialog = await openHistory(page, 'second');
    const rows = dialog.locator('li.version-row');
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await expect(rows).toHaveCount(2);
    await expect(close).toBeFocused();
    await expect(dialog.locator('.version-label strong').first()).toHaveText(/^Saved Today, /);
    await expect(dialog.locator('.version-label small').first()).toHaveText('6 bytes');
    const row = rows.first();
    const rowButton = (name: string) => row.getByRole('button', { name, exact: true });
    const compare = (await rowButton('Compare').boundingBox())!;
    const restore = (await rowButton('Restore').boundingBox())!;
    expect(Math.abs(compare.y - restore.y)).toBeLessThan(2);
    await expect(dialog.locator('.dialog-actions > button')).toHaveText(['Clear history for this file']);
    await expect(dialog.locator('.dialog-title .dialog-close')).toBeFocused();
    await expect(close).not.toHaveClass(/primary/);
    const clear = dialog.getByRole('button', { name: 'Clear history for this file', exact: true });
    await expect(clear).toHaveClass(/danger/);

    await clear.click();
    const confirm = page.getByRole('dialog', { name: 'Clear version history?', exact: true });
    await expect(confirm).toContainText("The file itself is not changed. This can't be undone.");
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(rows).toHaveCount(2);
    await clear.click();
    await confirm.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(dialog).toContainText('No versions yet.');
  });

  test('Save as cancel and permission denial leave changes in the browser', async ({ page }) => {
    await page.addInitScript(() => {
      (window as any).showSaveFilePicker = async () => { throw new DOMException('Canceled', 'AbortError'); };
    });
    await useFolder(page, { 'a.md': 'one' });
    await openFromFolder(page, 'a.md');
    await editor(page).fill('two');
    await menu(page, 'File', 'Save as…');
    await expect(page.locator('#file-status')).toHaveText('Save canceled. Your changes are still kept in this app.');
    await page.evaluate(() => { const proto = FileSystemDirectoryHandle.prototype as any; proto.requestPermission = async () => 'denied'; proto.queryPermission = async () => 'prompt'; });
    await save(page);
    await expect(page.locator('#file-status')).toHaveText('WenPad needs permission to save in project.');
    expect(await disk.read(page, 'a.md')).toBe('one');
    await expect(page.locator('#save-state')).toHaveText('Unsaved changes (kept in this app)');
  });

  test('the Allow access bar shows when the folder needs permission, and Allow access shows the tree', async ({ page }) => {
    // Headless browsers crash reading a stored folder handle after a reload, so the folder reports that it needs permission instead.
    await page.addInitScript(() => {
      const proto = FileSystemDirectoryHandle.prototype as any;
      proto.queryPermission = async () => ((window as any).needsPermission ? 'prompt' : 'granted');
      proto.requestPermission = async () => { (window as any).needsPermission = false; return 'granted'; };
    });
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');
    await page.goto('/tests/browser/app/#/home');
    await page.evaluate(() => { (window as any).needsPermission = true; });
    await page.locator('#recent').getByRole('button', { name: 'a.md', exact: true }).click();
    const bar = page.locator('#access-bar'), panel = folderPanel(page);
    await expect(panel).toContainText('Allow access to project to see its files.');
    await bar.getByRole('button', { name: 'Allow access to project', exact: true }).click();
    await expect(bar).toBeHidden();
    await expect(panel.getByRole('button', { name: 'a.md', exact: true })).toHaveAttribute('aria-current', 'true');
  });

  test("Home's ⋯ renames and deletes a folder's file on disk; both ⋯ menus show their icons", async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B' });
    await openFromFolder(page, 'a.md');
    const icons = (menu: ReturnType<Page['locator']>) =>
      menu.locator('[data-icon]').evaluateAll(all => all.map(icon => icon.getAttribute('data-icon')));
    const actions = page.getByRole('menu', { name: 'Actions for a.md', exact: true });
    await folderPanel(page).getByRole('button', { name: 'Actions for a.md', exact: true }).click();
    await expect(actions.locator('button')).toHaveText(['Rename…', 'Move to…', 'Delete…']);
    expect(await icons(actions)).toEqual(['pencil', 'folder-share', 'trash']);
    await page.keyboard.press('Escape');
    await home(page);
    await page.locator('#recent').getByRole('button', { name: 'Actions for a.md', exact: true }).click();
    await expect(actions.locator('button')).toHaveText(['Favourite', 'Rename…', 'Remove', 'Delete…']);
    expect(await icons(actions)).toEqual(['star', 'pencil', 'x', 'trash']);
    await actions.getByRole('menuitem', { name: 'Rename…', exact: true }).click();
    const rename = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await expect(rename).toContainText('Links to and from a.md are not updated.');
    await rename.getByLabel('File name').fill('c.md');
    await rename.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(rename).toHaveCount(0);
    expect(await disk.kind(page, 'c.md')).toBe('file');
    expect(await disk.kind(page, 'a.md')).toBeNull();
    await expect(page.locator('#recent .recent-open')).toHaveText(['c.md']);
    await expect(page.locator('#recent').getByRole('button', { name: 'Actions for c.md', exact: true })).toBeFocused();
    await fileAction(page, 'c.md', 'Delete…');
    const deleting = page.getByRole('dialog', { name: 'Delete c.md?', exact: true });
    await expect(deleting).toContainText('c.md is deleted permanently and does not go to the Recycle Bin.');
    await deleting.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#recent')).toContainText('Your recent files will appear here.');
    expect(await disk.kind(page, 'c.md')).toBeNull();
    expect(await disk.read(page, 'b.md')).toBe('B');
  });

  test('a remembered folder without permission asks for it by name', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');
    await page.goto('/tests/browser/app/#/home');
    await page.evaluate(() => {
      const handle = FileSystemDirectoryHandle.prototype as any;
      handle.queryPermission = async () => 'prompt';
      handle.requestPermission = async () => 'denied';
    });
    await page
      .getByRole('group', { name: 'Recent folders' })
      .getByRole('button', { name: 'project', exact: true })
      .click();
    await expect(page.locator('#notice')).toContainText('WenPad needs permission to open project.');
  });

  test('New file with a name in use, in any letter case, offers to open that file', async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B' });
    await openFromFolder(page, 'a.md');
    await folderPanel(page).getByRole('button', { name: 'Actions for project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New file', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New file', exact: true });
    await dialog.getByLabel('File name').fill('B.md');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    const exists = page.getByRole('dialog', { name: 'File already exists', exact: true });
    await expect(exists).toContainText('b.md already exists in project.');
    await exists.getByRole('button', { name: 'Open it', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('b.md');
    await expect(editor(page)).toHaveText('B');
    expect(await disk.read(page, 'b.md')).toBe('B');
  });

  test("the Folder panel reads Current Folder, then the folder as a row whose ⋯ acts on the whole folder", async ({ page }) => {
    await useFolder(page, { 'a.md': 'A', 'b.md': 'B' });
    await openFromFolder(page, 'a.md');
    const panel = folderPanel(page);
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('Current Folder');
    await expect(panel.locator('.folder-name')).toHaveText('project');
    // The folder's ⋯ and the current file's show without hovering; another file's waits for the mouse.
    const more = panel.getByRole('button', { name: 'Actions for project', exact: true });
    await expect(more).toHaveCSS('opacity', '1');
    await expect(panel.getByRole('button', { name: 'Actions for a.md', exact: true })).toHaveCSS('opacity', '1');
    await expect(panel.getByRole('button', { name: 'Actions for b.md', exact: true })).toHaveCSS('opacity', '0');
    await more.click();
    await expect(page.getByRole('menu', { name: 'Actions for project' }).getByRole('menuitem'))
      .toHaveText(['New file', 'New folder', 'Refresh']);
  });

  test('Save as… in the File changed on disk dialog writes a new file and leaves the changed one', async ({ page }) => {
    await useFolder(page, { 'a.md': 'one' });
    await page.addInitScript(() => {
      (window as any).showSaveFilePicker = async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
        return dir.getFileHandle('copy.md', { create: true });
      };
    });
    await page.reload();
    await openFromFolder(page, 'a.md');
    await editor(page).fill('mine');
    await disk.write(page, 'a.md', 'theirs');
    await save(page);
    const dialog = page.getByRole('dialog', { name: 'File changed on disk', exact: true });
    await dialog.getByRole('button', { name: 'Save as…', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('copy.md');
    await expect(page.locator('#save-state')).toHaveText('Saved');
    expect(await disk.read(page, 'copy.md')).toBe('mine');
    expect(await disk.read(page, 'a.md')).toBe('theirs');
  });

  test('Open file on a file inside a folder WenPad has opened it as part of that folder', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': 'A' });
    await page.getByRole('button', { name: 'Open folder', exact: true }).click();
    const chooser = page.getByRole('dialog', { name: 'Open a file in project', exact: true });
    await expect(chooser).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(chooser).toHaveCount(0);
    await pickFromFolder(page, 'docs/a.md');
    await openFile(page);
    await expect(page.locator('#document-title')).toHaveText('a.md');
    await expect(folderPanel(page).getByRole('button', { name: 'a.md', exact: true })).toHaveAttribute('aria-current', 'true');
    await page.goto('/tests/browser/app/#/home');
    await expect.poll(() => recentRows(page)).toEqual([['a.md', 'project › docs']]);
  });

  test('a file opened on its own becomes part of its folder once the folder is opened', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': 'A', 'b.md': 'B' });
    // b.md is closed, so only its stored draft moves; a.md is open with changes.
    await pickFromFolder(page, 'b.md');
    await openFile(page);
    await expect(page.locator('#document-title')).toHaveText('b.md');
    await closeOpenFile(page, 'b.md');
    await expect(page.locator('#home')).toBeVisible();
    await pickFromFolder(page, 'docs/a.md');
    await openFile(page);
    await editor(page).fill('mine');
    await expectDraftSaved(page);
    await expect(page.locator('#repository-panel')).toContainText('This file was opened on its own');
    await page.goto('/tests/browser/app/#/home');
    await expect.poll(() => recentRows(page)).toEqual([['a.md', ''], ['b.md', '']]);
    await openFromFolder(page, 'docs/a.md');
    await expect(editor(page)).toHaveText('mine');
    await expect(page.locator('#disk-change')).toBeHidden();
    await page.getByRole('button', { name: 'Version history', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Version history', exact: true }).locator('li')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.goto('/tests/browser/app/#/home');
    await expect.poll(() => recentRows(page)).toEqual([['a.md', 'project › docs'], ['b.md', 'project']]);
    await page.locator('#recent').getByRole('button', { name: 'b.md', exact: true }).click();
    await expect(editor(page)).toHaveText('B');
    await expect(folderPanel(page).getByRole('button', { name: 'b.md', exact: true })).toHaveAttribute('aria-current', 'true');
  });

  test('one Escape closes the folder chooser with text in its search box', async ({ page }) => {
    await useFolder(page, { 'readme.md': '# Readme' });
    await page.getByRole('button', { name: 'Open folder', exact: true }).click();
    const chooser = page.getByRole('dialog', { name: 'Open a file in project', exact: true });
    await chooser.getByRole('searchbox', { name: 'Search project', exact: true }).fill('read');
    await page.keyboard.press('Escape');
    await expect(chooser).toHaveCount(0);
  });
});

test('Remove from recent warns for browser-only files and deletes the draft', async ({ page }) => {
  await newFile(page);
  await editor(page).fill('only here');
  await expectDraftSaved(page);
  await page.goto('/tests/browser/app/#/home');
  await expect(page.locator('#recent .recent-row').filter({ hasText: 'Untitled file' }).locator('.recent-state')).toHaveText('Not saved yet');
  await fileAction(page, 'Untitled file', 'Remove');
  const dialog = page.getByRole('dialog', { name: 'Remove Untitled file?', exact: true });
  await expect(dialog).toContainText("This file is only in this app. Removing it deletes it. This can't be undone.");
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('#recent')).not.toContainText('Untitled file');
});

test('a relative link in Preview stays in WenPad for a file opened on its own', async ({ page }) => {
  await home(page);
  await offerFile(page, Buffer.from('[Setup](setup.md)\n'), 'notes.md');
  await page.getByRole('button', { name: 'Open file', exact: true }).click();
  await expect(editor(page)).toBeVisible();
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const address = page.url();
  await readable(page).getByRole('link', { name: 'Setup', exact: true }).click();
  await expect(page.locator('#notice')).toContainText('Target unavailable without a file opened from a folder.');
  expect(page.url()).toBe(address);
});

test('no Git or GitHub controls appear in the web app', async ({ page }) => {
  const banned = /\bcommit|github|repositor/i;
  await page.goto('/tests/browser/app/#/home');
  await expect(page.locator('#home')).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(banned);
  await page.getByRole('button', { name: 'Main menu', exact: true }).click();
  expect(await page.locator('#home-menu').innerText()).not.toMatch(banned);
  await page.keyboard.press('Escape');
  await newFile(page);
  const texts = await page.evaluate(() => [...document.querySelectorAll('#workspace button, #workspace summary, #workspace [title], #workspace [aria-label]')]
    .map(el => [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label')].join(' ')));
  expect(texts.filter(text => banned.test(text))).toEqual([]);
});

test.describe('drafts backup', () => {
  chromiumOnly();

  test('a drafts backup places each draft as in its folder and numbers a name already taken', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': 'A' });
    await openFromFolder(page, 'docs/a.md');
    await expectDraftSaved(page);
    for (let i = 0; i < 2; i++) {
      await newFile(page);
      await expectDraftSaved(page);
    }
    await home(page);
    await homeMenu(page, 'Export drafts');
    const backup = await written(page, () =>
      page.getByRole('dialog', { name: 'Export drafts' }).getByRole('button', { name: 'Export backup' }).click());
    expect(Object.keys(unzipSync(backup.bytes)).sort())
      .toEqual(['Untitled file (2).md', 'Untitled file.md', 'project/docs/a.md', 'wenpad-drafts.json']);
  });
});

test.describe('images from the device', () => {
  chromiumOnly();

  test('go beside the document under their own name, numbered when it is taken', async ({ page }) => {
    await useFolder(page, { 'docs/a.md': '', 'docs/shot.png': [1] });
    await openFromFolder(page, 'docs/a.md');
    await editor(page).click();
    await page.evaluate((selector) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([2])], 'shot.png', { type: 'image/png' }));
      document.querySelector(selector)!
        .dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, EDITOR);
    await expect(editor(page)).toHaveText('![shot](<shot (2).png>)');
    expect(await disk.kind(page, 'docs/shot (2).png')).toBe('file');
    await expect(folderPanel(page).getByRole('button', { name: 'shot (2).png', exact: true })).toBeVisible();
    const chooser = page.waitForEvent('filechooser');
    await menu(page, 'Insert', 'Image', 'From device…');
    await (await chooser).setFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([3]) });
    await expect(editor(page)).toHaveText('![shot](<shot (2).png>)![photo](<photo.jpg>)');
    expect(await disk.kind(page, 'docs/photo.jpg')).toBe('file');
  });
});
