import type { FileType } from '../documents/file-types';
import { bomLength } from './source-projection';
export interface SourceRange {
  from: number;
  to: number;
}
export interface SyntaxSpan extends SourceRange {
  kind: 'comment' | 'string' | 'code' | 'url' | 'html';
}
export function commentSyntax(type: FileType) {
  if (type === 'javascript' || type === 'typescript')
    return { line: '//', block: ['/*', '*/'] as const };
  if (type === 'css')
    return { block: ['/*', '*/'] as const };
  if (type === 'yaml')
    return { line: '#' };
  if (type === 'markdown' || type === 'html')
    return { block: ['<!--', '-->'] as const };
  return {};
}
/** Consume the entire parenthesized destination, including nested/escaped punctuation.
* Unclosed destinations conservatively protect the remainder of the source.
*/
function linkDestinationEnd(source: string, opening: number): number {
  let depth = 1;
  let quote = '';
  for (let index = opening + 1; index < source.length; index++) {
    const character = source[index];
    if (character === '\\') {
      index++;
      continue;
    }
    if (quote) {
      if (character === quote)
        quote = '';
      continue;
    }
    // Quoted link titles may themselves contain parentheses.
    if ((character === '"' || character === "'") && /\s/.test(source[index - 1])) {
      quote = character;
    }
    else if (character === '(') {
      depth++;
    }
    else if (character === ')' && --depth === 0) {
      return index + 1;
    }
  }
  return source.length;
}
function linkLabelEnd(source: string, opening: number): number {
  let depth = 1;
  for (let index = opening + 1; index < source.length; index++) {
    if (source[index] === '\\') {
      index++;
    } else if (source[index] === '[') {
      depth++;
    } else if (source[index] === ']' && --depth === 0) {
      return index + 1;
    }
  }
  return source.length;
}

