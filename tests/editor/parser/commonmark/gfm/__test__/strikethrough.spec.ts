import { Parser } from '@/parser/commonmark/blocks';
import { Renderer } from '@/parser/html/renderer';
import { outline } from '../../__test__/helper';

const reader = new Parser();
const renderer = new Renderer();

describe('strikethrough', () => {
  // https://github.github.com/gfm/#example-491
  it('GFM Example 491', () => {
    const root = reader.parse('~~Hi~~ Hello, world!');
    const html = renderer.render(root);

    expect(html).toBe('<p><del>Hi</del> Hello, world!</p>\n');
  });

  it('GFM Example 492', () => {
    const input = ['This ~~has a', '', 'new paragraph~~.'].join('\n');
    const output = ['<p>This ~~has a</p>', '<p>new paragraph~~.</p>'].join('\n');

    const root = reader.parse(input);
    const html = renderer.render(root);

    expect(html).toEqual(`${output}\n`);
  });

  it('basic example', () => {
    const root = reader.parse('Hello ~~World~~');

    expect(outline(root)).toBe(`document 1:1-1:15
  paragraph 1:1-1:15
    text 1:1-1:6 "Hello "
    strike 1:7-1:15
      text 1:9-1:13 "World"`);

    const html = renderer.render(root);

    expect(html).toBe('<p>Hello <del>World</del></p>\n');
  });

  it('strikes through between single tildes', () => {
    const root = reader.parse('~Hi~ and ~~there~~');

    expect(outline(root)).toBe(`document 1:1-1:18
  paragraph 1:1-1:18
    strike 1:1-1:4
      text 1:2-1:3 "Hi"
    text 1:5-1:9 " and "
    strike 1:10-1:18
      text 1:12-1:16 "there"`);
    expect(renderer.render(root)).toBe('<p><del>Hi</del> and <del>there</del></p>\n');
  });

  it('keeps runs of three or more tildes literal', () => {
    for (const input of [
      'This will ~~~not~~~ strike.',
      '~~Hello~~~~~~World~~~',
      'Hello~~~~~~World~~~~~',
    ]) {
      expect(renderer.render(reader.parse(input))).toBe(`<p>${input}</p>\n`);
    }
  });

  it('keeps tilde runs of different lengths literal', () => {
    for (const input of ['~~Hi~ there', '~Hi~~ there', '~~a~ b~~']) {
      expect(renderer.render(reader.parse(input))).toBe(`<p>${input}</p>\n`);
    }
  });

  it('pairs tilde runs inside words as github.com does', () => {
    const pairs = [
      ['~~foo~bar~~', '<del>foo~bar</del>'],
      ['~foo~~bar~', '<del>foo~~bar</del>'],
      ['~~approx~5~~', '<del>approx~5</del>'],
      ['~~a~b~', '~~a<del>b</del>'],
      ['~a~~b~~', '~a<del>b</del>'],
    ];

    for (const [input, html] of pairs) {
      expect(renderer.render(reader.parse(input))).toBe(`<p>${html}</p>\n`);
    }
  });

  it('nested delimiters (with emphasis)', () => {
    const root = reader.parse('~~*Hello*~~**~~World~~**');

    expect(outline(root)).toBe(`document 1:1-1:24
  paragraph 1:1-1:24
    strike 1:1-1:11
      emph 1:3-1:9
        text 1:4-1:8 "Hello"
    strong 1:12-1:24
      strike 1:14-1:22
        text 1:16-1:20 "World"`);

    const html = renderer.render(root);

    expect(html).toBe('<p><del><em>Hello</em></del><strong><del>World</del></strong></p>\n');
  });
});
