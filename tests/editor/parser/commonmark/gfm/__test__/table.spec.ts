import { Parser } from '@/parser/commonmark/blocks';
import { Renderer } from '@/parser/html/renderer';
import { outline } from '../../__test__/helper';
import { TableNode } from '@/parser/commonmark/node';

const reader = new Parser();
const renderer = new Renderer();

describe('table', () => {
  it('basic', () => {
    const root = reader.parse('  a |  b\n --| ---\n|  c |  |\n\n e');
    expect(outline(root)).toBe(`document 1:1-5:2
  table 1:3-3:9
    tableHead 1:3-2:8
      tableRow 1:3-1:8
        tableCell 1:3-1:4
          text 1:3-1:3 "a"
        tableCell 1:6-1:8
          text 1:8-1:8 "b"
      tableDelimRow 2:2-2:8
        tableDelimCell 2:2-2:3 "--"
        tableDelimCell 2:5-2:8 "---"
    tableBody 3:1-3:9
      tableRow 3:1-3:9
        tableCell 3:2-3:5
          text 3:4-3:4 "c"
        tableCell 3:7-3:8
  paragraph 5:2-5:2
    text 5:2-5:2 "e"`);

    const html = renderer.render(root);
    const output = [
      '<table>', '<thead>', '<tr>', '<th>a</th>', '<th>b</th>', '</tr>', '</thead>', '<tbody>',
      '<tr>', '<td>c</td>', '<td></td>', '</tr>', '</tbody>', '</table>', '<p>e</p>',
    ].join('\n');
    expect(html).toBe(`${output}\n`);
  });

  it('preceded by non-empty line', () => {
    const input = ['Hello', 'World', '| a | b |', '| - | - |', '| c | d |'].join('\n');
    expect(outline(reader.parse(input))).toBe(`document 1:1-5:9
  paragraph 1:1-2:5
    text 1:1-1:5 "Hello"
    softbreak 1:6-1:6
    text 2:1-2:5 "World"
  table 3:1-5:9
    tableHead 3:1-4:9
      tableRow 3:1-3:9
        tableCell 3:2-3:4
          text 3:3-3:3 "a"
        tableCell 3:6-3:8
          text 3:7-3:7 "b"
      tableDelimRow 4:1-4:9
        tableDelimCell 4:2-4:4 "-"
        tableDelimCell 4:6-4:8 "-"
    tableBody 5:1-5:9
      tableRow 5:1-5:9
        tableCell 5:2-5:4
          text 5:3-5:3 "c"
        tableCell 5:6-5:8
          text 5:7-5:7 "d"`);
  });

  it('with aligns', () => {
    const root = reader.parse('left | center | right\n:--- | :---: | ---:\na | b | c');
    const tableNode = root.firstChild as TableNode;

    expect(tableNode.columns).toEqual([{ align: 'left' }, { align: 'center' }, { align: 'right' }]);
  });

  it('with empty cells', () => {
    const input = ['| a |  |  |', '| - | - | - |', '|  | b |  |', '|  |  | c |'].join('\n');
    const output = [
      '<table>', '<thead>', '<tr>', '<th>a</th>', '<th></th>', '<th></th>', '</tr>', '</thead>',
      '<tbody>', '<tr>', '<td></td>', '<td>b</td>', '<td></td>', '</tr>', '<tr>', '<td></td>',
      '<td></td>', '<td>c</td>', '</tr>', '</tbody>', '</table>',
    ].join('\n');

    const root = reader.parse(input);
    const html = renderer.render(root);
    expect(html).toBe(`${output}\n`);
  });
});

describe('GFM Exmaple', () => {
  const examples = [
    {
      no: 198,
      input: ['| foo | bar |', '| --- | --- |', '| baz | bim |'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>foo</th>', '<th>bar</th>', '</tr>', '</thead>',
        '<tbody>', '<tr>', '<td>baz</td>', '<td>bim</td>', '</tr>', '</tbody>', '</table>',
      ].join('\n'),
    },
    {
      no: 199,
      input: ['| abc | defghi |', ':-: | -----------:', 'bar | baz'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th align="center">abc</th>',
        '<th align="right">defghi</th>', '</tr>', '</thead>', '<tbody>', '<tr>',
        '<td align="center">bar</td>', '<td align="right">baz</td>', '</tr>', '</tbody>',
        '</table>',
      ].join('\n'),
    },
    {
      no: 200,
      input: [`| f\\|oo  |`, '| ------ |', `| b \`\\|\` az |`, `| b **\\|** im |`].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>f|oo</th>', '</tr>', '</thead>', '<tbody>', '<tr>',
        '<td>b <code>|</code> az</td>', '</tr>', '<tr>', '<td>b <strong>|</strong> im</td>',
        '</tr>', '</tbody>', '</table>',
      ].join('\n'),
    },
    {
      no: 201,
      input: ['| abc | def |', '| --- | --- |', '| bar | baz |', '> bar'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>abc</th>', '<th>def</th>', '</tr>', '</thead>',
        '<tbody>', '<tr>', '<td>bar</td>', '<td>baz</td>', '</tr>', '</tbody>', '</table>',
        '<blockquote>', '<p>bar</p>', '</blockquote>',
      ].join('\n'),
    },
    {
      no: 202,
      input: ['| abc | def |', '| --- | --- |', '| bar | baz |', 'bar', '', 'bar'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>abc</th>', '<th>def</th>', '</tr>', '</thead>',
        '<tbody>', '<tr>', '<td>bar</td>', '<td>baz</td>', '</tr>', '<tr>', '<td>bar</td>', '<td></td>',
        '</tr>', '</tbody>', '</table>', '<p>bar</p>',
      ].join('\n'),
    },
    {
      no: 203,
      input: ['| abc | def |', '| --- |', '| bar |'].join('\n'),
      output: ['<p>| abc | def |', '| --- |', '| bar |</p>'].join('\n'),
    },
    {
      no: 204,
      input: ['| abc | def |', '| --- | --- |', '| bar |', '| bar | baz | boo |'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>abc</th>', '<th>def</th>', '</tr>', '</thead>',
        '<tbody>', '<tr>', '<td>bar</td>', '<td></td>', '</tr>', '<tr>', '<td>bar</td>',
        '<td>baz</td>', '</tr>', '</tbody>', '</table>',
      ].join('\n'),
    },
    {
      no: 205,
      input: ['| abc | def |', '| --- | --- |'].join('\n'),
      output: [
        '<table>', '<thead>', '<tr>', '<th>abc</th>', '<th>def</th>', '</tr>', '</thead>',
        '</table>',
      ].join('\n'),
    },
  ];

  examples.forEach(({ no, input, output }) => {
    it(String(no), () => {
      const root = reader.parse(input);
      const html = renderer.render(root);
      expect(html).toBe(`${output}\n`);
    });
  });
});

describe('rows as GitHub reads them', () => {
  const render = (markdown: string) => renderer.render(reader.parse(markdown));
  it('makes no table when the header and divider rows differ in cells', () => {
    expect(render('| a |\n| - | - |')).toBe('<p>| a |\n| - | - |</p>\n');
  });
});

it('ends a table at a line of only a pipe, which shows as text, as GitHub does', () => {
  expect(renderer.render(reader.parse('| a | b |\n| - | - |\n| '))).toBe(
    ['<table>', '<thead>', '<tr>', '<th>a</th>', '<th>b</th>', '</tr>', '</thead>', '</table>', '<p>|</p>', ''].join('\n'),
  );
});
