import type { OpenDocument } from '../documents/open-document';
import type { WenPadController } from '../editor/controller';
import { el, notice } from '../ui/dom';
const printing = new WeakSet<WenPadController>();
/** Opens the print dialog on the document. */
export async function printDocument(controller: WenPadController, doc: OpenDocument, asPdf: boolean) {
  // A second request while the first still loads its libraries would open a second dialog.
  if (printing.has(controller)) return;
  printing.add(controller);
  try { await printOnce(controller, doc, asPdf); } finally { printing.delete(controller); }
}
async function printOnce(controller: WenPadController, doc: OpenDocument, asPdf: boolean) {
  if (!(await controller.settleForPersistence())) {
    notice('Finish composing text before printing.');
    return;
  }
  await preparePrint(controller, doc);
  if (asPdf) {
    // The saved PDF is named after the page title.
    const title = document.title;
    document.title = doc.title.replace(/\.[^.]+$/, '');
    window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
    notice('In the print dialog, choose to save as PDF.');
  }
  window.print();
}
/** The webview's own Print enters through beforeprint; printDocument has already rendered #print-file. */
export function listenForPrint(controller: WenPadController, doc: OpenDocument, signal: AbortSignal) {
  const rendered = () => document.querySelector('#print-file');
  window.addEventListener('beforeprint', () => {
    if (!rendered()) void preparePrint(controller, doc);
  }, { signal });
  window.addEventListener('afterprint', () => rendered()?.remove(), { signal });
}
/** Native beforeprint is synchronous: the text renders at once; maths, diagrams and emoji finish later. */
async function preparePrint(controller: WenPadController, doc: OpenDocument) {
  const markdown = doc.fileType === 'markdown';
  const source = doc.session.current.source;
  // Paper uses Preview's document styles.
  const kind = markdown ? 'document-markdown' : 'document-source';
  const print = el('article', { id: 'print-file', className: 'ProseMirror ' + kind });
  print.dataset.readable = '';
  document.querySelector('#print-file')?.remove();
  document.body.append(print);
  if (markdown) await controller.renderReadOnly(source, print);
  else print.append(el('pre', { textContent: source }));
}
