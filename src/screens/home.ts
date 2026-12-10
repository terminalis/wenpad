import { icon, iconMarkup } from '../ui/icons';
import type { DevicePreferences, Preferences } from '../preferences';
import type { DraftSummary } from '../documents/drafts';
import { whenLabel } from '../documents/labels';
import { recentFolder } from '../sources/info';
import { homeFolders, sourceInfo } from '../sources/registry';
import { brand, button, el, iconButton } from '../ui/dom';
import { fileTile } from '../ui/file-tile';
import { homeMenu } from '../ui/home-menu';
import { favouriteCard } from '../ui/favourite-card';
import { choiceMenu, moreButton, PopupMenu, type MenuItem } from '../ui/popup-menu';
import { extensions } from '../extensions';
const stateLabels = { local: 'Not saved yet', unsaved: 'Unsaved changes', saved: 'Saved' };
const recentListMarkup = '<div class="recent-head" aria-hidden="true"><span>Name</span><span>State</span>'
  + '<span>Last opened</span></div><ul class="recent-list"></ul>';
/** A Recently worked on row, which Favourites' list view shares: the whole row opens the file, and `more` is its ⋯. */
function recentRow(row: DraftSummary, open: () => void, more: HTMLElement) {
  const info = row.identity.kind === 'source' ? sourceInfo(row.identity.sourceId) : undefined;
  const state = row.identity.kind === 'local' ? 'local' : row.unsaved ? 'unsaved' : 'saved';
  const where = recentFolder(row.identity, info) || (extensions.fileFolder?.(row.identity) ?? '');
  // The name button stretches over the whole row, so the row opens the file; ⋯ sits above it.
  const name = el('span', { className: 'recent-name' }, button(row.title, open, 'recent-open'));
  if (where) name.append(el('span', { className: 'recent-folder' }, icon('folder'), el('span', { textContent: where })));
  // State and time sit in their own columns on wide screens and share a line under the name on phones.
  const status = el('span', { className: 'recent-state' },
    el('span', { className: 'state-mark' }, ...(state === 'saved' ? [icon('check')] : [])),
    stateLabels[state]);
  status.dataset.state = state;
  return el('li', { className: 'recent-row' }, fileTile(row.fileType, row.title), name,
    el('span', { className: 'recent-details' }, status,
      el('span', { className: 'recent-when', textContent: whenLabel(row.lastOpened) })), more);
}
/** Where focus goes when Home is redrawn: back to the control that had it or, when its file has left that list, to the
 * ⋯ of the file after it, else the one before. */
export function focusTargets(active: Element | null) {
  const item = active?.closest('.recent-row, .favourite-card');
  const near = [item?.nextElementSibling, item?.previousElementSibling]
    .map(next => next?.querySelector('.file-more')?.id);
  return [active?.id, ...near].filter((id): id is string => !!id);
}
type FavouritesSort = NonNullable<Preferences['homeFavouritesSort']>;
const favouriteSorts: [FavouritesSort, string][] = [
  ['title-asc', 'Title, A to Z'], ['title-desc', 'Title, Z to A'],
  ['opened-desc', 'Last opened, newest first'], ['opened-asc', 'Last opened, oldest first'],
];
const byTitle = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
function sortFavourites(rows: DraftSummary[], order: FavouritesSort) {
  const sorted = [...rows].sort((a, b) => order.startsWith('title') ? byTitle(a.title, b.title) : a.lastOpened - b.lastOpened);
  return order.endsWith('desc') ? sorted.reverse() : sorted;
}
// The welcome band's backdrop: a faint editor window describing WenPad in YAML, coloured with the editor's own
// syntax classes (comments, strings, true/false and numbers; keys and list items stay plain, as in the editor).
const snippetLines = [
  '<span class="syntax-comment"># WenPad: an IDE? A word processor? It\'s just plain text</span>',
  'name: <span class="syntax-string">"WenPad"</span>',
  'edits: <span class="syntax-string">"Markdown, notes, code and config files"</span>',
  'saves: <span class="syntax-string">"straight back to the file you opened"</span>',
  'account: <span class="syntax-keyword">false</span>  <span class="syntax-comment"># no account needed</span>',
  'drafts: <span class="syntax-string">"kept in this app until you save"</span>',
  'offline: <span class="syntax-keyword">true</span>',
  'history: <span class="syntax-number">20</span>  <span class="syntax-comment"># recent saves of each file</span>',
  'languages:',
  '  - Markdown',
  '  - plain text',
  '  - JSON',
  '  - YAML',
  '  - CSS',
];
const snippet = '<div class="home-art" aria-hidden="true"><div class="snippet">'
  + '<div class="snippet-bar"><span class="snippet-tile">YAML</span>wenpad.yaml</div><pre>'
  + snippetLines.map((line, i) => `<span class="snippet-number">${i + 1}</span>${line}`).join('\n')
  + '</pre></div></div>';
