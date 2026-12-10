import type { FileType } from '../documents/file-types';
import type { SourceVersion } from '../documents/types';
import { button, el } from '../ui/dom';
import { lineDiff } from './diff';
import { appendSource, renderDiff, type DisplaySettings } from './display';
import type { Match } from './find';
import { renderPreview } from './preview';
import { renderPreviewExtras, textNodes } from './preview-extras';
import { resolveImages, type ImageResolver } from './relative-images';

/** Markdown as Preview shows it: the warnings, and the extras still loading. */
export function renderMarkdown(
  source: string, container: HTMLElement, display: DisplaySettings, images: ImageResolver | null,
) {
  const warnings = renderPreview(source, container, display);
  resolveImages(container, images);
  return { warnings, extras: renderPreviewExtras(container) };
}

/** Preview and Diff: what they show, the text selected in it and Find's marks. */
export class ReadOnlyView {
  readonly element = el('section', { className: 'wenpad-unsupported ww-mode', tabIndex: 0 });
  private described?: { source: string; fileType: FileType; display: DisplaySettings; text: string };

  /** `changed` runs when what Preview shows changes after it was drawn. */
  constructor(private readonly changed: () => void, private readonly clearComparison: () => void) {}

  /** The text Preview or Diff shows, below any notice. */
  get content() {
    return this.element.querySelector<HTMLElement>('[data-readable]');
  }

  byId(id: string) {
    return [...this.element.querySelectorAll<HTMLElement>('[id]')].find(element => element.id === id);
  }

  drawPreview(source: string, fileType: FileType, display: DisplaySettings, images: ImageResolver | null) {
    const content = this.clear('Document preview', 'Document preview',
      fileType === 'markdown' ? 'document-markdown' : 'document-source');
    if (fileType === 'markdown') {
      const { warnings, extras } = renderMarkdown(source, content, display, images);
      // Maths, emoji and diagrams replace text nodes, so find offsets taken earlier are stale.
      void extras.then(() => { if (content.isConnected) this.changed(); });
      this.describe(source, fileType, display, warnings);
    } else {
      this.describe(source, fileType, display);
      const pre = el('pre');
      appendSource(pre, source, fileType, display);
      content.append(pre);
    }
    this.element.append(content);
  }

  /** The source against `comparison`, which shows with a button that clears it, or else `baseline`. */
  drawDiff(source: string, fileType: FileType, display: DisplaySettings, baseline: SourceVersion | null,
    comparison: { source: string; label: string } | null) {
    const content = this.clear('Document comparison', 'Document comparison text', 'document-diff');
    const before = comparison ?? baseline, diff = before && lineDiff(before.source, source);
    const unchanged = !!diff && diff.lines.every(line => line.kind === 'same');
    const notice = el('p', { className: 'view-notice' });
    if (comparison) {
      notice.append(`Temporary comparison: ${comparison.label} versus current draft. `
        + `Normal opened/saved baseline is retained.${unchanged ? ' No changes.' : ''}`,
      ' ', button('Clear temporary comparison', this.clearComparison));
    } else if (!baseline) {
      notice.append('No baseline yet. Open a file or explicitly save this file to compare versions. '
        + 'Recovery autosave does not create a baseline.');
    } else if (unchanged) notice.append('No changes since the file was opened or saved.');
    if (before && diff) {
      if (diff.coarse)
        notice.append(' Coarse comparison: input exceeds the exact line-diff limit; complete old and new versions '
          + 'are shown as removed and added, subject to Show comments; token colors are unavailable in this fallback.');
      renderDiff(content, diff, before.source, source, fileType, display);
    } else content.append(el('p', { textContent: 'No comparison available.' }));
    if (notice.hasChildNodes()) this.element.append(notice);
    this.element.append(content);
  }

