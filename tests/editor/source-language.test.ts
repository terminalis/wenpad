import { expect, it } from 'vitest';
import type { FileType } from '../../src/documents/file-types';
import { syntaxSpans, type SyntaxSpan } from '@/source-language';

it.each<[FileType, string, [number, number, SyntaxSpan['kind']][]]>([
  ['css', 'a{content:"/* \\" */"}/* yes */', [[10, 20, 'string'], [21, 30, 'comment']]],
  ['css', "a{b:'c}/* d */", [[4, 14, 'string']]],
  ['css', '/* open', [[0, 7, 'comment']]],
  ['yaml', 'a: |\n  # text\n\n  b\nc: "d" # e', [[0, 19, 'string'], [22, 25, 'string'], [26, 29, 'comment']]],
  ['yaml', '  - >-\r\n    folded\r\n  - b#c', [[0, 20, 'string']]],
  ['yaml', 'a: |\n  \u3000本文\n  # text', [[0, 19, 'string']]],
  ['javascript', 'r = /[/*]\\//g; // c', [[4, 13, 'string'], [15, 19, 'comment']]],
  ['typescript', '`a\n${b}` /open\nc', [[0, 8, 'string'], [9, 14, 'string']]],
  ['javascript', '/a\\', [[0, 3, 'string']]],
  ['json', '{"a": "https://b.c"}', [[1, 4, 'string'], [6, 19, 'string']]],
  ['markdown', '~~~js\n```\n~~\n~~~~\nb', [[0, 18, 'code']]],
  ['markdown', '   ```\na\n``` b\n', [[0, 15, 'code']]],
  ['markdown', '```\n```\u2028a', [[0, 9, 'code']]],
  ['markdown', '\uFEFF---\na: b\n---\n`c`', [[1, 14, 'code'], [14, 17, 'code']]],
  ['markdown', '---\na: b', []],
  ['markdown', '[a [b]](c(d) "e)") f', [[6, 18, 'url']]],
  ['markdown', '[a]: b\n    code\n\\* <https://c.d>', [[0, 6, 'url'], [7, 15, 'code'], [16, 18, 'code'], [19, 32, 'html']]],
  ['html', '<script a=">">// <b></script><p>', [[0, 29, 'html'], [29, 32, 'html']]],
  ['html', '<pre></PRE>a', [[0, 11, 'html']]],
  ['html', '<!-- <p> --> mailto:a@b.c', [[0, 12, 'comment'], [13, 25, 'url']]],
  ['text', '"a" https://b.c // d', [[4, 15, 'url']]],
])('finds the spans of %s %j', (type, source, spans) => {
  expect(syntaxSpans(source, type).map(({ from, to, kind }) => [from, to, kind])).toEqual(spans);
});

it('ends a string that is never closed at the end of its line', () => {
  expect(syntaxSpans('const a="unterminated // literal', 'javascript')).toEqual([{ from: 8, to: 32, kind: 'string' }]);
});
