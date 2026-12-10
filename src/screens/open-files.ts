import { folderOf, pathOf, unsaved, type OpenDocument } from '../documents/open-document';
import type { WenPadController } from '../editor/controller';
import { headingAnchors } from '../editor/heading-anchors';
import { button, el, markUnsaved } from '../ui/dom';
import { moreButton, type MenuItem, type PopupMenu } from '../ui/popup-menu';
import { moveToFolder, type WorkspaceActions } from './workspace-commands';
interface OpenFilesHost {
  /** The current file. */
  document: OpenDocument;
  controller: WenPadController;
  actions: Pick<WorkspaceActions, 'switch' | 'close' | 'moveFile' | 'createFolder' | 'deleteEntry'>;
  /** Open Files' ⋯ menu, filled for the file whose ⋯ opens it. */
  fileMenu: PopupMenu;
  /** The open files whose headings Open Files shows: the current one until folded, and any unfolded since. */
  unfolded: Set<string>;
  rename(doc: OpenDocument): void;
}
/** An open file's row: its name and ⋯, then its headings while shown. The ⋯ shows or hides the headings when it has
 * any, and holds Rename…, Close and, in a folder, Move to… and Delete…. A heading goes to its place, switching to the
 * file first when it isn't the current one. */
export function openFileRow(doc: OpenDocument, host: OpenFilesHost): HTMLElement {
  const { actions, unfolded } = host, id = doc.session.id, current = doc === host.document;
  const name = button(doc.title, () => actions.switch(id), 'open-document-name');
  name.setAttribute('aria-current', String(current));
  name.title = pathOf(doc) || `Only in this app`;
  markUnsaved(name, unsaved(doc));
  const headings = doc.fileType === 'markdown' ? headingAnchors(doc.session.current.source) : [];
  const list = el('ul', { className: 'open-headings', ariaLabel: `Headings in ${doc.title}`,
    hidden: !unfolded.has(id) });
  list.append(...headings.map(heading => {
    const b = button(heading.text, () => current
      ? host.controller.goToSource(heading.from) : actions.switch(id, heading.id));
    b.style.paddingLeft = `${20 + (heading.level - 1) * 12}px`;
    return el('li', {}, b);
  }));
  const fold = () => {
    list.hidden = !list.hidden;
    if (list.hidden) unfolded.delete(id); else unfolded.add(id);
  };
  const folder = folderOf(doc);
  const items = (): MenuItem[] => [
    ...(headings.length ? [[list.hidden ? 'Show headings' : 'Hide headings', 'list-details', fold]] as MenuItem[]
      : []),
    ['Rename…', 'pencil', () => host.rename(doc)],
    ...(folder ? [['Move to…', 'folder-share', () => moveToFolder(doc, actions)]] as MenuItem[] : []),
    ['Close', 'x', () => actions.close(id)],
    ...(folder ? [['Delete…', 'trash', () => actions.deleteEntry(folder, pathOf(doc), 'file')]] as MenuItem[]
      : []),
  ];
  // The id lets a dialog give focus back to this ⋯ once Open Files has been drawn again.
  const more = Object.assign(moreButton(host.fileMenu, doc.title, items, 'open-document-more'),
    { id: `open-actions-${id}` });
  const item = el('div', { className: 'open-document' }, el('div', { className: 'open-document-row' }, name, more));
  item.dataset.session = id;
  if (headings.length) item.append(list);
  return item;
}