function markdownLinkRanges(source: string): SourceRange[] {
  const ranges: SourceRange[] = [];
  for (let index = 0; index < source.length; index++) {
    if (source[index] === '\\') {
      index++;
      continue;
    }
    if (source[index] !== '[') continue;
    const from = source[index - 1] === '!' ? index - 1 : index;
    let end = linkLabelEnd(source, index);
    if (source[end] === '(') {
      end = linkDestinationEnd(source, end);
    } else if (source[end] === '[') {
      end = linkLabelEnd(source, end);
    }
    ranges.push({ from, to: end });
    index = end - 1;
  }
  return ranges;
}
/** The end of front matter opening a Markdown text, after its closing `---` or `...` line; else 0. */
export function frontMatterEnd(source: string) {
  const start = bomLength(source), open = /^---(?:\r\n|\r|\n)/.exec(source.slice(start));
  if (!open) return 0;
  const close = /^(?:---|\.\.\.)(?:\r\n|\r|\n|$)/gm;
  close.lastIndex = start + open[0].length;
  const found = close.exec(source);
  return found ? found.index + found[0].length : 0;
}
const scalarHeader = /(?<![^\r\n])(?![ \t]*#)([ \t]*)[^\r\n]*[:>-] +[|>][^\r\n]*(?:\r\n|\r|\n)/y;
const scalarLine = /([ \t]*)([^\r\n]*)(?:\r\n|\r|\n|$)/y;
function blockScalarEnd(source: string, at: number): number {
  scalarHeader.lastIndex = at;
  const found = scalarHeader.exec(source);
  if (!found) return at;
  let end = scalarLine.lastIndex = scalarHeader.lastIndex;
  while (end < source.length) {
    const [, indent, text] = scalarLine.exec(source)!;
    if (text.trim() && indent.length <= found[1].length) break;
    end = scalarLine.lastIndex;
  }
  return end;
}
type Rule = [kind: SyntaxSpan['kind'], match: RegExp | ((source: string, at: number) => number)];
const url: Rule = ['url', /(?:https?:\/\/|mailto:)[^\s<>"'`]+/y];
const string: Rule = ['string', /"(?:[^"\\]+|\\[\s\S]?)*"?|'(?:[^'\\]+|\\[\s\S]?)*'?/y];
const blockComment: Rule = ['comment', /\/\*(?:[\s\S]*?\*\/|[\s\S]*)/y];
const html: Rule[] = [
  ['comment', /<!--(?:[\s\S]*?-->|[\s\S]*)/y],
  ['html', /<(script|style|pre|code)\b(?:"[^"]*"?|'[^']*'?|[^"'>]+)*>?(?:[\s\S]*?<\/\1>|[\s\S]*)/iy],
  ['html', /<\/?[A-Za-z!](?:"[^"]*"?|'[^']*'?|[^"'>]+)*>?/y],
];
const script: Rule[] = [
  url, string, ['string', /`(?:[^`\\]+|\\[\s\S]?)*`?/y], blockComment, ['comment', /\/\/[^\r\n]*/y],
  ['string', /\/(?:[^/\\[\r\n]+|\\[\s\S]?|\[(?:[^\]\\\r\n]+|\\[\s\S]?)*\]?)*(?:\/[a-z]*)?/iy],
];
const fence = (mark: string): Rule => ['code', new RegExp(`(?<![^\\r\\n\\uFEFF]) {0,3}(${mark}{3,})[^\\r\\n]*(?:\\r\\n|\\r|\\n|$)`
  + `(?:[\\s\\S]*?(?<![^\\r\\n]) {0,3}\\1${mark}*[^\\S\\r\\n]*(?:\\r?\\n|\\r|$)|[\\s\\S]*)`, 'y')];
const rules: Record<FileType, Rule[]> = {
  markdown: [
    fence('`'), fence('~'), ['code', /\\[\s\S]?/y], ['code', /(`+)(?:[\s\S]*?\1|[\s\S]*)/y],
    ['code', /(?<![^\r\n])(?: {4}|\t)[^\r\n]*/y],
    ['url', (source, at) => source.startsWith('](', at) ? linkDestinationEnd(source, at + 1) : at],
    ['url', /\[[^\]\r\n]+\]:[^\r\n]*/y], ...html, url,
  ],
  html: [...html, url], javascript: script, typescript: script,
  css: [url, string, blockComment], json: [url, string],
  yaml: [['string', blockScalarEnd], url, string, ['comment', /(?<!\S)#[^\r\n]*/y]],
  text: [url], unknown: [url],
};
/** Conservative lexical boundaries, not a compiler: uncertain literals are protected to EOF. */
export function syntaxSpans(source: string, type: FileType): SyntaxSpan[] {
  const spans: SyntaxSpan[] = [], frontMatter = type === 'markdown' ? frontMatterEnd(source) : 0;
  let from = bomLength(source);
  const add = (to: number, kind: SyntaxSpan['kind']) => { spans.push({ from, to, kind }); from = to; };
  if (frontMatter) add(frontMatter, 'code');
  const own = rules[type];
  next: while (from < source.length) {
    for (const [kind, match] of own) {
      let to: number;
      if (typeof match === 'function') to = match(source, from);
      else {
        match.lastIndex = from;
        to = match.test(source) ? match.lastIndex : from;
      }
      if (to > from) {
        add(to, kind);
        continue next;
      }
    }
    from++;
  }
  return spans;
}
export function commentRanges(source: string, type: FileType): SourceRange[] { return syntaxSpans(source, type).filter(s => s.kind === 'comment'); }
export function proseRanges(source: string, type: FileType): SourceRange[] {
  if (type !== 'markdown')
    return [];
  const protectedRanges: SourceRange[] = [...syntaxSpans(source, type)];
  // Prose utilities exclude complete links (including labels/references) and HTML.
  protectedRanges.push(...markdownLinkRanges(source));
  for (const span of syntaxSpans(source, type).filter(s => s.kind === 'html')) {
    const tag = /^<([A-Za-z][\w:-]*)\b/.exec(source.slice(span.from, span.to));
    if (!tag || /\/\s*>$/.test(source.slice(span.from, span.to)) || /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i.test(tag[1]))
      continue;
    const close = new RegExp('</' + tag[1] + '\\s*>', 'ig');
    if (close.test(source.slice(span.from, span.to)))
      continue;
    close.lastIndex = span.to;
    const match = close.exec(source);
    protectedRanges.push({ from: span.from, to: match ? match.index + match[0].length : source.length });
  }
  for (const m of source.matchAll(/^(?: {0,3}(?:#{1,6} +|> ?)|[ \t]*(?:[-+*]|\d+[.)]) +(?:\[[ xX]\] +)?)|(?<!\\)(?:\*+|_+|~~)/gm))
    protectedRanges.push({ from: m.index!, to: m.index! + m[0].length });
  const ranges: SourceRange[] = [];
  let from = bomLength(source);
  for (const span of protectedRanges.sort((a, b) => a.from - b.from)) {
    if (from < span.from)
      ranges.push({ from, to: span.from });
    from = Math.max(from, span.to);
  }
  if (from < source.length)
    ranges.push({ from, to: source.length });
  return ranges;
}
