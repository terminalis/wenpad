import type { Transaction } from 'prosemirror-state';
import { createProjection, markdownOffset, markdownStepEdits, replaceDisplay } from './source-projection';

/** The source after the transactions Edit accepted. Each step is reconciled on its own, so separated
 * edits cannot normalize the raw text between them. */
export function acceptedSource(source: string, transactions: readonly Transaction[]): string {
  for (const tr of transactions)
    for (let i = 0; i < tr.steps.length; i++) {
      const step = tr.steps[i];
      const oldDoc = tr.docs[i], newDoc = i + 1 < tr.docs.length ? tr.docs[i + 1] : tr.doc;
      const rawPaste = tr.getMeta('rawPaste');
      if (i === 0 && typeof rawPaste === 'string' && typeof step.from === 'number' &&
        typeof step.to === 'number') {
        const from = markdownOffset(oldDoc, step.from), to = markdownOffset(oldDoc, step.to);
        const candidate = replaceDisplay(source, from, to, rawPaste, true);
        if (createProjection(candidate).text === newDoc.textBetween(0, newDoc.content.size, '\n')) {
          source = candidate;
          continue;
        }
      }
      const edits = markdownStepEdits(oldDoc, newDoc, step.getMap());
      // Maps use the pre-step coordinates. Apply from the end so an earlier
      // range cannot be shifted by an insertion/deletion in a later range.
      for (const edit of edits.reverse())
        source = replaceDisplay(source, edit.from, edit.to, edit.insert);
    }
  return source;
}
