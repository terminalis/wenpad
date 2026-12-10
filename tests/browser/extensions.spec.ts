import { test, expect, type Page } from '@playwright/test';
import {
  EDITOR,
  chromiumOnly,
  closeOpenFile,
  command,
  editor,
  expectDraftSaved,
  home,
  menu,
  notice,
  offerFile,
  openFromFolder,
  openText,
  pastFocusGuard,
  useFolder,
  written,
} from './kit';

const APP = '/src/app.ts';
const REGISTRY = '/src/sources/registry.ts';

/** Stands in for the desktop extensions: save answers with `answer`, and every call is recorded on window. */
const extend = (page: Page, answer: 'saved' | 'discarded' | 'cancelled' | null) =>
  page.addInitScript((answer) => {
    const calls = { save: [] as { reason: string; titles: string[] }[], changed: [] as unknown[] };
    Object.assign(window, {
      extensionCalls: calls,
      testExtensions: {
        save: async (docs: { title: string }[], reason: string) => {
          calls.save.push({ reason, titles: docs.map((doc) => doc.title) });
          return answer;
        },
        changed: async (_source: unknown, change: unknown) => { calls.changed.push(change); },
      },
    });
  }, answer);
const calls = (page: Page) => page.evaluate(() => (window as any).extensionCalls as { save: unknown[]; changed: unknown[] });

test('Save goes to the extension, and null falls back to writing the file', async ({ page }) => {
  await extend(page, null);
  await openText(page, 'one', 'notes.md');
  await editor(page).fill('two');
  const file = await written(page, () => page.locator('#save-file').click());
  expect(file.name).toBe('notes.md');
  expect(file.bytes.toString()).toBe('two');
  expect(await page.evaluate(() => (window as any).testDisk.writes.length)).toBe(1);
  expect((await calls(page)).save).toEqual([{ reason: 'save', titles: ['notes.md'] }]);
});

test('Close asks the extension, and "discarded" deletes the draft', async ({ page }) => {
  await extend(page, 'discarded');
  await openText(page, 'one', 'kept.md');
  await editor(page).fill('two');
  await expectDraftSaved(page);
  await closeOpenFile(page, 'kept.md');
  await expect(page.locator('#home')).toBeVisible();
  await expect(page.locator('#recent')).not.toContainText('kept.md');
  expect((await calls(page)).save).toEqual([{ reason: 'close', titles: ['kept.md'] }]);
});

test('Close stays open when the extension cancels', async ({ page }) => {
  await extend(page, 'cancelled');
  await openText(page, 'one', 'kept.md');
  await editor(page).fill('two');
  await expectDraftSaved(page);
  await closeOpenFile(page, 'kept.md');
  await expect.poll(async () => (await calls(page)).save).toEqual([{ reason: 'close', titles: ['kept.md'] }]);
  await pastFocusGuard(page);
  await expect(page.locator('#document-title')).toHaveText('kept.md');
  await expect(editor(page)).toHaveText('two');
  await expect(page.locator('#home')).toBeHidden();
});

test.describe('changes to a folder', () => {
  chromiumOnly();

  test('Rename, delete, a first save and an added image each report one change', async ({ page }) => {
    await extend(page, null);
    await page.addInitScript(() => {
      (window as any).showSaveFilePicker = async () => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
        return dir.getFileHandle('d.md', { create: true });
      };
    });
    await useFolder(page, { 'a.md': 'A' });
    await openFromFolder(page, 'a.md');

    await page.locator('#document-title').click();
    const rename = page.getByRole('dialog', { name: 'Rename file', exact: true });
    await rename.getByLabel('File name').fill('c.md');
    await rename.getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.locator('#document-title')).toHaveText('c.md');

    await editor(page).fill('B text');
    await menu(page, 'File', 'Save as…');
    await expect(page.locator('#document-title')).toHaveText('d.md');
    await expect(page.locator('#save-state')).toHaveText('Saved');

    await editor(page).click();
    await page.evaluate((selector) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([2])], 'shot.png', { type: 'image/png' }));
      document.querySelector(selector)!
        .dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
    }, EDITOR);
    await expect(editor(page)).toContainText('![shot](<shot.png>)');

    await command(page, 'Delete file…');
    await page.getByRole('dialog', { name: 'Delete d.md?', exact: true })
      .getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.locator('#home')).toBeVisible();

    expect((await calls(page)).changed).toEqual([
      { kind: 'move', from: 'a.md', to: 'c.md' },
      { kind: 'add', path: 'd.md' },
      { kind: 'create', path: 'shot.png' },
      { kind: 'delete', path: 'd.md' },
    ]);
  });

  test('Comparing a file shows Diff against the given text', async ({ page }) => {
    await useFolder(page, { 'a.md': 'here' });
    await home(page);
    await page.evaluate(async ([app, registry]) => {
      const { compareFile } = await import(app);
      const { addFolder } = await import(registry);
      const project = await (await navigator.storage.getDirectory()).getDirectoryHandle('project');
      await compareFile(await addFolder(project as any), 'a.md', 'there', 'GitHub');
    }, [APP, REGISTRY]);
    await expect(page.locator('#document-title')).toHaveText('a.md');
    await expect(notice(page)).toContainText('Temporary comparison: GitHub');
    await expect(page.locator('.diff-line')).toHaveText(['1−there', '1+here']);
  });
});

test('Files handed over together all join Open Files and the first one shows', async ({ page }) => {
  await home(page);
  await offerFile(page, 'one', 'first.md');
  await offerFile(page, 'two', 'second.md');
  await page.evaluate(async (app) => {
    const { openHandles } = await import(app);
    const [first] = await (window as any).showOpenFilePicker();
    const [second] = await (window as any).showOpenFilePicker();
    await openHandles([first, second]);
  }, APP);
  await expect(page.locator('#document-title')).toHaveText('first.md');
  await expect(page.locator('#open-documents button').filter({ hasText: /^(first|second)\.md$/ })).toHaveText(['first.md', 'second.md']);
});
