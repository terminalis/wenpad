// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import type { WenPadController } from '../../src/editor/controller';
import { diskJoin } from '../../src/sources/disk';
import { openComparison, openResources } from '../../src/ui/tools-dialogs';
import { memoryDisk } from '../disk-stand-in';
import { useDom } from '../native/stand-ins';

test('Open on a folder image hands its file to the system, not a blob: page, and can be used again', async () => {
  useDom();
  const stand = memoryDisk({ 'img/a.png': 'png' }), root = 'C:\\project';
  const controller = { getFileType: () => 'markdown' } as WenPadController;
  openResources(controller, '![a](img/a.png)', {
    resolve: url => url, open: async () => null, file: url => diskJoin(root, url),
  });
  const dialog = document.body;
  expect(dialog.querySelector('a[href^="blob:"]')).toBeNull();
  const open = [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Open')!;
  open.click();
  expect(stand.disk.openExternally).toHaveBeenCalledWith(diskJoin(root, 'img/a.png'));
  await vi.waitFor(() => expect(open.disabled).toBe(false));
});

test('An image of a type the system is not handed shows the refusal, and never opens as text', async () => {
  useDom();
  const stand = memoryDisk({ 'img/a.bmp': 'bmp' }), root = 'C:\\project', opened: string[] = [];
  const refusal = 'WenPad opens only PNG, JPEG, GIF, SVG, WebP and AVIF images in another app.';
  vi.mocked(stand.disk.openExternally).mockRejectedValueOnce(refusal);
  const controller = { getFileType: () => 'markdown' } as WenPadController;
  openResources(controller, '![a](img/a.bmp)', {
    resolve: url => url, open: async path => { opened.push(path); return null; }, file: url => diskJoin(root, url),
  });
  [...document.body.querySelectorAll('button')].find(button => button.textContent === 'Open')!.click();
  expect(stand.disk.openExternally).toHaveBeenCalledWith(diskJoin(root, 'img/a.bmp'));
  await vi.waitFor(() => expect(document.body.querySelector('.resource-note')?.textContent).toBe(refusal));
  expect(opened).toEqual([]);
});

test('Open on a folder document still opens it in WenPad', async () => {
  useDom();
  const stand = memoryDisk({ 'notes/b.md': 'b' }), root = 'C:\\project', opened: unknown[][] = [];
  const controller = { getFileType: () => 'markdown' } as WenPadController;
  openResources(controller, '[b](notes/b.md#top)', {
    resolve: url => url.split('#')[0], open: async (path, section) => { opened.push([path, section]); return null; },
    file: url => diskJoin(root, url.split('#')[0]),
  });
  [...document.body.querySelectorAll('button')].find(button => button.textContent === 'Open')!.click();
  await Promise.resolve();
  expect(opened).toEqual([['notes/b.md', 'top']]);
  expect(stand.disk.openExternally).not.toHaveBeenCalled();
});

test('Compare files shows Diff against the chosen file', async () => {
  useDom();
  let picker: HTMLInputElement | undefined;
  const click = vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
    picker = this as HTMLInputElement;
  });
  const setComparison = vi.fn();
  openComparison({ setComparison } as unknown as WenPadController);
  click.mockRestore();
  expect(picker!.type).toBe('file');
  Object.defineProperty(picker, 'files', { value: [new File([new TextEncoder().encode('Chosen líne\n')], 'b.md')] });
  picker!.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(setComparison).toHaveBeenCalledWith('Chosen líne\n', 'b.md'));
});