  /** Empties the view and returns the element its next text goes in. */
  private clear(label: string, contentLabel: string, className: string) {
    this.element.replaceChildren();
    Object.assign(this.element, { ariaLabel: label, ariaReadOnly: 'true' });
    const content = el('div', {
      className: 'ProseMirror ' + className, tabIndex: 0, ariaLabel: contentLabel, ariaReadOnly: 'true',
    });
    content.dataset.readable = '';
    content.setAttribute('contenteditable', 'false');
    return content;
  }

  private describe(source: string, fileType: FileType, display: DisplaySettings, warnings: string[] = []) {
    let text = 'Readable ' + fileType + ' source. Code and HTML are never executed.';
    if (fileType === 'unknown')
      text = 'Unknown language: readable uncolored source. Code is never executed.';
    if (fileType === 'markdown') text = 'Preview is read-only.';
    if (warnings.length)
      text = 'Preview qualification: ' + warnings.join('; ') + '. Use Edit to change the source.';
    this.described = { source, fileType, display, text };
    return text;
  }

  /** Preview's tooltip, computed on demand, including before Preview is first opened. */
  description(source: string, fileType: FileType, display: DisplaySettings) {
    const last = this.described;
    if (last?.source === source && last.fileType === fileType && last.display === display) return last.text;
    const warnings = fileType === 'markdown' ? renderPreview(source, el('div'), display) : [];
    return this.describe(source, fileType, display, warnings);
  }

  /** Redraws Preview's diagrams in the current appearance, leaving the rest of Preview where it is. */
  async redrawDiagrams() {
    const figures = [...this.element.querySelectorAll<HTMLElement>('.preview-diagram[data-mermaid]')];
    if (!figures.length) return;
    await (await import('./preview-diagrams')).renderDiagrams(figures);
    // As after the first render: the diagrams' text changed, so find offsets taken earlier are stale.
    if (figures[0].isConnected) this.changed();
  }

  /** The text nodes shown: none hidden, nor in a closed details outside its summary. */
  private textNodes() {
    const content = this.content, closed = 'details:not([open])';
    return content ? textNodes(content, `[hidden], ${closed} > :not(summary)`)
      .filter(node => !node.parentElement!.matches(closed)) : [];
  }

  text() { return this.textNodes().map(node => node.data).join(''); }

  selectedText() {
    const selection = window.getSelection(), content = this.content;
    if (!selection?.rangeCount || !content || !content.contains(selection.anchorNode) ||
      !content.contains(selection.focusNode)) return '';
    const text = selection.toString(), selected = selection.getRangeAt(0);
    const full = document.createRange();
    full.selectNodeContents(content);
    // WebKit includes paragraph layout gaps at the end of a full DOM selection.
    // Only remove those gaps for rendered prose; source/code and partial selections retain whitespace.
    const prose = content.matches('.document-markdown') && content.lastElementChild?.tagName !== 'PRE';
    return prose && selected.compareBoundaryPoints(Range.START_TO_START, full) === 0 &&
      selected.compareBoundaryPoints(Range.END_TO_END, full) === 0 ? text.replace(/\n+$/, '') : text;
  }

  clearFind() {
    for (const mark of this.element.querySelectorAll('mark[data-find]')) mark.replaceWith(...mark.childNodes);
    this.element.normalize();
  }

  /** Marks Find's matches, offsets into text(); `current` is the current match's index. */
  markFind(matches: Match[], current: number, scroll: boolean) {
    let offset = 0;
    for (const node of this.textNodes()) {
      const start = offset;
      offset += node.length;
      const ranges = matches
        .map((m, i) => ({ i, from: Math.max(0, m.from - start), to: Math.min(node.length, m.to - start) }))
        .filter(m => m.to > m.from);
      for (const m of ranges.reverse()) {
        const part = node.splitText(m.from);
        const mark = el('mark', { className: m.i === current ? 'find-current' : 'find-match' });
        part.splitText(m.to - m.from);
        mark.dataset.find = '';
        part.replaceWith(mark);
        mark.append(part);
      }
    }
    if (scroll) this.element.querySelector('.find-current')?.scrollIntoView({ block: 'center' });
  }
}