const storageNote = 'Unsaved changes are kept in this app. Save to keep them in a file.';
interface HomeActions {
  new: () => void;
  open(): void;
  openFolder(): void;
  openRecentFolder(id: string): void;
  removeFolder(id: string): void;
  switch(id: string): void;
  home(): void;
  remove(id: string): void;
  favourite(id: string, favourite: boolean): void;
  rename(id: string): void;
  deleteFile(id: string): void;
}
/** Makes a file's ⋯, with an id of its own in each list. */
type ActionsButton = (row: DraftSummary, list: 'favourite' | 'recent') => HTMLElement;
/** The welcome band, with the landing's warm colour: New file, Open file, Open folder and the recent folders. */
function welcome(folders: ReturnType<typeof homeFolders>, firstVisit: boolean, actions: HomeActions) {
  const create = button('New file', () => actions.new(), 'primary'),
    open = button('Open file', actions.open),
    folder = button('Open folder', actions.openFolder);
  create.prepend(icon('plus'));
  open.prepend(icon('file-text'));
  folder.prepend(icon('folder'));
  const copy = el('div', { className: 'home-welcome-copy' },
    el('div', { className: 'document-actions' }, create, open, folder));
  if (folders.length) {
    const label = el('span', { id: 'folders-label', textContent: 'Recent folders' });
    const group = el('div', { id: 'folders', role: 'group' }, label);
    group.setAttribute('aria-labelledby', 'folders-label');
    for (const row of folders) {
      const chip = button(row.label, () => actions.openRecentFolder(row.id), 'folder-open');
      chip.prepend(icon('folder'));
      group.append(el('span', { className: 'folder-chip' }, chip,
        iconButton('x', `Remove ${row.label} from Home`, () => actions.removeFolder(row.id), 'folder-remove')));
    }
    copy.append(group);
  } else if (firstVisit) copy.append(el('p', { className: 'reassurance', textContent: 'No account needed.' }));
  return el('div', { className: 'home-welcome', innerHTML: snippet }, copy);
}
/** Favourites as cards, or Recently worked on's rows, in the order chosen from Sort; this device keeps both. */
function favourites(rows: DraftSummary[], prefs: DevicePreferences, actions: HomeActions, actionsButton: ActionsButton) {
  const files = el('div', { id: 'favourites' });
  const show = () => {
    const { homeFavouritesView = 'grid', homeFavouritesSort = 'opened-desc' } = prefs.value;
    const sorted = sortFavourites(rows, homeFavouritesSort), list = homeFavouritesView === 'list';
    if (list) {
      files.className = '';
      files.innerHTML = recentListMarkup;
      files.querySelector('.recent-list')!.append(...sorted.map(row =>
        recentRow(row, () => actions.switch(row.id), actionsButton(row, 'favourite'))));
    } else {
      files.className = 'favourite-grid';
      files.replaceChildren(...sorted.map(row =>
        favouriteCard(row, () => actions.switch(row.id), actionsButton(row, 'favourite'))));
    }
    const label = list ? 'Show as grid' : 'Show as list';
    viewButton.replaceChildren(icon(list ? 'layout-grid' : 'list'));
    Object.assign(viewButton, { ariaLabel: label, title: label });
  };
  const viewButton = iconButton('list', '', () => {
    void prefs.save({ homeFavouritesView: prefs.value.homeFavouritesView === 'list' ? 'grid' : 'list' });
    show();
  }, 'favourite-view');
  const sortMenu = new PopupMenu('Sort favourites', 'favourite-sort-menu', { alignEnd: true });
  const sortButton = iconButton('arrows-up-down', 'Sort favourites', () =>
    choiceMenu(sortMenu, sortButton, favouriteSorts, prefs.value.homeFavouritesSort ?? 'opened-desc', order => {
      void prefs.save({ homeFavouritesSort: order });
      show();
    }), 'favourite-sort');
  sortButton.setAttribute('aria-haspopup', 'menu');
  sortButton.setAttribute('aria-expanded', 'false');
  show();
  return el('section', { className: 'home-favourites' },
    el('div', { className: 'favourites-head' }, el('h2', { textContent: 'Favourites' }),
      el('div', { className: 'favourite-tools' }, viewButton, sortButton, sortMenu.element)),
    files);
}
/** Recently worked on. `limit` shows as many files as the main menu's Home options say, or all of them once Show all is
 * pressed. */
