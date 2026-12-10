import type { Node as PMNode } from 'prosemirror-model';
import { Decoration, DecorationSet } from 'prosemirror-view';
import type { FileType } from '../documents/file-types';
import type { Preferences } from '../preferences';
import { el } from '../ui/dom';
import { icon } from '../ui/icons';
import { coloredSpans, type DisplaySettings } from './display';
import type { ListItemMdNode } from './parser';
import { sourceLinks } from './prose-preferences';
import { proseRanges } from './source-language';
import { createProjection, markdownNodes } from './source-projection';

/** Adds a decoration over a range of the source. */
type Inline = (from: number, to: number, attrs: Record<string, string>) => void;

/** Edit's decorations: code colours, Markdown emphasis, spelling, links and visible whitespace. */
export function editDecorations(
  doc: PMNode, fileType: FileType, display: DisplaySettings, preferences: Preferences,
): DecorationSet {
  // The text being drawn: an edit reaches the session's source only after the view draws it.
  const source = doc.textBetween(0, doc.content.size, '\n'), p = createProjection(source);
  const decorations: Decoration[] = [], native = p.toNative;
  const inline: Inline = (from, to, attrs) =>
    decorations.push(Decoration.inline(native(from), native(to), attrs));
  for (const span of coloredSpans(source, fileType)) {
    const classes = [];
    // Markdown source stays neutral; document styling belongs to Preview.
    if (fileType !== 'markdown' && display.syntaxHighlighting) classes.push('syntax-' + span.kind);
    if (span.kind === 'comment' && !display.showComments) classes.push('hidden-comment');
    if (classes.length) inline(span.from, span.to, { class: classes.join(' ') });
  }
  if (fileType === 'markdown') {
    emphasis(source, p, inline);
    let at = 0;
    for (const span of proseRanges(source, fileType)) {
      if (at < span.from) inline(at, span.from, { spellcheck: 'false' });
      at = span.to;
    }
    if (at < source.length) inline(at, source.length, { spellcheck: 'false' });
    if (preferences.showLinkDetails !== false) for (const link of sourceLinks(source)) {
      inline(link.from, link.to, { 'data-link-url': link.url, class: 'source-link' });
      // A noneditable display widget keeps keyboard focus outside the editing host.
      decorations.push(Decoration.widget(native(link.to), () => linkTarget(link.url),
        { key: 'link-' + link.from + '-' + link.url }));
    }
  }
  if (display.whitespace) {
    for (const match of source.matchAll(/[ \t]/g))
      inline(match.index, match.index + 1, { class: match[0] === ' ' ? 'visible-space' : 'visible-tab' });
    doc.forEach((node, pos, index) => {
      if (index < doc.childCount - 1)
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'visible-newline' }));
    });
  }
  return DecorationSet.create(doc, decorations);
}

/** The icon after a link, which takes keyboard focus for its details. */
function linkTarget(url: string) {
  const target = el('span', {
    className: 'source-link-target', contentEditable: 'false', tabIndex: 0, role: 'link',
    ariaLabel: 'Link to ' + url, title: url + ' — Arrow down for Open link',
  }, icon('external-link'));
  target.dataset.linkUrl = url;
  return target;
}

/** Markdown emphasis in Edit: bold, italic and struck text inside its delimiters, with heading lines,
 * list markers and a checked task's x bold too. The classes are the stylesheet's. */
function emphasis(source: string, p: ReturnType<typeof createProjection>, inline: Inline) {
  const add = (from: number, to: number, kind: string) => inline(from, to, { class: 'wenpad-editor-md-' + kind });
  for (const node of markdownNodes(source)) {
    const { type } = node;
    if (!['strong', 'emph', 'strike', 'heading', 'item'].includes(type)) continue;
    const { from, to } = p.rangeOf(node.sourcepos!);
    if (type === 'heading') add(from, to, 'heading');
    else if (type === 'item') {
      const { padding, task, checked } = (node as ListItemMdNode).listData;
      add(from, from + padding, 'list-item-style');
      if (task && checked) add(from + padding + 1, from + padding + 2, 'list-item-style');
    } else {
      // The delimiters stay plain: two characters for bold, one for italic, one or two tildes.
      const size = type === 'strong' || type === 'strike' && source[from + 1] === '~' ? 2 : 1;
      add(from + size, to - size, type);
    }
  }
}
