import { fileTypes, type FileType } from '../documents/file-types';
import { folderOf, pathOf, type OpenDocument } from '../documents/open-document';
import { saveState } from '../documents/save-state';
import type { Mode } from '../documents/types';
import { versionKey } from '../documents/versions';
import type { WenPadController } from '../editor/controller';
import { defaultDisplay } from '../editor/display';
import { extensions } from '../extensions';
import type { DevicePreferences } from '../preferences';
import type { FolderSource } from '../sources/folder';
import { locationText } from '../sources/info';
import { sourceInfoFor } from '../sources/registry';
import type { FileSource } from '../sources/types';
import type { DiskChoices } from '../ui/disk-change';
import { copyText, feedbackPage, legalPages, notice } from '../ui/dom';
import { detailsDialog, moveDialog } from '../ui/file-actions';
import { gettingStarted, keyboardShortcuts, whatsNew, workspaceHelpDialog } from '../ui/help';
import type { Action } from '../ui/menus';
import { openPreferences } from '../ui/preferences-dialog';
import { openAttributions, openComparison, openEmail, openResources, type FolderLinks } from '../ui/tools-dialogs';
import { toolbarGroups, toolbarLabel } from '../ui/toolbar/toolbar';
import { openVersionHistory } from '../ui/version-history';
import { printDocument } from './print';
/** What the workspace asks of the app. */
export interface WorkspaceActions {
  home(): void;
  createLocal(source: string, title: string): void;
  new: (type?: FileType) => void;
  open(): void;
  openFolder(): void;
  openPath(source: FileSource, path: string, section?: string): Promise<string | null>;
  createFile(source: FolderSource, path: string): void;
  createFolder(source: FolderSource, path: string): Promise<string | null>;
  moveFile(source: FolderSource, from: string, to: string): Promise<string | null>;
  deleteEntry(source: FolderSource, path: string, kind: 'file' | 'directory'): void;
  /** Shows an open file, at the heading with id `section` when one is given. */
  switch(id: string, section?: string): void;
  close(id: string): void;
  exportCopy(): void;
  save(saveAs: boolean): void;
  makeCopy(doc: OpenDocument): void;
  recovery(): void;
  diskChoices(doc: OpenDocument): DiskChoices;
}
interface CommandsHost {
  document: OpenDocument;
  controller: WenPadController;
  prefs: DevicePreferences;
  actions: Omit<WorkspaceActions, 'openPath' | 'createFile' | 'switch' | 'exportCopy' | 'recovery' | 'diskChoices'>;
  element: HTMLElement;
  /** Aborts when the workspace closes. */
  signal: AbortSignal;
  find: { open(): void };
  menus: { search(): void };
  folderLinks?: FolderLinks;
  /** Whether Focus mode is on. */
  focus: boolean;
  toggle(which: 'focus'): void;
  rename(doc: OpenDocument): void;
  applyDisplay(): void;
}
/** One command: its menu, id, label and action, then any other fields of Action. */
type Row = [menu: string, id: string, label: string, run: () => void, more?: Partial<Action>];
/** Each view's name: its button reads "Preview", its command "Preview view". */
export const modeNames: Record<Mode, string> = { markdown: 'Edit', preview: 'Preview', diff: 'Diff' };
export function moveToFolder(doc: OpenDocument, actions: Pick<WorkspaceActions, 'moveFile' | 'createFolder'>) {
  const folder = folderOf(doc);
  if (folder) moveDialog(folder, pathOf(doc), (from, to) => actions.moveFile(folder, from, to),
    path => actions.createFolder(folder, path));
}
export function toggleFavourite(doc: OpenDocument) {
  void doc.autosave.updateMetadata({ favourite: !doc.favourite });
}
/** What Copy path copies: the full path on disk where WenPad knows it, else the path in its folder; null for a file
 * with neither. */
