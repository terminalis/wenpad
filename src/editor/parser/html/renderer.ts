import type {
  Node, HeadingNode, CodeBlockNode, ListNode, LinkNode, TableNode, TableCellNode,
} from '../commonmark/node';
import { escapeXml } from '../commonmark/common';

interface RendererOptions {
  // Raw HTML written for a soft line break
  softbreak: string;
}

/** A read-only checkbox that reads as [x] or [ ] wherever scripts and form controls are stripped. */
const checkbox = (checked: boolean) =>
  `<span role="checkbox" aria-checked="${checked}" aria-readonly="true" aria-label="${checked ? 'Completed' : 'Not completed'}">` +
  `${checked ? '[x]' : '[ ]'}</span> `;

const titleAttribute = ({ title }: LinkNode) => (title ? ` title="${escapeXml(title)}"` : '');

function getChildrenText(node: Node) {
  let result = '';
  const walker = node.walker();
  for (let event; (event = walker.next()); ) {
    const { type, literal } = event.node;
    if (type === 'text' || type === 'code') result += literal;
    else if (type === 'softbreak' || type === 'linebreak') result += ' ';
  }
  return result;
}

export class Renderer {
  private softbreak: string;

  constructor({ softbreak = '\n' }: Partial<RendererOptions> = {}) {
    this.softbreak = softbreak;
  }

  render(rootNode: Node): string {
    const out: string[] = [];
    const line = () => {
      if (out.length && !out.at(-1)!.endsWith('\n')) out.push('\n');
    };
    const walker = rootNode.walker();
    for (let event; (event = walker.next()); ) {
      const { node, entering } = event;
      const inline = (name: string, attributes = '') => {
        out.push(entering ? `<${name}${attributes}>` : `</${name}>`);
      };
      const block = (name: string, attributes = '') => {
        if (entering) line();
        inline(name, attributes);
        if (!entering) line();
      };

      switch (node.type) {
        case 'text': out.push(escapeXml(node.literal!)); break;
        case 'softbreak': out.push(this.softbreak); break;
        case 'linebreak': out.push('<br />\n'); break;
        case 'emph': inline('em'); break;
        case 'strong': inline('strong'); break;
        case 'strike': inline('del'); break;
        case 'code': out.push(`<code>${escapeXml(node.literal!)}</code>`); break;
        case 'htmlInline': out.push(node.literal!); break;
        case 'link':
          inline('a', ` href="${escapeXml((node as LinkNode).destination!)}"${titleAttribute(node as LinkNode)}`);
          break;
        case 'image': {
          const src = escapeXml((node as LinkNode).destination!), alt = escapeXml(getChildrenText(node));
          out.push(`<img src="${src}" alt="${alt}"${titleAttribute(node as LinkNode)} />`);
          walker.resumeAt(node, false);
          walker.next();
          break;
        }
        case 'heading': block(`h${(node as HeadingNode).level}`); break;
        case 'paragraph': {
          const item = node.parent, grandparent = item?.parent;
          if (grandparent?.type === 'list' && (grandparent as ListNode).listData!.tight) break;
          block('p');
          // In a spaced-out task list the checkbox sits inside the item's first paragraph, as on GitHub.
          if (entering && item?.type === 'item' && item.firstChild === node) {
            const { task, checked } = (item as ListNode).listData!;
            if (task) out.push(checkbox(checked));
          }
          break;
        }
        case 'thematicBreak': line(); out.push('<hr />'); line(); break;
        case 'blockQuote': line(); inline('blockquote'); line(); break;
        case 'htmlBlock': line(); out.push(node.literal!); line(); break;
        case 'codeBlock': {
          const language = (node as CodeBlockNode).info?.split(/\s+/)[0];
          line();
          out.push(`<pre><code${language ? ` class="language-${escapeXml(language)}"` : ''}>${escapeXml(node.literal!)}</code></pre>`);
          line();
          break;
        }
        case 'list': {
          const { type, start } = (node as ListNode).listData!;
          if (type === 'bullet') block('ul');
          else block('ol', start === 1 ? '' : ` start="${start}"`);
          break;
        }
        case 'item': {
          block('li');
          const { task, checked } = (node as ListNode).listData!, { tight } = (node.parent as ListNode).listData!;
          if (entering && task && (tight || node.firstChild?.type !== 'paragraph')) out.push(checkbox(checked));
          break;
        }
        case 'table': block('table'); break;
        case 'tableHead': block('thead'); break;
        case 'tableBody': block('tbody'); break;
        case 'tableRow':
          if (!entering && node.lastChild) {
            // Rows shorter than the header get empty cells
            const { columns } = node.parent!.parent as TableNode;
            for (let i = (node.lastChild as TableCellNode).endIdx + 1; i < columns.length; i += 1) {
              line();
              out.push('<td></td>');
              line();
            }
          }
          block('tr');
          break;
        case 'tableCell': {
          const { ignored, startIdx } = node as TableCellNode, part = node.parent!.parent!;
          if (ignored) break;
          const align = (part.parent as TableNode).columns[startIdx]?.align;
          block(part.type === 'tableHead' ? 'th' : 'td', align ? ` align="${align}"` : '');
          break;
        }
      }
    }
    line();
    return out.join('');
  }
}
