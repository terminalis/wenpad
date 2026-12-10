import { Parser } from '@/parser/commonmark/blocks';
import { findNodeAtPosition } from '@/parser';
import { outline } from './helper';

const reader = new Parser();

it.each([
  ['text', 'Hello World', `document 1:1-1:11
  paragraph 1:1-1:11
    text 1:1-1:11 "Hello World"`],
  ['text of only a delimiter', '<hi', `document 1:1-1:3
  paragraph 1:1-1:3
    text 1:1-1:3 "<hi"`],
  ['text ending in a character with no inline meaning: <', 'a <', `document 1:1-1:3
  paragraph 1:1-1:3
    text 1:1-1:3 "a <"`],
  ['text ending in a character with no inline meaning: &', 'a &', `document 1:1-1:3
  paragraph 1:1-1:3
    text 1:1-1:3 "a &"`],
  ['text ending in a character with no inline meaning: "', 'say "hi"', `document 1:1-1:8
  paragraph 1:1-1:8
    text 1:1-1:8 "say \\"hi\\""`],
  ['indented lines and a line break', '  Hello  \n  World', `document 1:1-2:7
  paragraph 1:3-2:7
    text 1:3-1:7 "Hello"
    linebreak 1:8-1:10
    text 2:3-2:7 "World"`],
  ['emphasis', 'Hello *World*', `document 1:1-1:13
  paragraph 1:1-1:13
    text 1:1-1:6 "Hello "
    emph 1:7-1:13
      text 1:8-1:12 "World"`],
  ['strong emphasis', 'Hello **World**', `document 1:1-1:15
  paragraph 1:1-1:15
    text 1:1-1:6 "Hello "
    strong 1:7-1:15
      text 1:9-1:13 "World"`],
  ['image', 'Hello ![World](http://nhn.com)', `document 1:1-1:30
  paragraph 1:1-1:30
    text 1:1-1:6 "Hello "
    image 1:7-1:30
      text 1:9-1:13 "World"`],
  ['text with entities', '&#91; Hello &#93;', `document 1:1-1:17
  paragraph 1:1-1:17
    text 1:1-1:17 "[ Hello ]"`],
  ['link', 'Hello [World](http://nhn.com)', `document 1:1-1:29
  paragraph 1:1-1:29
    text 1:1-1:6 "Hello "
    link 1:7-1:29
      text 1:8-1:12 "World"`],
  ['code span', 'Hello ``World``', `document 1:1-1:15
  paragraph 1:1-1:15
    text 1:1-1:6 "Hello "
    code 1:7-1:15 "World"`],
  ['raw HTML', 'Hello <strong>World</strong>', `document 1:1-1:28
  paragraph 1:1-1:28
    text 1:1-1:6 "Hello "
    htmlInline 1:7-1:14 "<strong>"
    text 1:15-1:19 "World"
    htmlInline 1:20-1:28 "</strong>"`],
  ['autolink', 'Hello <http://nhn.com>', `document 1:1-1:22
  paragraph 1:1-1:22
    text 1:1-1:6 "Hello "
    link 1:7-1:22
      text 1:8-1:21 "http://nhn.com"`],
  ['autolink to an e-mail address', 'Hello <world@nhn.com>', `document 1:1-1:21
  paragraph 1:1-1:21
    text 1:1-1:6 "Hello "
    link 1:7-1:21
      text 1:8-1:20 "world@nhn.com"`],
  ['soft break', 'Hello\nWorld', `document 1:1-2:5
  paragraph 1:1-2:5
    text 1:1-1:5 "Hello"
    softbreak 1:6-1:6
    text 2:1-2:5 "World"`],
  ['line break from spaces, which belong to it', 'Hello   \nWorld', `document 1:1-2:5
  paragraph 1:1-2:5
    text 1:1-1:5 "Hello"
    linebreak 1:6-1:9
    text 2:1-2:5 "World"`],
  ['line break from a backslash, which belongs to it', 'Hello\\\nWorld', `document 1:1-2:5
  paragraph 1:1-2:5
    text 1:1-1:5 "Hello"
    linebreak 1:6-1:7
    text 2:1-2:5 "World"`],
  ['heading', '# Hello *World*', `document 1:1-1:15
  heading 1:1-1:15
    text 1:3-1:8 "Hello "
    emph 1:9-1:15
      text 1:10-1:14 "World"`],
  ['heading of level 3', '### Hello *World*', `document 1:1-1:17
  heading 1:1-1:17
    text 1:5-1:10 "Hello "
    emph 1:11-1:17
      text 1:12-1:16 "World"`],
  ['list item with an indented second paragraph', '   - Hello\n\n     World', `document 1:1-3:10
  list 1:4-3:10
    item 1:4-3:10
      paragraph 1:6-1:10
        text 1:6-1:10 "Hello"
      paragraph 3:6-3:10
        text 3:6-3:10 "World"`],
  ['nested block quote', '> Hello\n> > World', `document 1:1-2:9
  blockQuote 1:1-2:9
    paragraph 1:3-1:7
      text 1:3-1:7 "Hello"
    blockQuote 2:3-2:9
      paragraph 2:5-2:9
        text 2:5-2:9 "World"`],
  ['code block holding an empty line', '```\n\n```\nHello', `document 1:1-4:5
  codeBlock 1:1-3:3 "\\n"
  paragraph 4:1-4:5
    text 4:1-4:5 "Hello"`],
  ['code span over several lines', '`a\n  b\n   c`\n d', `document 1:1-4:2
  paragraph 1:1-4:2
    code 1:1-3:5 "a b c"
    softbreak 3:6-3:6
    text 4:2-4:2 "d"`],
  ['tokens merged into text', '\\ Text *\n[ Text !\n![ Text ]', `document 1:1-3:9
  paragraph 1:1-3:9
    text 1:1-1:8 "\\\\ Text *"
    softbreak 1:9-1:9
    text 2:1-2:8 "[ Text !"
    softbreak 2:9-2:9
    text 3:1-3:9 "![ Text ]"`],
  ['link definition', '[foo]: test', `document 1:1-1:11
  refDef 1:1-1:11`],
  ['link definition with a title', '[foo]: test "title"', `document 1:1-1:19
  refDef 1:1-1:19`],
  ['link definition over two lines', '[foo]:\n  test', `document 1:1-2:6
  refDef 1:1-2:6`],
  ['link definition over two lines with a title', '[foo]:\n  test "title"', `document 1:1-2:14
  refDef 1:1-2:14`],
  ['link definition with a title over several lines', '[foo]:\n  test "\n  tit  \n  l  \n  e"', `document 1:1-5:4
  refDef 1:1-5:4`],
])('places %s', (_name, source, expected) => {
  expect(outline(reader.parse(source))).toBe(expected);
});

