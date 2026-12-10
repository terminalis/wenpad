import { BlockNode, Node } from '@/parser/commonmark/node';

/** The tree as text: a line per node with its type, source position and own text, children indented. */
export function outline(node: Node, indent = ''): string {
  const [[line1, column1], [line2, column2]] = node.sourcepos!;
  const own = node.literal ?? ((node as BlockNode).stringContent || null);
  const lines = [`${indent}${node.type} ${line1}:${column1}-${line2}:${column2}${own === null ? '' : ' ' + JSON.stringify(own)}`];
  for (let child = node.firstChild; child; child = child.next) lines.push(outline(child, indent + '  '));
  return lines.join('\n');
}
