// @vitest-environment jsdom
import { expect, test } from 'vitest';
import type { WenPadController } from '../../src/editor/controller';
import { diskJoin } from '../../src/sources/disk';
import { openResources } from '../../src/ui/tools-dialogs';
import { memoryDisk } from '../disk-stand-in';
import { useDom } from '../native/stand-ins';

test('Open on a folder image hands its file to the system, not a blob: page', () => {
  useDom();
  const stand = memoryDisk({ 'img/a.png': 'png' }), root = 'C:\\project';
  const controller = { getFileType: () => 'markdown' } as WenPadController;
  openResources(controller, '![a](img/a.png)', {
    resolve: url => url, open: async () => null, file: url => diskJoin(root, url),
  });
  const dialog = document.body;
  expect(dialog.querySelector('a[href^="blob:"]')).toBeNull();
  [...dialog.querySelectorAll('button')].find(button => button.textContent === 'Open')!.click();
  expect(stand.disk.openExternally).toHaveBeenCalledWith(diskJoin(root, 'img/a.png'));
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
