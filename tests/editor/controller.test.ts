// @vitest-environment jsdom
import { commandRegistry, type CommandId } from '@/commands';
import { InsertDialogs } from '../../src/ui/insert-dialogs';
import { openAttributions } from '../../src/ui/tools-dialogs';
import { buttonNamed, field, openDialog, useDom } from '../native/stand-ins';
import { mount } from './mount';
it('combined_untrusted_html_link_image_keeps_exact_markdown_source', () => {
  const source =
    '# Untrusted\r\n\r\n<script>window.bad=true</script>\r\n<a href="https://example.com" data-raw-html="script">window.reviewProbe=1</a>\r\n<img src="x" onerror="window.bad=true">\r\n\r\n[bad](javascript:alert%281%29) ![bad](javascript:alert%281%29)\r\n';
  const { controller, session, host } = mount(source), rendered = document.createElement('div');
  controller.setMode('preview');
  controller.renderReadOnly(source, rendered);
  for (const element of [host, rendered]) {
    expect(element.querySelector('script,iframe,embed,object,[onerror],[onclick],[srcdoc]')).toBeNull();
    for (const url of element.querySelectorAll('[href],[src]'))
      expect(url.getAttribute('href') || url.getAttribute('src') || '').not.toMatch(/^\s*(javascript|vbscript|data):/i);
  }
  controller.setMode('markdown');
  expect(session.current).toEqual({ revision: 0, source });
});
it('toolbar state at the caret comes from the parse of the current source', () => {
  const cases = [['# h', 'heading'], ['- a', 'bulletList'], ['> q', 'blockQuote'], ['**b**', 'bold']] as const;
  for (const [source, command] of cases) {
    const { controller } = mount(source);
    controller.goToSource(3);
    expect(controller.commandState(command).selected, source).toBe(true);
    expect(controller.commandState('italic').selected, source).toBe(false);
    expect(controller.blockLabel(), source).toBe(command === 'heading' ? 'Heading 1' : 'Paragraph');
  }
});
it('refuses device images outside a folder it can save to, and inserts the saved paths inside one', async () => {
  const { controller, session } = mount('');
  const notices: string[] = [], image = new File(['x'], 'shot.png', { type: 'image/png' });
  controller.subscribeNotice(message => notices.push(message));
  await controller.insertDeviceImages([image]);
  expect(notices).toEqual(['Images from this device can be added only to Markdown files in a folder WenPad can save to.']);
  controller.setImageSaver(async files => files.map(file => 'img/' + file.name));
  expect(controller.canInsertDeviceImages()).toBe(true);
  await controller.insertDeviceImages([image]);
  expect(session.current.source).toBe('![shot](<img/shot.png>)');
});
it('marks the list button of the nearest list item only', () => {
  const cases = [
    ['- [ ] a', 6, 'taskList'], ['- a\n- [ ] b', 10, 'taskList'], ['- [x] a\n- b', 10, 'bulletList'],
    ['> - a', 5, 'bulletList'], ['- a\n  1. b', 10, 'orderedList'],
  ] as const;
  for (const [source, at, list] of cases) {
    const { controller } = mount(source);
    controller.goToSource(at);
    expect((['bulletList', 'orderedList', 'taskList'] as const).filter(id => controller.commandState(id).selected), source)
      .toEqual([list]);
  }
});
it('Edit shows Markdown emphasis from the parse of the text it draws, and none in code files', () => {
  const { controller, host, markdown } = mount('**a** *b* ~~c~~ ~d~\n# h\n- [x] t\n- [ ] u');
  const styled = (kind: string) =>
    [...host.querySelectorAll('.wenpad-editor-md-' + kind)].map(span => span.textContent).join('');
  expect(['strong', 'emph', 'strike', 'heading', 'list-item-style'].map(styled))
    .toEqual(['a', 'b', 'cd', '# h', '- x- ']);
  // The edit that closes the emphasis shows it at once.
  markdown.view.dispatch(markdown.view.state.tr.insertText(' **e*', 20));
  markdown.view.dispatch(markdown.view.state.tr.insertText('*', 25));
  expect(styled('strong')).toBe('ae');
  controller.setFileType('javascript');
  expect(host.querySelector('[class*="wenpad-editor-md-"]')).toBeNull();
});
it('Edit colours a code file unless syntax highlighting is off, and shows tabs when asked', () => {
  const { controller, host } = mount('let\ta');
  const drawn = (name: string) => [...host.querySelectorAll('.' + name)].map(span => span.textContent);
  controller.setFileType('javascript');
  expect(drawn('syntax-keyword')).toEqual(['let']);
  expect(drawn('visible-tab')).toEqual([]);
  controller.setDisplaySettings({ syntaxHighlighting: false, whitespace: true });
  expect(drawn('syntax-keyword')).toEqual([]);
  expect(drawn('visible-tab')).toEqual(['\t']);
});
it('shows the details of one link at a time', () => {
  const { host } = mount('[a](https://example.com/a) [b](https://example.com/b)');
  for (const link of host.querySelectorAll('.source-link-target'))
    link.dispatchEvent(new Event('mouseover', { bubbles: true }));
  expect([...document.querySelectorAll('.link-details span')].map(span => span.textContent))
    .toEqual(['https://example.com/b']);
});
it('Find marks a Preview match across elements, and clearing it restores the content exactly', () => {
  const { controller, host } = mount('one **two** three', 'preview');
  const content = host.querySelector('[data-readable]')!, before = content.cloneNode(true);
  controller.highlightFind(controller.findSnapshot(), [{ from: 2, to: 6 }, { from: 8, to: 10 }], 1);
  expect([...content.querySelectorAll('mark')].map(mark => [mark.className, mark.textContent]))
    .toEqual([['find-match', 'e '], ['find-match', 'tw'], ['find-current', 'th']]);
  controller.clearFind();
  expect(content.isEqualNode(before)).toBe(true);
});
it('a relative link clicked in Preview opens inside WenPad and the window does not navigate', () => {
  const { controller, host } = mount('[Setup](docs/setup.md#install) [Up](../notes.md) [Web](https://example.com/)', 'preview');
  const opened: string[] = [];
  controller.setLinkOpener(href => opened.push(href));
  const click = (target: Element, type = 'click', button = 0) => {
    let prevented = false;
    // Records whether WenPad kept the default, then keeps it so jsdom does not try to navigate.
    document.addEventListener(type, event => { prevented = event.defaultPrevented; event.preventDefault(); }, { once: true });
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button }));
    return prevented;
  };
  const link = (name: string) => [...host.querySelectorAll('[data-readable] a')].find(a => a.textContent === name)!;
  expect(click(link('Setup'))).toBe(true);
  expect(click(link('Up'), 'auxclick', 1)).toBe(true);
  expect(click(link('Web'))).toBe(false);
  link('Setup').dispatchEvent(new Event('mouseover', { bubbles: true }));
  expect(click(document.querySelector('.link-details a')!)).toBe(true);
  expect(opened).toEqual(['docs/setup.md#install', '../notes.md', 'docs/setup.md#install']);
});
it('every command that changes text is refused in Preview and while composing', () => {
  const source = 'one **two**\n\n| A | B |\n| - | - |\n| C | D |\n';
  const changing = (Object.keys(commandRegistry) as CommandId[]).filter(id => id !== 'copy' && id !== 'selectAll');
  const refused = (t: ReturnType<typeof mount>) => {
    const before = t.session.current, stats = t.session.historyStats;
    for (const command of changing) {
      expect(t.controller.commandState(command).disabled, command).toBe(true);
      expect(t.controller.execute(command), command).toBe(false);
    }
    expect(t.session.current).toBe(before);
    expect(t.session.historyStats).toEqual(stats);
  };
  const preview = mount(source);
  preview.controller.selectSource(source.indexOf('C'));
  preview.controller.execute('bold');
  preview.controller.setMode('preview');
  refused(preview);
  const composing = mount(source);
  composing.controller.selectSource(source.indexOf('C'));
  composing.controller.execute('bold');
  composing.markdown.view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  refused(composing);
});
it('an insert dialog refuses to apply to text changed since it opened', () => {
  useDom();
  const changes: [string, (t: ReturnType<typeof mount>) => void][] = [
    ['revision', t => t.session.applyWriteSource(t.session.current.source + '!', 'command', t.controller.getSelection())],
    ['mode', t => { t.controller.setMode('preview'); t.controller.setMode('markdown'); }],
    ['type', t => { t.controller.setFileType('text'); t.controller.setFileType('markdown'); }],
    ['selection', t => t.controller.goToSource(t.session.current.source.length)],
  ];
  for (const [change, make] of changes) {
    const t = mount('alpha'), dialogs = new InsertDialogs(t.controller);
    t.controller.selectSource(2);
    dialogs.open('link');
    field('URL').value = 'https://x';
    make(t);
    const before = t.session.current.source;
    buttonNamed('Insert', openDialog()!)!.click();
    expect(openDialog()!.querySelector('[role="alert"]')!.textContent, change).toContain('changed');
    expect(t.session.current.source, change).toBe(before);
    dialogs.dispose();
  }
  const attributionChanges: [string, (t: ReturnType<typeof mount>) => void][] = [
    changes[0], ['preview', t => t.controller.setMode('preview')],
  ];
  for (const [change, make] of attributionChanges) {
    const t = mount('original');
    openAttributions(t.controller, () => {});
    buttonNamed('Credit line', openDialog()!)!.click();
    const title = field('Title of the work');
    title.value = 'Supplied project';
    title.dispatchEvent(new Event('input'));
    make(t);
    const before = t.session.current.source;
    buttonNamed('Insert', openDialog()!)!.click();
    expect(openDialog()!.querySelector('[role="alert"]')!.textContent, change).toContain('changed');
    expect(t.session.current.source, change).toBe(before);
    openDialog()!.remove();
  }
});
