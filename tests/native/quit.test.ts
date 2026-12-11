// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import type { OpenDocument } from '../../src/documents/open-document';

type Closing = (event: { preventDefault(): void }) => Promise<void>;
const listeners: Closing[] = [];
const app = vi.hoisted(() => ({
  saveDrafts: vi.fn(async () => true),
  unsavedFiles: vi.fn((): unknown[] => []),
  discardChanges: vi.fn(async () => {}),
  saveTools: {},
}));
const saveAll = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({ onCloseRequested: async (listener: Closing) => { listeners.push(listener); } }),
}));
vi.mock('../../src/app', () => app);
vi.mock('../../src/native/save', () => ({ saveAll }));

import { askBeforeQuitting } from '../../src/native/quit';

const docs = ['a.md', 'b.md'].map(title => ({ title })) as unknown as OpenDocument[];
const close = async () => {
  const event = { preventDefault: vi.fn() };
  await listeners[0](event);
  return event;
};

beforeEach(async () => {
  listeners.length = 0;
  vi.clearAllMocks();
  app.unsavedFiles.mockReturnValue([]);
  await askBeforeQuitting();
});

test('no unsaved files closes without asking', async () => {
  const event = await close();
  expect(saveAll).not.toHaveBeenCalled();
  expect(event.preventDefault).not.toHaveBeenCalled();
});

test('cancelling keeps the window open', async () => {
  app.unsavedFiles.mockReturnValue(docs);
  saveAll.mockResolvedValue('cancelled');
  const event = await close();
  expect(saveAll).toHaveBeenCalledWith(docs, 'quit', app.saveTools);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(app.discardChanges).not.toHaveBeenCalled();
});

test('discarding drops each unsaved document once and closes', async () => {
  app.unsavedFiles.mockReturnValue(docs);
  saveAll.mockResolvedValue('discarded');
  const event = await close();
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(app.discardChanges.mock.calls).toEqual([[docs[0]], [docs[1]]]);
});