function recent(rows: DraftSummary[], failed: boolean, hasFolders: boolean, prefs: DevicePreferences,
  actions: HomeActions, actionsButton: ActionsButton) {
  const files = el('div', { id: 'recent' });
  const section = el('section', { className: 'recent-section', innerHTML: '<h2>Recently worked on</h2>'
    + `<p class="storage-note">${iconMarkup('info-circle')}<span>${storageNote}</span></p>` }, files);
  if (failed)
    files.append('Recent work could not be loaded.', button('Refresh recent work', actions.home));
  else if (!rows.length)
    files.innerHTML = `<div class="empty">${iconMarkup('files')}`
      + '<strong>Your recent files will appear here.</strong>'
      + (hasFolders ? '' : '<span>So will the folders you open and the files you star.</span>')
      + '</div>';
  else {
    files.innerHTML = recentListMarkup;
    files.querySelector('.recent-list')!.append(...rows.map(row =>
      recentRow(row, () => actions.switch(row.id), actionsButton(row, 'recent'))));
  }
  const listed = [...files.querySelectorAll<HTMLElement>('.recent-row')];
  const count = el('span');
  let expanded = false;
  const more = el('p', { className: 'recent-more' }, count, button('Show all', () => {
    const revealed = listed.findIndex(row => row.hidden);
    expanded = true;
    limit();
    listed[revealed]?.querySelector<HTMLButtonElement>('.recent-open')?.focus();
  }));
  if (listed.length) files.append(more);
  const limit = () => {
    const { homeRecentLimit = 'all' } = prefs.value;
    const shown = expanded || homeRecentLimit === 'all'
      ? listed.length
      : Math.min(homeRecentLimit, listed.length);
    listed.forEach((row, i) => { row.hidden = i >= shown; });
    count.textContent = `Showing ${shown} of ${listed.length}`;
    more.hidden = shown === listed.length;
  };
  return { section, limit };
}
export function home(prefs: DevicePreferences, rows: DraftSummary[], actions: HomeActions, failed = false) {
  // One ⋯ menu serves every file on Home, filled for the file whose ⋯ opens it. Delete… is offered only in a
  // folder: WenPad cannot delete a file opened on its own, and Remove deletes one kept only in WenPad.
  const fileMenu = new PopupMenu('File actions', 'file-menu', { alignEnd: true });
  const actionsButton: ActionsButton = (row, list) => {
    const items = (): MenuItem[] => {
      const info = row.identity.kind === 'source' ? sourceInfo(row.identity.sourceId) : undefined;
      return [
        ['Favourite', 'star', () => actions.favourite(row.id, !row.favourite), row.favourite],
        ['Rename…', 'pencil', () => actions.rename(row.id)],
        ['Remove', 'x', () => actions.remove(row.id)],
        ...(info?.kind === 'folder' && info.open
          ? [['Delete…', 'trash', () => actions.deleteFile(row.id)]] as MenuItem[] : []),
      ];
    };
    return Object.assign(moreButton(fileMenu, row.title, items, 'file-more'), { id: `${list}-actions-${row.id}` });
  };
  const folders = homeFolders(), starred = rows.filter(r => r.favourite);
  const band = welcome(folders, !rows.length && !folders.length, actions);
  const { section, limit } = recent(rows, failed, folders.length > 0, prefs, actions, actionsButton);
  // Empty sections are left out rather than explained.
  const favouriteSection = starred.length ? favourites(starred, prefs, actions, actionsButton) : null;
  const header = el('header', { className: 'home-header', innerHTML: brand('#/home')
    + '<button type="button" class="home-menu-trigger" aria-label="Main menu" title="Main menu">'
    + `${iconMarkup('menu-2')}</button>` });
  const screen = el('div', { id: 'home' }, header,
    el('main', {}, band, el('div', { className: 'home-content' }, ...(favouriteSection ? [favouriteSection] : []), section)));
  // Home options from the main menu hide parts in place, so a change shows at once and the menu stays open.
  const applyOptions = () => {
    const { homeFavourites, homeFolders } = prefs.value;
    favouriteSection?.toggleAttribute('hidden', homeFavourites === false);
    band.querySelector('#folders')?.toggleAttribute('hidden', homeFolders === false);
    limit();
  };
  applyOptions();
  const trigger = header.querySelector<HTMLButtonElement>('.home-menu-trigger')!;
  screen.append(homeMenu(trigger, prefs, { refresh: actions.home, applyHomeOptions: applyOptions }), fileMenu.element);
  extensions.home?.(header, band.querySelector<HTMLElement>('.document-actions')!);
  return screen;
}
