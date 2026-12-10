import { fileTypeForName } from './documents/file-types';
import { unsaved, type OpenDocument } from './documents/open-document';
import { recordVersion, versionKey } from './documents/versions';
import { encodeSource } from './editor/source-projection';
import { extensions, type SaveTools } from './extensions';
import { adopt, readDisk } from './open-documents';
import type { Workspace } from './screens/workspace';
import { FolderSource } from './sources/folder';
import { basename } from './sources/paths';
import { pickSaveLocation } from './sources/pickers';
import { addFile, folderHolding, sourceFor } from './sources/registry';
import type { FileSource } from './sources/types';
import { conflictDialog } from './ui/disk-change';
import { errorText, notice } from './ui/dom';
/** Writes documents to their files. `settle` resolves false while text is being composed; `rebuild` draws the workspace
 * again for a document saved to a new place. */
export function createSaving(screen: {
  workspace(): Workspace | undefined;
  settle(): Promise<boolean>;
  rebuild(): Promise<void>;
}) {
  let fileSave: Promise<boolean> | undefined;
  const shows = (doc: OpenDocument) => screen.workspace()?.document === doc;
  /** Starts writing the document to its file, unless a write is already under way. */
  function startSave(doc: OpenDocument, saveAs: boolean, overwrite = false) {
    fileSave ??= writeFile(doc, saveAs, overwrite).finally(() => { fileSave = undefined; });
  }
  function saveFile(saveAs: boolean) {
    const doc = screen.workspace()?.document;
    if (!doc) return;
    if (saveAs || !extensions.save || !unsaved(doc)) return startSave(doc, saveAs);
    saveWithExtension(doc);
  }
  function saveWithExtension(doc: OpenDocument) {
    fileSave ??= extensions.save!([doc], 'save', saveTools)
      .then(result => (result === null ? writeFile(doc, false) : result === 'saved'))
      .catch(error => { report(doc, errorText(error)); return false; })
      .finally(() => { fileSave = undefined; });
  }
  function report(doc: OpenDocument, text: string) {
    doc.fileStatus = text;
    doc.fileStatusRevision = doc.session.current.revision;
    if (shows(doc)) screen.workspace()!.fileStatus(text);
  }
  /** Save the document to its file (or a new one). Resolves true once the file on disk holds this version. */
  async function writeFile(doc: OpenDocument, saveAs: boolean, overwrite = false): Promise<boolean> {
    const identity = doc.session.identity, source = sourceFor(identity);
    const inPlace = !saveAs && !!source;
    const picker = inPlace ? null : pickSaveLocation(doc.title, doc.fileType);
    try {
      if (shows(doc) && !(await screen.settle())) { await picker; return false; }
      const version = { ...doc.session.current }, bytes = encodeSource(version.source);
      let target: { source: FileSource; path: string };
      if (picker) {
        const handle = await picker;
        if (!handle) { report(doc, `Save canceled. Your changes are still kept in this app.`); return false; }
        const held = await folderHolding(handle);
        if (held) target = held;
        else {
          const file = await addFile({ handle });
          target = { source: file, path: file.label };
        }
      } else target = { source: source!, path: (identity as { path: string }).path };
      const expected = picker || overwrite ? null : doc.localBaseline?.version ?? null;
      const result = await target.source.write(target.path, bytes, expected);
      if (result.kind === 'conflict') { showConflict(doc); return false; }
      doc.diskChange = undefined;
      if (picker) doc.session.identity = { kind: 'source', sourceId: target.source.id, path: target.path };
      const stored = await doc.autosave.updateMetadata({
        localBaseline: { ...version, version: result.version },
        ...(picker ? { title: basename(target.path), fileType: fileTypeForName(target.path) } : {}),
      });
      await recordVersion(versionKey(target.source.id, target.path), 'saved', version.source, result.version);
      const later = doc.session.current.revision === version.revision ? '' : ' Later edits are not saved yet.';
      const unrecorded = stored ? ''
        : ` The saved state could not be recorded in this app; use the device status actions.`;
      // A good save shows in the save state alone; the report is for what needs attention.
      report(doc, `${later}${unrecorded}`.trim());
      if (picker && shows(doc)) await screen.rebuild();
      if (picker && target.source instanceof FolderSource)
        await extensions.changed?.(target.source, { kind: 'add', path: target.path }).catch(notice);
      return true;
    } catch (error) {
      report(doc, errorText(error));
      return false;
    }
  }
  const saveTools: SaveTools = { write: doc => writeFile(doc, false), report };
  function diskChoices(doc: OpenDocument) {
    const read = async () => {
      const identity = doc.session.identity, source = sourceFor(identity);
      if (!source || identity.kind !== 'source') throw Error('The file is unavailable.');
      return readDisk(source, identity.path);
    };
    const disk = () => (doc.diskChange ? Promise.resolve(doc.diskChange) : read());
    // Taken synchronously so the banner hides at once and later choices read the disk afresh.
    const take = () => { const d = doc.diskChange; doc.diskChange = undefined; return d ? Promise.resolve(d) : read(); };
    return {
      // Comparison shows in the editor, so it only applies to the active document.
      compare: () => void disk().then(d => {
        if (shows(doc)) screen.workspace()!.controller.setComparison(d.source, 'Version on disk');
      }, notice),
      useDisk: () => void take().then(d => adopt(doc, d, true), notice),
      keepMine: () => void take().then(d => adopt(doc, d, false), notice),
      saveAs: () => startSave(doc, true),
      overwrite: () => {
        if (!extensions.save) return startSave(doc, false, true);
        void take().then(d => adopt(doc, d, false)).then(() => saveWithExtension(doc)).catch(notice);
      },
    };
  }
  function showConflict(doc: OpenDocument) {
    const identity = doc.session.identity;
    doc.diskChange = undefined;
    const choices = diskChoices(doc);
    const name = identity.kind === 'source' ? basename(identity.path) : doc.title;
    conflictDialog(name, shows(doc) ? choices : { ...choices, compare: undefined });
  }
  return { writeFile, saveFile, diskChoices, saveTools,
    /** The write to a file that saveFile or a disk choice started, until it ends. */
    underWay: () => fileSave };
}
