import { Parser } from '@/parser/commonmark/blocks';
import { HeadingNode, CodeBlockNode } from '@/parser/commonmark/node';

const parser = new Parser();

describe('headingType ', () => {
  it('atx heading', () => {
    const root = parser.parse('# Heading');
    const heading = root.firstChild as HeadingNode;

    expect(heading.headingType).toBe('atx');
  });

  it('setext heading', () => {
    const root = parser.parse('Heading\n----');
    const heading = root.firstChild as HeadingNode;

    expect(heading.headingType).toBe('setext');
  });
});

describe('CodeBlockNode', () => {
  it('info string', () => {
    const root = parser.parse('```   javascript  ');
    const codeBlock = root.firstChild as CodeBlockNode;

    expect(codeBlock.info).toBe('javascript');
  });
});