export function copyablePath({ session: { identity } }: OpenDocument) {
  return extensions.diskPath?.(identity)
    ?? (identity.kind === 'source' && sourceInfoFor(identity)?.kind !== 'file' ? identity.path : null);
}
export function copyPath(doc: OpenDocument) {
  const path = copyablePath(doc);
  if (path !== null)
    copyText(path, 'Path copied.', 'Select the location in File details and copy it with your device shortcut.');
}
export function showDetails(doc: OpenDocument) {
  const { identity, current } = doc.session;
  detailsDialog({
    type: doc.fileType,
    source: current.source,
    location: extensions.diskPath?.(identity) ?? locationText(identity, sourceInfoFor(identity)),
    state: saveState(identity, current, doc.localBaseline),
  });
}
export function openHistory(doc: OpenDocument, controller: WenPadController) {
  const { identity } = doc.session;
  if (identity.kind !== 'source') return;
  const use = {
    compare: (text: string, label: string) => controller.setComparison(text, label),
    restore: (text: string) => controller.replaceSource(text),
  };
  void (extensions.history?.(doc, use) ?? Promise.resolve(false)).then(shown => {
    if (!shown) openVersionHistory(versionKey(identity.sourceId, identity.path), use);
  }, notice);
}
async function fullscreen(element: HTMLElement) {
  try {
    if (document.fullscreenElement === element) await document.exitFullscreen();
    else await element.requestFullscreen();
  } catch {
    notice('Full screen was declined. Focus mode remains available.');
  }
}
/** The File, View, Tools and Help commands, in command search order; editorActions adds the rest. */
export function workspaceCommands(host: CommandsHost): Action[] {
  const { document: doc, controller, prefs, actions, element } = host;
  const inFolder = { state: () => ({ disabled: !folderOf(doc) }) };
  const selected = (on: () => boolean) => ({ state: () => ({ selected: on() }) });
  const [privacy, terms, notices] = legalPages;
  const page = (id: string, [label, url]: readonly [string, string]): Row =>
    ['Help', id, label, () => void window.open(url, '_blank', 'noopener,noreferrer')];
  const display = ([
    ['showComments', 'Show comments'],
    ['syntaxHighlighting', 'Syntax highlighting'],
    ['whitespace', 'Show whitespace'],
    ['wordWrap', 'Word wrap'],
  ] as const).map(([key, label]): Row => {
    const on = () => prefs.value[key] ?? defaultDisplay[key];
    return ['View', key, label, () => { void prefs.save({ [key]: !on() }); host.applyDisplay(); }, selected(on)];
  });
  const groups = () => prefs.value.toolbarGroups ?? {}, items = () => prefs.value.toolbarItems ?? {};
  const toolbar = toolbarGroups.flatMap(({ id: group, label, items: ids }): Row[] => [
    ['View/Toolbar/' + label, 'toolbar-group-' + group, 'Show ' + label,
      () => void prefs.save({ toolbarGroups: { ...groups(), [group]: groups()[group] === false } }),
      selected(() => groups()[group] !== false)],
    ...ids.map((id): Row => ['View/Toolbar/' + label, 'toolbar-item-' + id, toolbarLabel(id),
      () => void prefs.save({ toolbarItems: { ...items(), [id]: items()[id] === false } }),
      selected(() => items()[id] !== false)]),
  ]);
  const rows: Row[] = [
    ['File', 'home', 'Home', actions.home],
    ['File/New', 'new', 'File', () => actions.new()],
    ...fileTypes.map((type): Row => ['File/New', 'new-' + type.id,
      `${type.label} (${type.extensions.join(', ')})`, () => actions.new(type.id)]),
    ['File/Open', 'open', 'Open file…', actions.open],
    ['File/Open', 'open-folder', 'Open folder…', actions.openFolder],
    ['File', 'make-copy', 'Make a copy', () => actions.makeCopy(doc)],
    ['File/Email', 'email-file', 'Email this file',
      () => doc.localBaseline && openEmail(doc.title, doc.localBaseline.source, false),
      { state: () => ({ disabled: !doc.localBaseline }) }],
    ['File/Email', 'email-draft', 'Email this draft',
      () => openEmail(doc.title, doc.session.current.source, true)],
    ['File', 'save', 'Save', () => actions.save(false)],
    ['File', 'save-as', 'Save as…', () => actions.save(true)],
    // The header's Version history button runs this too; the ellipsis keeps their names apart.
    ['File', 'version-history', 'Version history…', () => openHistory(doc, controller),
      { state: () => ({ disabled: doc.session.identity.kind !== 'source' }) }],
    ['File', 'rename', 'Rename…', () => host.rename(doc)],
    ['File', 'move', 'Move to…', () => moveToFolder(doc, actions), inFolder],
    ['File', 'delete-file', 'Delete file…', () => {
      const folder = folderOf(doc);
      if (folder) actions.deleteEntry(folder, pathOf(doc), 'file');
    }, inFolder],
    ['File', 'favourite', 'Add/remove favourite', () => toggleFavourite(doc),
      selected(() => doc.favourite)],
    ['File', 'details', 'Details', () => showDetails(doc)],
    ['File', 'copy-path', 'Copy path', () => copyPath(doc),
      { state: () => ({ disabled: copyablePath(doc) === null }) }],
    ['File', 'print', 'Print', () => void printDocument(controller, doc, false)],
    ['File', 'download-pdf', 'Export as PDF…', () => void printDocument(controller, doc, true)],
    ['File', 'close', 'Close file', () => actions.close(doc.session.id)],
    ['Edit', 'find', 'Find and replace', () => host.find.open()],
    ['Help', 'commands', 'Search the menus', () => host.menus.search()],
    ['View', 'line-numbers', 'Line numbers',
      () => void prefs.save({ lineNumbers: prefs.value.lineNumbers === false }),
      selected(() => prefs.value.lineNumbers !== false)],
    ...display,
    ['View', 'stats-while-typing', 'Show stats while typing',
      () => void prefs.save({ showStatsWhileTyping: prefs.value.showStatsWhileTyping !== true }),
      selected(() => prefs.value.showStatsWhileTyping === true)],
    ['View', 'fullscreen', 'Full screen', () => void fullscreen(element),
      selected(() => document.fullscreenElement === element)],
    ['View', 'focus', 'Focus mode', () => host.toggle('focus'), selected(() => host.focus)],
    ...(Object.keys(modeNames) as Mode[]).map((mode): Row => ['View/Mode', mode,
      modeNames[mode] + ' view', () => controller.setMode(mode),
      selected(() => controller.getMode() === mode)]),
    ...(['light', 'dark', 'system'] as const).map((theme): Row => ['View/Appearance', theme,
      theme[0].toUpperCase() + theme.slice(1) + ' appearance', () => void prefs.save({ theme }),
      selected(() => prefs.value.theme === theme)]),
    ['Tools', 'compare-files', 'Compare files…', () => openComparison(controller),
      { tip: 'Choose another file to compare with this one in Diff. Neither file changes.' }],
    ['Tools', 'attributions', 'Attributions…',
      () => openAttributions(controller, actions.createLocal),
      { state: () => ({ disabled: !controller.isEditable() }) }],
    ['Tools', 'linked-resources', 'Linked resources…',
      () => openResources(controller, doc.session.current.source, host.folderLinks)],
    ['Tools', 'preferences', 'Preferences…', () => openPreferences(prefs, controller)],
    ...toolbar,
    ['View/Toolbar', 'reset-toolbar', 'Reset toolbar',
      () => void prefs.save({ toolbarGroups: {}, toolbarItems: {} })],
    ['Help', 'getting-started', 'Getting Started', gettingStarted],
    ['Help', 'wenpad-help', 'WenPad Help',
      () => workspaceHelpDialog(element.querySelector<HTMLElement>('.workspace-body')!, host.signal)],
    ['Help', 'whats-new', "What's new", whatsNew],
    page('feedback', ['Send feedback…', feedbackPage]),
    page('privacy', privacy),
    page('terms', terms),
    ['Help', 'shortcuts', 'Keyboard shortcuts', () => keyboardShortcuts()],
    page('notices', notices),
  ];
  return rows.map(([menu, id, label, run, more]) => ({ id, label, menu, run, ...more }));
}
