import { folderOf, pathOf, unsaved, type OpenDocument } from '../documents/open-document';
import type { WenPadController } from '../editor/controller';
import { extensions } from '../extensions';
import { diskJoin } from '../sources/disk';
import { locationText } from '../sources/info';
import { dirname, fragment, imageType, join, relativePath, resolvePath, suffixed } from '../sources/paths';
import { isAt, sourceFor, sourceInfoFor } from '../sources/registry';
import { notice } from '../ui/dom';
import { imageFromFolderDialog, renderFolderPanel } from '../ui/folder-panel';
import type { EditorControls } from '../ui/toolbar/controls';
import type { FolderLinks } from '../ui/tools-dialogs';
import type { WorkspaceActions } from './workspace-commands';
interface FolderHost {
  document: OpenDocument;
  documents: OpenDocument[];
  element: HTMLElement;
  /** Aborts when the workspace closes. */
  signal: AbortSignal;
  controller: WenPadController;
  controls: EditorControls;
  actions: Pick<WorkspaceActions,
    'openPath' | 'openFolder' | 'createFile' | 'createFolder' | 'moveFile' | 'deleteEntry'>;
  /** Set for a file opened from a folder. */
  folderLinks?: FolderLinks;
}
const dataURL = (blob: Blob) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(reader.result as string);
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(blob);
});
/** The Folder panel, Insert › Image › From folder…, images and relative links. Returns the clean-up of the images' addresses. */
export function wireFolder(host: FolderHost): () => void {
  const { document: doc, actions, controller } = host;
  const panel = host.element.querySelector<HTMLElement>('#repository-panel')!;
  const path = () => pathOf(doc), folder = folderOf(doc);
  // A single file has no folder to show: the panel offers Open folder… instead.
  const single = sourceFor(doc.session.identity)?.kind === 'file';
  const renderPanel = () => {
    const { identity } = doc.session, info = sourceInfoFor(identity);
    renderFolderPanel(panel, {
      source: folder,
      label: single ? null : info?.label ?? null,
      current: path() || null,
      unavailable: single ? 'This file was opened on its own, not from a folder.'
        : identity.kind === 'source' && !folder ? locationText(identity, info) : null,
      open: path => actions.openPath(folder!, path),
      openFolder: actions.openFolder,
      ...(folder && {
        newFile: (path: string) => actions.createFile(folder, path),
        createFolder: (path: string) => actions.createFolder(folder, path),
        move: (from: string, to: string) => actions.moveFile(folder, from, to),
        remove: (path: string, kind: 'file' | 'directory') => actions.deleteEntry(folder, path, kind),
      }),
      // Rows are shown only with a folder.
      unsaved: path => host.documents.some(d => isAt(d.session.identity, folder!.id, path) && unsaved(d)),
      signal: host.signal,
    });
    if (folder) extensions.folder?.(folder, panel);
  };
  renderPanel();
  const urls = new Map<string, Promise<string | null>>();
  if (folder) {
    const resolve = (reference: string) => resolvePath(path(), reference);
    const image = (src: string) => {
      const path = resolve(src);
      if (path === null) return Promise.resolve(null);
      let url = urls.get(path);
      // An SVG, or a file whose extension isn't a known image type, gets a data: address, not a blob:
      // one: the webview's Open image in new tab loads a blob: address as a page in WenPad's origin
      // (WebKit sniffs an untyped one as HTML), where a script would run as WenPad; a data: page has
      // an origin of its own. Known raster types stay blob: URLs.
      if (!url) urls.set(path, (url = folder.read(path).then(({ bytes }) => {
        const blob = new Blob([bytes as BlobPart], { type: imageType(path) });
        return blob.type && blob.type !== 'image/svg+xml' ? URL.createObjectURL(blob) : dataURL(blob);
      }).catch(() => { urls.delete(path); return null; })));
      return url;
    };
    controller.setImageResolver(image);
    host.folderLinks = {
      resolve,
      open: (path, section) => actions.openPath(folder, path, section),
      file: reference => { const inside = resolve(reference); return inside === null ? null : diskJoin(folder.root, inside); },
    };
    // Left unset outside a folder, which disables Insert › Image › From folder….
    host.controls.onFolderImage = () => imageFromFolderDialog(folder, path(),
      path => { controller.insertElement({ kind: 'image', url: path, text: '' }); }, relativePath, image);
    controller.setImageSaver(async files => {
      const directory = dirname(path()), paths: string[] = [];
      for (const file of files) {
        const bytes = new Uint8Array(await file.arrayBuffer()), name = file.name || 'image.png';
        let saved = join(directory, name);
        for (let n = 2; (await folder.create(saved, bytes)).kind === 'exists'; n++)
          saved = join(directory, suffixed(name, String(n)));
        void extensions.changed?.(folder, { kind: 'create', path: saved }).catch(notice);
        paths.push(relativePath(path(), saved));
      }
      renderPanel();
      return paths;
    });
  }
  // Preview and link details hand relative links here rather than letting the webview load them
  // from the WenPad host.
  controller.setLinkOpener(href => {
    const links = host.folderLinks, path = links?.resolve(href) ?? null;
    if (!links) notice('Target unavailable without a file opened from a folder.');
    else if (path === null) notice('Target is outside this folder.');
    else void links.open(path, fragment(href));
  });
  return () => urls.forEach(url => void url.then(u => u && URL.revokeObjectURL(u)));
}
