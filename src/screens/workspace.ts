import { fileDescriptor, fileTypeForName } from '../documents/file-types';
import type { DraftStatus } from '../documents/drafts';
import { folderOf, pathOf, unsaved, type OpenDocument } from '../documents/open-document';
import { saveState } from '../documents/save-state';
import type { Mode } from '../documents/types';
import { WenPadController } from '../editor/controller';
import { defaultDisplay, type DisplaySettings } from '../editor/display';
import { extensions } from '../extensions';
import type { DevicePreferences } from '../preferences';
import { basename } from '../sources/paths';
import { diskChangeBanner } from '../ui/disk-change';
import { brand, button, el, iconButton, markUnsaved, narrow, notice, onDocumentClick, segmented } from '../ui/dom';
import { nameDialog, renameDialog } from '../ui/file-actions';
import { FindBar } from '../ui/find-bar';
import { icon } from '../ui/icons';
import { editorActions, Menus } from '../ui/menus';
import { PopupMenu } from '../ui/popup-menu';
import { keysFor, pressed, shortcutHint, shortcuts } from '../ui/shortcuts';
import { EditorControls } from '../ui/toolbar/controls';
import { documentZoom } from '../ui/toolbar/toolbar';
import { fileStatistics, type FolderLinks } from '../ui/tools-dialogs';
import { versionHistoryButton } from '../ui/version-history';
import { openFileRow } from './open-files';
import { listenForPrint, printDocument } from './print';
import {
  copyablePath, copyPath, modeNames, openHistory, showDetails, toggleFavourite, workspaceCommands,
  type WorkspaceActions,
} from './workspace-commands';
import { wireFolder } from './workspace-folder';
/** What #draft-status says for each autosave state but an error, which names its cause. */
const draftStatusText: Record<Exclude<DraftStatus['kind'], 'error'>, string> = {
  saved: 'Saved on this device',
  saving: 'Saving on this device…',
  pending: 'Changes waiting to save on this device',
  conflict: 'A newer draft is stored on this device. '
    + 'Export your work or save a recovery copy to keep both versions.',
};
/** Sets attributes that reflect no string property: aria-controls and the like. */
const attrs = <T extends Element>(element: T, values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values)) element.setAttribute(name, value);
  return element;
};
export class Workspace {
  readonly element = el('section', { id: 'workspace' });
  readonly controller = new WenPadController();
  readonly document: OpenDocument;
  readonly controls: EditorControls;
  readonly find: FindBar;
  readonly menus: Menus;
  private subscriptions: (() => void)[] = [];
  private abort = new AbortController();
  readonly signal = this.abort.signal;
  private pauseTimer?: ReturnType<typeof setTimeout>;
  readonly fileMenu = new PopupMenu('File actions', 'folder-row-menu', { alignEnd: true });
  readonly unfolded: Set<string>;
  private left = !narrow.matches;
  private right = this.left;
  focus = false;
  folderLinks?: FolderLinks;
  constructor(
    doc: OpenDocument,
    readonly documents: OpenDocument[],
    readonly prefs: DevicePreferences,
    readonly actions: WorkspaceActions
  ) {
    this.document = doc;
    this.unfolded = new Set([doc.session.id]);
    this.element.append(...this.markup());
    this.controller.mount(this.part('#editor'), doc.session, 'markdown', doc.fileType);
    this.find = new FindBar(this.controller);
    this.controls = new EditorControls(this.controller, () => this.find.open(),
      () => this.toggleMenus(), percent => { void prefs.save({ documentZoom: percent }); });
    this.part('#controls').append(this.controls.element);
    this.part('.writing-column').prepend(this.find.element);
    this.applyDisplay();
    // Diagrams take the appearance's colours; most preference changes leave it as it was.
    let appearance = prefs.appearance;
    this.subscriptions.push(prefs.subscribe(() => {
      this.applyPreferences();
      if (prefs.appearance === appearance) return;
      appearance = prefs.appearance;
      void this.controller.redrawDiagrams();
    }));
    // Menus calls this before running any command, so the phone menu row closes once one is chosen.
    const commands = [...workspaceCommands(this), ...(extensions.commands?.(doc) ?? []), ...editorActions(this.controller, this.controls)];
    const chosen = () => { this.showPhoneMenus(false); this.controller.focusDocument(); };
    this.menus = new Menus(commands, chosen);
    this.menus.element.id = 'workspace-menus';
    this.part('.document-identity').append(this.menus.element);
    extensions.workspace?.(doc, this.part('.workspace-header-actions'), this.part('.editor-state'));
    this.subscriptions.push(
      // A tap outside the header closes the phone menu row, as menus and drawers already dismiss.
      onDocumentClick([this.part('.workspace-header')], () => this.showPhoneMenus(false)),
      this.controller.subscribeMode(mode => { doc.mode = mode; this.find.changed(); this.update(); }),
      this.controller.subscribeToolbar(() => { this.updateCaret(); this.centreCaret(); }),
      this.controller.subscribeNotice(notice),
      doc.session.subscribe(() => { this.update(); this.find.changed(); }),
      doc.autosave.subscribe(status => this.showDraftStatus(status))
    );
    narrow.addEventListener('change', () => {
      if (narrow.matches) this.left = this.right = false;
      this.layout();
    }, { signal: this.signal });
    listenForPrint(this.controller, doc, this.signal);
    this.showDiskChange();
    this.subscriptions.push(wireFolder(this));
    doc.session.endGroup();
    this.renderDocuments();
    this.update();
    // The current file's headings and the counts wait for typing to pause; a file that has just opened shows them at
    // once, its headings drawn with Open Files.
    clearTimeout(this.pauseTimer);
    this.updateStatistics();
    this.layout();
    window.addEventListener('keydown', e => this.onKeyDown(e), { signal: this.signal });
  }
  private part<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.element.querySelector<T>(selector)!;
  }
  private get identity() { return this.document.session.identity; }
  /** The header, tools row, side panels, writing column and recovery bar, wired to their commands. */
  private markup() {
    const doc = this.document, actions = this.actions, identity = this.identity;
    const title = Object.assign(button(doc.title, () => this.rename(doc)),
      { id: 'document-title', title: 'Rename file' });
    const favourite = Object.assign(iconButton('star', 'Add favourite', () => toggleFavourite(doc)),
      { id: 'favourite' });
    const detailsButton = Object.assign(
      iconButton('info-circle', 'File details', () => showDetails(doc)), { id: 'details' });
    const copy = Object.assign(iconButton('folder-symlink', 'Copy path', () => copyPath(doc)),
      { id: 'copy-path', hidden: copyablePath(doc) === null });
    const history = versionHistoryButton(identity.kind === 'source', () => openHistory(doc, this.controller));
    const save = Object.assign(button('Save', () => actions.save(false), 'primary'),
      { id: 'save-file', title: `Save (${shortcutHint(keysFor('save')!)})` });
    const flipMenus = () =>
      this.showPhoneMenus(!this.part('.workspace-header').classList.contains('menus-open'));
    const menusToggle = Object.assign(iconButton('menu-2', 'Menus', flipMenus),
      { id: 'menus-toggle', ariaExpanded: 'false' });
    attrs(menusToggle, { 'aria-controls': 'workspace-menus' });
    const header = el('header',
      { id: 'workspace-header', className: 'workspace-header', innerHTML: brand('#/home', true) },
      el('div', { className: 'document-identity' },
        el('div', { className: 'document-title-row' }, title, favourite, detailsButton, copy)),
      el('div', { className: 'workspace-header-actions' }, history,
        el('div', { className: 'save-split' }, save),
        menusToggle));

    const label = (text: string) => el('span', { className: 'panel-label', textContent: text });
    const files = Object.assign(iconButton('files', 'Files', () => this.toggle('left')),
      { id: 'documents-toggle' });
    files.prepend(icon('layout-sidebar-left-collapse'));
    files.append(' ', label('Files'));
    const folder = Object.assign(iconButton('folder', 'Folder', () => this.toggle('right')),
      { id: 'repository-toggle' });
    folder.prepend(label('Folder'), ' ');
    folder.append(icon('layout-sidebar-right-collapse'));
    attrs(files, { 'aria-controls': 'documents-panel' });
    attrs(folder, { 'aria-controls': 'repository-panel' });
    const modes = Object.entries(modeNames) as [Mode, string][];
    const view = segmented('Document view', modes, () => this.controller.getMode(),
      mode => this.controller.setMode(mode));
    modes.forEach(([mode], i) => { (view.children[i] as HTMLElement).dataset.mode = mode; });
    const preview = view.querySelector('[data-mode="preview"]')!;
    for (const event of ['mouseenter', 'focus'])
      preview.addEventListener(event, () => this.updatePreviewTooltip());
    const tools = el('div', { className: 'workspace-tools' }, files, view, folder);

    const documents = el('aside', { id: 'documents-panel', ariaLabel: 'Open Files' },
      el('h2', { textContent: 'Open Files' }), el('div', { id: 'open-documents' }), this.fileMenu.element);
    // Status only, with Focus its one button: the file on the left, its save state in the middle, and what needs
    // attention on the right.
    const status = el('div', { className: 'editor-status' },
      el('span', { id: 'file-type' }), el('span', { id: 'caret-status', hidden: true }), el('span', { id: 'file-stats' }));
    const state = el('div', { className: 'editor-state' }, el('span', { id: 'save-state' }));
    const focus = Object.assign(button('', () => this.toggle('focus')), { id: 'focus-toggle' });
    const report = el('div', { className: 'editor-report' }, el('span', { id: 'file-status', role: 'status' }), focus);
    const column = el('main', { className: 'writing-column' },
      el('div', { id: 'disk-change-host' }), el('div', { id: 'editor' }),
      el('footer', { className: 'editor-footer' }, status, state, report));
    const body = el('div', { className: 'workspace-body' }, documents, column,
      el('aside', { id: 'repository-panel', ariaLabel: 'Folder' }));
    // On narrow screens the dimmed area behind an open drawer is .workspace-body's own ::after overlay.
    body.addEventListener('click', event => {
      if (!narrow.matches || event.target !== event.currentTarget || !(this.left || this.right)) return;
      this.left = this.right = false;
      this.layout();
    });

    const recovery = el('div', { className: 'recovery-actions', hidden: true },
      el('p', { id: 'draft-status', role: 'status' }),
      Object.assign(button('Retry', () => void doc.autosave.flush()), { id: 'retry', hidden: true }),
      Object.assign(button('Save recovery copy', actions.recovery), { id: 'recovery-copy' }),
      Object.assign(button('Export recovery copy', actions.exportCopy), { id: 'status-export' }));
    const formatting = el('div', { className: 'formatting-row' }, el('div', { id: 'controls' }));
    return [header, formatting, tools, body, recovery];
  }
  // In a folder Rename renames the file on disk; elsewhere it names the title used for Save as and downloads.
  rename(doc: OpenDocument) {
    const folder = folderOf(doc);
    if (folder) renameDialog(pathOf(doc), (from, to) => this.actions.moveFile(folder, from, to));
    else nameDialog('Rename file', 'File name', 'Rename', doc.title, async title => {
      const fileType = /\.[^.]+$/.test(title) ? fileTypeForName(title) : doc.fileType;
      if (doc === this.document) this.controller.setFileType(fileType);
      const saved = await doc.autosave.updateMetadata({ title, fileType });
      this.renderDocuments();
      return saved ? null
        : 'Rename is kept in this session, but recovery storage could not be updated. '
          + 'Use the device status actions.';
    });
  }
  /** Phones (600px and narrower): the menu row is hidden behind the Menus button until opened. */
  private showPhoneMenus(open: boolean) {
    this.part('.workspace-header').classList.toggle('menus-open', open);
    this.part('#menus-toggle').setAttribute('aria-expanded', String(open));
  }
  /** Comments, syntax colours, whitespace and wrapping, from the saved preferences. */
  applyDisplay() {
    this.controller.setDisplaySettings(Object.fromEntries(Object.entries(defaultDisplay)
      .map(([key, value]) => [key, this.prefs.value[key as keyof DisplaySettings] ?? value])));
    this.find.changed();
  }
  private applyPreferences() {
    const prefs = this.prefs.value, header = this.part('.workspace-header');
    this.controller.setPreferences(prefs);
    this.controls.setVisibility(prefs);
    this.element.classList.toggle('hide-line-numbers', prefs.lineNumbers === false);
    const zoom = documentZoom(prefs.documentZoom);
    this.part('#editor').style.setProperty('--document-zoom', String(zoom / 100));
    this.controls.setZoom(zoom);
    const hidden = prefs.menusHidden === true;
    const moveFocus = hidden && header.contains(document.activeElement);
    header.classList.toggle('menus-hidden', hidden);
    this.controls.setMenusHidden(hidden);
    if (moveFocus) this.part('.toolbar-menu-toggle').focus();
    this.updateStatistics();
  }
  private showDraftStatus(status: DraftStatus) {
    const doc = this.document, title = this.part('#document-title'), star = this.part('#favourite');
    this.controller.setBaseline(doc.localBaseline);
    // A new title also renames the file in Open Files.
    if (title.textContent !== doc.title) { title.textContent = doc.title; this.renderDocuments(); }
    title.setAttribute('aria-label', 'Rename ' + doc.title);
    document.title = doc.title + ' — WenPad';
    const favourite = doc.favourite ? 'Remove favourite' : 'Add favourite';
    star.replaceChildren(icon(doc.favourite ? 'star-filled' : 'star'));
    Object.assign(star, { ariaLabel: favourite, ariaPressed: `${doc.favourite}`, title: favourite });
    this.part('#copy-path').hidden = copyablePath(doc) === null;
    this.part('#draft-status').textContent = status.kind === 'error'
      ? 'Draft could not be saved on this device. ' + status.message : draftStatusText[status.kind];
    this.part('.recovery-actions').hidden = status.kind !== 'error' && status.kind !== 'conflict';
    this.part('#retry').hidden = status.kind !== 'error';
    this.updateSaveState();
    if (!doc.diskChange) this.element.querySelector('#disk-change')?.remove();
  }
  private showDiskChange() {
    const host = this.part('#disk-change-host'), doc = this.document, identity = this.identity;
    host.replaceChildren();
    if (doc.diskChange && identity.kind === 'source')
      host.append(diskChangeBanner(basename(identity.path), this.actions.diskChoices(doc),
        () => this.showDiskChange()));
  }
  /** Save, Print, hide menus, Find, command search, and Escape out of Focus mode. */
  private onKeyDown(e: KeyboardEvent) {
    if (e.altKey || e.getModifierState('AltGraph') || e.isComposing) return;
    const run: Record<string, () => void> = {
      save: () => this.actions.save(false), print: () => void printDocument(this.controller, this.document, false),
      menus: () => this.toggleMenus(), find: () => this.find.open(), commands: () => this.menus.search(),
    };
    // A modal dialog keeps the menus as they are.
    const shortcut = shortcuts.find(({ id, keys }) => id in run && pressed(e, keys)
      && !(id === 'menus' && document.querySelector('dialog:modal')));
    if (shortcut) {
      e.preventDefault();
      if (!e.repeat) run[shortcut.id]();
      return;
    }
    const inDialog = e.target instanceof Element && e.target.closest('dialog');
    if (e.key === 'Escape' && this.focus && !this.element.querySelector('dialog[open]') && !inDialog)
      this.toggle('focus');
  }
  private renderDocuments() {
    this.part('#open-documents').replaceChildren(...this.documents.map(doc => openFileRow(doc, this)));
  }
  /** Draws the current file's row again, once typing pauses, for headings added, changed or removed. */
  private updateHeadings() {
    this.element.querySelector(`#open-documents [data-session="${this.document.session.id}"]`)
      ?.replaceWith(openFileRow(this.document, this));
  }
  private updatePreviewTooltip() {
    const button = this.part('[data-mode="preview"]');
    const description = this.controller.getPreviewDescription();
    button.title = description;
    button.setAttribute('aria-description', description);
  }
  private update() {
    const mode = this.controller.getMode();
    for (const b of this.element.querySelectorAll<HTMLElement>('[data-mode]'))
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
    if (mode === 'preview') this.updatePreviewTooltip();
    this.controls.refresh();
    this.updateCaret();
    this.part('#file-type').textContent = fileDescriptor(this.document.fileType)?.label ?? 'Text';
    clearTimeout(this.pauseTimer);
    this.pauseTimer = setTimeout(() => { this.updateHeadings(); this.updateStatistics(); }, 150);
    const current = this.document.fileStatusRevision === this.document.session.current.revision;
    this.part('#file-status').textContent = current ? this.document.fileStatus : '';
    this.updateSaveState();
  }
  private updateSaveState() {
    const doc = this.document;
    const state = saveState(doc.session.identity, doc.session.current, doc.localBaseline);
    this.part('#save-state').textContent = state;
    // Save stays enabled; it is only quieter once the file on disk matches.
    this.part('.save-split').classList.toggle('saved', state === 'Saved');
    const rows = this.element.querySelectorAll<HTMLElement>(
      '#open-documents button[aria-current="true"], #repository-panel .folder-row[aria-current="true"]'
    );
    for (const row of rows) markUnsaved(row, unsaved(doc));
  }
  private updateStatistics() {
    const stats = fileStatistics(this.document.session.current.source);
    const count = (n: number, noun: string) => `${n.toLocaleString('en-GB')} ${noun}${n === 1 ? '' : 's'}`;
    this.part('#file-stats').textContent = this.prefs.value.showStatsWhileTyping
      ? [count(stats.words, 'word'), count(stats.characters, 'character'), count(stats.lines, 'line'),
        count(stats.bytes, 'byte')].join(' · ')
      : count(stats.characters, 'character');
  }
  private updateCaret() {
    const caret = this.controller.caretPosition();
    const output = this.part('#caret-status');
    output.hidden = !caret;
    output.textContent = caret ? `Ln ${caret.line}, Col ${caret.column}` : '';
  }
  /** Typewriter scrolling: in Focus mode the typing line stays in the middle of the writing column. */
  private centreCaret() {
    if (!this.focus) return;
    const top = this.controller.caretTop();
    if (top === null) return;
    const column = this.part('.writing-column');
    const bounds = column.getBoundingClientRect();
    column.scrollTop += top - (bounds.top + bounds.height / 2);
  }
  fileStatus(text: string) {
    this.document.fileStatus = text;
    this.part('#file-status').textContent = text;
  }
  private toggleMenus() {
    this.menus.closeMenus();
    void this.prefs.save({ menusHidden: !this.prefs.value.menusHidden });
  }
  toggle(which: 'left' | 'right' | 'focus') {
    this[which] = !this[which];
    if (narrow.matches && which !== 'focus' && this[which])
      this[which === 'left' ? 'right' : 'left'] = false;
    this.layout();
  }
  private layout() {
    this.element.classList.toggle('hide-documents', !this.left);
    this.element.classList.toggle('hide-repository', !this.right);
    this.element.classList.toggle('focus-mode', this.focus);
    this.part('#documents-toggle').setAttribute('aria-expanded', String(this.left && !this.focus));
    this.part('#repository-toggle').setAttribute('aria-expanded', String(this.right && !this.focus));
    this.part('#focus-toggle').replaceChildren(icon(this.focus ? 'minimize' : 'focus-2'),
      this.focus ? 'Exit focus' : 'Focus');
    this.centreCaret();
  }
  restoreScroll() { this.part('.writing-column').scrollTop = this.document.scrollTop ?? 0; }
  dispose() {
    document.querySelector('#print-file')?.remove();
    this.document.scrollTop = this.part('.writing-column').scrollTop;
    clearTimeout(this.pauseTimer);
    this.abort.abort();
    this.subscriptions.forEach((fn) => fn());
    this.find.dispose();
    this.menus.dispose();
    this.fileMenu.dispose();
    this.controls.dispose();
    this.controller.dispose();
    this.element.remove();
  }
}
