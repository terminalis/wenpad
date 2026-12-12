import { button, closeButton, dialogShell, el, field, fileDialog } from './dom';
import { icon, type IconName } from './icons';
import { keyCapRow, keyNames, shortcuts } from './shortcuts';
/** A point of a Help topic: its heading, then a sentence or two. */
type Point = [heading: string, text: string];
const topics: Record<string, Point[]> = {
  'Editing': [
    ['Edit is the source', "Edit changes the file's exact text, and Undo and Redo cover every change."],
    ['Find and replace', 'Find searches this file in any view. Replace works in Edit.'],
    ['Hidden toolbar items', 'Every toolbar command is in the menus too, many with a keyboard shortcut.'],
  ],
  'Preview and Diff': [
    ['Both are read-only', 'Preview and Diff never change the file; Edit does.'],
    ['Preview', 'Shows Markdown and HTML as a page, with maths, Mermaid diagrams, emoji shortcodes and front matter, '
      + "as common Markdown renderers do. Syntax it doesn't support stays as text. Code and HTML never run."],
    ['Diff', 'Shows what changed since the file was opened or last saved.'],
    ['Compare files', 'Tools › Compare files… shows another file in Diff instead, until you clear it.'],
  ],
  'Saving and recovery': [
    ['Save', 'Writes back to the file you opened, and stops if the file changed on disk.'],
    ['Save as', 'Writes a new file.'],
    ['Unsaved changes', 'Kept in this app until you save. Quitting asks about every unsaved file.'],
    ['In a git repository',
      'Save also commits, with a message that says what changed; Preferences › Git sets how it starts.'],
    ['Version history', "Lists a repository file's commits, and keeps up to 20 saves of any other file in this app."],
  ],
  'GitHub': [
    ['Signing in', "Choose GitHub's mark at the right of the header, on Home or in a file. WenPad shows a code: "
      + 'copy it, choose Open GitHub, then paste the code there.'],
    ['Only your own codes', 'Enter only a code WenPad showed you, never one someone gives you: anyone can start a '
      + "sign-in that GitHub shows as WenPad's."],
    ['Clone', 'Clone repository, on Home and in File › Open, copies a repository into a new folder in the folder '
      + 'you choose.'],
    ['Sync', 'In the Folder panel and the File menu. Sync saves first, lists the files GitHub has changed, then '
      + "brings GitHub's changes in and sends yours."],
    ['Both changed the same lines', 'You keep one version; the other stays in Version history.'],
    ['On GitHub or not yet', 'The status footer says whether the open file is on GitHub; the Folder panel counts '
      + "the edited files that aren't yet."],
    ['Publish', 'A repository with no remote offers Publish to GitHub instead of Sync.'],
    ['Workflow files', 'Changes to them are saved but left out of commits unless you choose Allow workflow '
      + 'changes…, which the save dialog and a refused Sync offer.'],
    ['Disconnect', 'Disconnect GitHub, in the account menu, forgets the sign-in on this computer. To revoke it, go '
      + 'to Settings › Applications on GitHub.'],
  ],
  'Markdown syntax': [
    ['What WenPad reads', 'Common Markdown, with tables, task lists, alerts and footnotes.'],
    ['Insert', 'The Insert menu adds templates, symbols, heading links, footnotes, alerts and more.'],
  ],
};
const cheatSheet: [string, string][] = [
  ['Heading', '# Heading 1\n## Heading 2'],
  ['Bold, italic, strikethrough', '**bold** *italic* ~~struck~~'],
  ['Inline code', '`code`'],
  ['Link', '[text](https://example.com)'],
  ['Image', '![alt text](https://example.com/image.png)'],
  ['Bulleted list', '- item\n- item'],
  ['Numbered list', '1. first\n2. second'],
  ['Task list', '- [ ] to do\n- [x] done'],
  ['Quote', '> quoted text'],
  ['Alert', '> [!NOTE]\n> Useful information'],
  ['Code block', '```js\nconsole.log(1);\n```'],
  ['Table', '| A | B |\n| --- | --- |\n| 1 | 2 |'],
  ['Footnote', 'Text[^1]\n\n[^1]: The note'],
  ['Maths', 'Inline $E = mc^2$, or on its own lines:\n$$\n\\sum_{i=1}^{n} i\n$$'],
  ['Diagram', '```mermaid\ngraph LR\n  A --> B\n```'],
  ['Emoji', ':smile: :+1: :tada:'],
  ['Front matter (top of the file)', '---\ntitle: My page\n---'],
  ['Horizontal rule', '---'],
  ['Line break', 'End a line with a backslash\\'],
  ['Comment (hidden in Preview)', '<!-- note to self -->'],
];
function cheatSheetTable() {
  const table = el('table', { className: 'cheat-sheet' });
  table.innerHTML = '<thead><tr><th scope="col">To get</th><th scope="col">Type</th></tr></thead>';
  const body = table.createTBody();
  for (const [label, syntax] of cheatSheet) {
    const row = body.insertRow();
    row.insertCell().textContent = label;
    row.insertCell().append(el('pre', { textContent: syntax }));
  }
  return table;
}
/** Help's topics on the left and the chosen one's points on the right; `chosen` runs after a topic is picked. */
function helpTopics(body: HTMLElement, chosen = () => {}) {
  const nav = el('nav', { ariaLabel: 'Help topics' }), content = el('div', { className: 'help-topic' });
  const show = (title: string) => {
    content.replaceChildren(...topics[title].flatMap(([heading, text]) =>
      [el('h3', { textContent: heading }), el('p', { textContent: text })]));
    if (title === 'Markdown syntax') content.append(cheatSheetTable());
    for (const item of nav.querySelectorAll('button')) item.ariaPressed = String(item.textContent === title);
  };
  nav.append(...Object.keys(topics).map(title => button(title, () => { show(title); chosen(); })));
  body.classList.add('help-topics');
  body.append(nav, content);
  show('Editing');
  return {
    /** Keeps the tallest topic's height, within the window, so switching topic moves nothing. Run once shown. */
    fit() {
      content.style.minHeight =
        `${Math.max(...Object.keys(topics).map(title => { show(title); return content.scrollHeight; }))}px`;
      show('Editing');
    },
  };
}
export function workspaceHelpDialog(host: HTMLElement, signal: AbortSignal) {
  const existing = host.querySelector<HTMLDialogElement>('.help-dialog');
  if (existing) { existing.querySelector<HTMLElement>('h2')?.focus(); return existing; }
  const { dialog, heading, titleRow, body } = dialogShell('WenPad Help', 'help-dialog');
  const lifecycle = new AbortController();
  const close = (restoreFocus = true) => {
    lifecycle.abort();
    dialog.close();
    dialog.remove();
    if (restoreFocus) {
      const workspace = host.closest('#workspace');
      const menu = workspace?.querySelector<HTMLElement>('.menus > details:last-child > summary');
      menu?.focus();
      // Hidden menus cannot take focus; the menu toggle is where hiding them sends it. On phones that
      // toggle is hidden and the Menus button stands in.
      const toggle = workspace?.querySelector<HTMLElement>('.toolbar-menu-toggle');
      if (document.activeElement !== menu) toggle?.focus();
      if (document.activeElement !== menu && document.activeElement !== toggle)
        workspace?.querySelector<HTMLElement>('#menus-toggle')?.focus();
    }
  };
  const help = helpTopics(body, () => keepInView());
  titleRow.append(closeButton(() => close()));
  heading.classList.add('dialog-drag-handle');
  heading.tabIndex = 0;
  heading.title = 'Drag to move. Use arrow keys when focused.';
  const move = (x: number, y: number) => {
    const bounds = dialog.getBoundingClientRect(), edge = 16;
    dialog.style.margin = '0';
    dialog.style.inset = 'auto';
    dialog.style.left = Math.max(edge, Math.min(x, window.innerWidth - bounds.width - edge)) + 'px';
    dialog.style.top = Math.max(edge, Math.min(y, window.innerHeight - bounds.height - edge)) + 'px';
  };
  const keepInView = () => {
    const bounds = dialog.getBoundingClientRect();
    move(bounds.x, bounds.y);
  };
  let drag: { id: number; x: number; y: number } | undefined;
  heading.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    heading.focus({ preventScroll: true });
    const bounds = dialog.getBoundingClientRect();
    drag = { id: event.pointerId, x: event.clientX - bounds.x, y: event.clientY - bounds.y };
    heading.setPointerCapture(event.pointerId);
    heading.classList.add('dragging');
  });
  heading.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) move(event.clientX - drag.x, event.clientY - drag.y);
  });
  const stopDrag = () => { drag = undefined; heading.classList.remove('dragging'); };
  heading.addEventListener('pointerup', stopDrag);
  heading.addEventListener('pointercancel', stopDrag);
  heading.addEventListener('lostpointercapture', stopDrag);
  heading.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    const bounds = dialog.getBoundingClientRect(), step = event.shiftKey ? 40 : 10;
    move(bounds.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
      bounds.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0));
  });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  });
  signal.addEventListener('abort', () => close(false), { once: true, signal: lifecycle.signal });
  window.addEventListener('resize', keepInView, { signal: lifecycle.signal });
  host.append(dialog);
  dialog.show();
  help.fit();
  heading.focus({ preventScroll: true });
  return dialog;
}
/** Getting Started's steps: an icon, a short title and one line each. */
const steps: [name: IconName, title: string, text: string][] = [
  ['file-plus', 'Start a file', 'Create a new file, or open one from your device. Every file opens in Edit.'],
  ['pencil', 'Write', 'Type, or use the toolbar and menus. Undo covers every change.'],
  ['file-text', 'Check it', 'Preview shows the page and Diff what changed. Neither changes the file.'],
  ['folder', 'Work in a folder', 'Open a folder to browse and edit its files.'],
  ['help', 'Look things up', 'WenPad Help and Keyboard shortcuts are in the Help menu.'],
];
/** How WenPad keeps your files, under Getting Started's steps. */
const yourFiles: [label: string, text: string][] = [
  ['Your files', 'Stay on your device, and go to GitHub only when you sync or publish a repository.'],
  ['Saving', 'Save writes back to the file you opened; Save as writes a new file. In a git repository, Save also commits.'],
  ['Unsaved changes', 'Kept in this app until you save.'],
];
export function gettingStarted() {
  fileDialog('Getting Started', body => body.append(
    el('ul', { className: 'start-steps' }, ...steps.map(([name, title, text]) =>
      el('li', {}, icon(name), el('div', {}, el('strong', { textContent: title }), el('p', { textContent: text }))))),
    el('h3', { textContent: 'Your files' }),
    el('dl', { className: 'start-files' }, ...yourFiles.flatMap(([label, text]) =>
      [el('dt', { textContent: label }), el('dd', { textContent: text })]))),
  { className: 'start-dialog', info: true });
}
/** Every release, newest first: its name, its date and its changes. */
const releases: [name: string, date: string, changes: string[]][] = [
  ['WenPad 1.0.2', '12 December 2026', [
    "The Flatpak's ID is now com.wenpad.wenpad.",
  ]],
  ['WenPad 1.0.1', '11 December 2026', [
    "Starting a repository no longer erases an existing .gitignore that isn't saved as UTF-8.",
    "Deleting a folder now says when a git repository's history would go with it.",
    'Selected text, the current view and diagrams are easier to see in the dark theme.',
    'Starting a second clone just after cancelling one no longer brings the first one back.',
    'Pressing Enter twice when renaming a file no longer says the new name already exists.',
  ]],
  ['WenPad 1.0.0', '8 December 2026', [
    'The first release, for Windows from the Microsoft Store and for Linux as a Flatpak.',
    'In a git repository, saving also commits, with a message that says what changed.',
    'Sign in to GitHub to clone, sync and publish your repositories.',
  ]],
];
export function whatsNew() {
  fileDialog("What's new", body => body.append(...releases.map(([name, date, changes], index) =>
    el('details', { className: 'release', open: index === 0 },
      el('summary', {}, el('strong', { textContent: name }), el('small', { textContent: date })),
      el('ul', {}, ...changes.map(change => el('li', { textContent: change })))))),
  { className: 'releases-dialog', info: true });
}
/** A table per menu of each command and its keys, with a search across names and keys. */
export function keyboardShortcuts() {
  return fileDialog('Keyboard shortcuts', body => {
    const input = el('input', { type: 'search' }), results = el('div');
    const render = () => {
      const query = input.value.toLowerCase();
      const found = shortcuts.filter(({ label, keys }) =>
        (label + ' ' + keyNames(keys).join(' ')).toLowerCase().includes(query));
      results.replaceChildren(...[...new Set(found.map(shortcut => shortcut.menu))].map(menu => {
        const table = el('table', { className: 'shortcut-table' });
        for (const { label, keys } of found.filter(shortcut => shortcut.menu === menu)) {
          const row = table.insertRow();
          row.insertCell().textContent = label;
          row.insertCell().append(keyCapRow(keys));
        }
        return el('section', {}, el('h3', { textContent: menu }), table);
      }));
      if (!found.length) results.append(el('p', { textContent: 'No shortcut matches.' }));
    };
    input.oninput = render;
    body.append(field('Search assigned shortcuts', input), results);
    render();
  }, { className: 'shortcuts-dialog', info: true });
}

/** Home's Help: the workspace's topics and points in a dialog of its own. */
export function helpDialog() {
  let help!: ReturnType<typeof helpTopics>;
  fileDialog('WenPad Help', body => { help = helpTopics(body); }, { className: 'help-dialog', info: true });
  help.fit();
}
