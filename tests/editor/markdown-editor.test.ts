// @vitest-environment jsdom
import { vi } from 'vitest';
import type { Transaction } from 'prosemirror-state';
import MarkdownEditor from '@/markdown-editor';
import { mount } from './mount';

describe('MarkdownEditor', () => {
  let editor: MarkdownEditor;
  const onSettled = vi.fn(), pastedImages = vi.fn();

  beforeEach(() => {
    editor = new MarkdownEditor({
      plugins: [], onSettled, pastedImages, selectedSource: () => '', pastedText: (_html, text) => text,
    });
    document.body.append(editor.el);
  });

  afterEach(() => {
    editor.destroy();
    editor.el.remove();
    vi.clearAllMocks();
  });

  it('shows each line of the text as one paragraph of text', () => {
    editor.setMarkdown('# myText\r\nnext\n');

    expect(editor.el.classList.contains('md-mode')).toBe(true);
    const lines = [...editor.view.dom.children].map((line) => line.tagName + ':' + line.textContent);
    expect(lines).toEqual(['DIV:# myText', 'DIV:next', 'DIV:']);
  });

  const paste = (text: string, files: File[] = []) => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(Object.assign(event, { clipboardData: { getData: () => text, files } }));
  };

  it('pastes plain text as lines and keeps the raw text for the source', () => {
    paste('a\r\nb');

    const tr: Transaction = onSettled.mock.lastCall![1][0];
    expect([tr.getMeta('rawPaste'), tr.getMeta('uiEvent')]).toEqual(['a\r\nb', 'paste']);
    expect(editor.view.state.doc.childCount).toBe(2);
  });

  it('hands on pasted image files, and only image files, when the paste has no text', () => {
    const image = new File(['x'], 'shot.png', { type: 'image/png' });
    paste('', [new File(['x'], 'notes.pdf', { type: 'application/pdf' }), image]);

    expect(pastedImages).toHaveBeenCalledWith([image]);
    expect(onSettled).not.toHaveBeenCalled();
  });
});

it('Preview refuses a drop', () => {
  const original = '\ufeff# Tasks\r\n\r\n- [ ] one\n\n```js\ncode\n```\n\n| A | B |\n| - | - |\n| C | D |';
  const { session, host } = mount(original, 'preview');
  const preview = host.querySelector<HTMLElement>('.wenpad-unsupported [data-readable]')!;
  const html = preview.innerHTML, stats = session.historyStats;
  const drop = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
    dataTransfer: { getData: (type: string) => (type === 'text/plain' ? 'dropped' : ''), files: [] },
  });
  preview.querySelector('li')!.dispatchEvent(drop);
  expect(drop.defaultPrevented).toBe(true);
  expect(session.current).toEqual({ source: original, revision: 0 });
  expect(session.historyStats).toEqual(stats);
  expect(preview.innerHTML).toBe(html);
});

it('dropped text arrives as plain lines in one undo step', () => {
  const { controller, session, markdown } = mount('teh');
  controller.setPreferences({
    automaticSubstitution: true, substitutions: [{ replace: 'teh', with: 'the', enabled: true }],
  });
  // jsdom lays nothing out: the drop lands at the end of the line.
  vi.spyOn(markdown.view, 'posAtCoords').mockReturnValue({ pos: 4, inside: -1, affinity: 1 });
  const data: Record<string, string> = { 'text/plain': '.\nnext', 'text/html': '<b>.</b><p>next</p>' };
  const drop = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), {
    dataTransfer: { getData: (type: string) => data[type] ?? '', files: [] }, clientX: 0, clientY: 0,
  });
  markdown.view.dom.firstElementChild!.dispatchEvent(drop);
  expect(drop.defaultPrevented).toBe(true);
  expect(session.current.source).toBe('teh.\nnext');
  expect([...markdown.view.dom.children].map(line => line.textContent)).toEqual(['teh.', 'next']);
  expect(controller.execute('undo')).toBe(true);
  expect(session.current.source).toBe('teh');
  expect(controller.execute('undo')).toBe(false);
});
