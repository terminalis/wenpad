// @vitest-environment jsdom
import { Parser, Renderer } from '@/parser';
import { mount } from './mount';
import { unsupportedSyntax } from '@/supported-syntax';
function rendered(source: string) {
  const el = document.createElement('div');
  el.innerHTML = new Renderer().render(new Parser().parse(source));
  return el;
}
it.each(['<br>', '<br class="x">', '<div>hello</div>', 'hello <b>world</b>'])('general HTML stays restricted: %s', source => expect(unsupportedSyntax(source)).not.toEqual([]));
it.each(['hello  \nworld\n\nnext', 'hello\\\nworld\n\nnext', '**hello\nworld**\n\nnext'])('maps the following block after an inline break: %s', source => {
  const t = mount(source + '\n\nlast', 'preview');
  t.controller.goToSource(source.indexOf('next'));
  expect(t.controller.getMode()).toBe('markdown');expect(t.markdown.view.state.selection.$from.parent.textContent).toBe('next');
  expect(t.controller.getSelection().sourceAnchor).toBe(source.indexOf('next'));
});
it('Preview find separates hard-break text and refuses replacement', () => {
  const t = mount('hello  \nworld\n\nnext', 'preview');
  const snapshot = t.controller.findSnapshot();
  expect(snapshot.text).toContain('hello\nworld');
  expect(snapshot.text).not.toContain('helloworld');
  const start = snapshot.text.indexOf('world');
  expect(t.controller.replaceFind(snapshot, [{from:start, to:start+5}], 'earth')).toBe(false);
  expect(rendered(t.session.current.source).querySelector('p')?.textContent).toBe('hello\nworld');
  expect(t.session.current).toEqual({source: 'hello  \nworld\n\nnext', revision: 0});
});


it('image plain alt preserves literal Markdown punctuation, spacing and code payload after edits', () => {
  const original = '![literal \\*stars\\* and ` a  b ` plus \\`ticks\\`](missing.png "A \\"quote\\" \\\\ title")\n\nnext';
  const t = mount(original, 'preview');
  t.controller.setMode('markdown');
  const end=t.markdown.view.state.doc.content.size-1; t.markdown.view.dispatch(t.markdown.view.state.tr.insertText('!',end));
  t.controller.setMode('preview');
  const img=t.host.querySelector('.ww-mode img[src]')!;
  expect(img.getAttribute('alt')).toBe('literal *stars* and a  b plus `ticks`');
  expect(img.getAttribute('title')).toBe('A "quote" \\ title');
  t.controller.setMode('markdown');t.controller.setMode('preview');
  expect(t.host.querySelector('.ww-mode img[src]')?.getAttribute('alt')).toBe('literal *stars* and a  b plus `ticks`');
  t.controller.setMode('markdown');t.controller.execute('undo');expect(t.session.current.source).toBe(original);
});
it('large inline-code payload survives Edit changes, Preview and exact undo', () => {
  const payload = '`a'.repeat(150000);
  const original = '`` ' + payload + ' ``\n\nnext';
  const t = mount(original, 'preview');
  t.controller.setMode('markdown');
  const end = t.markdown.view.state.doc.content.size - 1;
  t.markdown.view.dispatch(t.markdown.view.state.tr.insertText('!', end));
  t.controller.setMode('preview');
  expect(t.session.current.source.endsWith('next!')).toBe(true);
  expect(rendered(t.session.current.source).querySelector('code')?.textContent).toBe(payload);
  t.controller.setMode('markdown'); t.controller.setMode('preview');
  expect(t.controller.isEditable()).toBe(false);
  t.controller.setMode('markdown'); t.controller.execute('undo');
  expect(t.session.current.source).toBe(original);
});
it.each(['hello  \nworld', 'hello\\\nworld'])('hard-break copy and visible plain text separate words: %s', source => {
  const t = mount(source, 'preview');
  const paragraph=t.host.querySelector('[data-readable] p')!;const range=document.createRange();range.selectNodeContents(paragraph);
  const selection=window.getSelection()!;selection.removeAllRanges();selection.addRange(range);
  const copied = new Map<string, string>();
  const event = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: {
    clearData: () => copied.clear(),
    setData: (type: string, value: string) => copied.set(type, value),
  } });
  paragraph.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(copied.get('text/plain')).toBe('hello\nworld');
  expect(copied.get('text/html')).toContain('hello<br>world');
  expect(t.controller.visibleText()).toBe('hello\nworld\n');
  expect(t.session.current).toEqual({ source, revision: 0 });
});

it('a file type change redraws Preview as a new display, so Find takes no stale matches', () => {
  const t = mount('# Title\n\nalpha and alpha', 'preview');
  const snapshot = t.controller.findSnapshot();
  expect(t.controller.validFind(snapshot)).toBe(true);
  t.controller.setFileType('text');
  expect(t.controller.validFind(snapshot)).toBe(false);
});