describe('findNodeAtPosition()', () => {
  it('finds the innermost node at a position', () => {
    const root = reader.parse('# Hello *World*\n\n- Item 1\n- Item **2**');
    const at = (line: number, column: number) => findNodeAtPosition(root, [line, column]);

    expect(at(1, 1)).toMatchObject({ type: 'heading' });
    expect(at(1, 3)).toMatchObject({ type: 'text', literal: 'Hello ' });
    expect(at(1, 9)).toMatchObject({ type: 'emph', firstChild: { literal: 'World' } });
    expect(at(1, 10)).toMatchObject({ type: 'text', literal: 'World' });
    expect(at(3, 1)).toMatchObject({ type: 'item' });
    expect(at(3, 3)).toMatchObject({ type: 'text', literal: 'Item 1' });
    expect(at(4, 8)).toMatchObject({ type: 'strong', firstChild: { literal: '2' } });
    expect(at(4, 10)).toMatchObject({ type: 'text', literal: '2' });
    expect(at(5, 1)).toBeNull();
  });

  it('gives the enclosing node between children and null outside the document', () => {
    const root = reader.parse('# Hello\n\nWorld');

    expect(findNodeAtPosition(root, [2, 1])).toBe(root);
    expect(findNodeAtPosition(root, [4, 1])).toBeNull();
  });
});
