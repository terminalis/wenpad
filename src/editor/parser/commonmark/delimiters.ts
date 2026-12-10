import { Node, createNode, moveBetween } from './node';

export const C_ASTERISK = 42;
export const C_UNDERSCORE = 95;
export const C_TILDE = 126;

export type DelimiterCC = typeof C_ASTERISK | typeof C_UNDERSCORE | typeof C_TILDE;

export type Delimiter = {
  cc: DelimiterCC;
  numdelims: number;
  origdelims: number;
  node: Node;
  previous: Delimiter | null;
  next: Delimiter | null;
  canOpen: boolean;
  canClose: boolean;
};

function matches(opener: Delimiter, closer: Delimiter) {
  // as on github.com, tildes skip openers in the same way as * and _
  const oddMatch =
    (closer.canOpen || opener.canClose) &&
    closer.origdelims % 3 !== 0 &&
    (opener.origdelims + closer.origdelims) % 3 === 0;
  return opener.cc === closer.cc && opener.canOpen && !oddMatch;
}

/** The runs of *, _ and ~ that may still open or close emphasis, strong emphasis or strikethrough. */
export class DelimiterStack {
  top: Delimiter | null = null;

  push(delim: Omit<Delimiter, 'previous' | 'next'>) {
    const previous = this.top;
    this.top = { ...delim, previous, next: null };
    if (previous) {
      previous.next = this.top;
    }
  }

  remove(delim: Delimiter) {
    if (delim.previous !== null) {
      delim.previous.next = delim.next;
    }
    if (delim.next === null) {
      this.top = delim.previous;
    } else {
      delim.next.previous = delim.previous;
    }
  }

  // Turn the delimiters above bottom into nodes, and take them all off the stack.
  process(bottom: Delimiter | null) {
    const openersBottom = {
      [C_UNDERSCORE]: [bottom, bottom, bottom],
      [C_ASTERISK]: [bottom, bottom, bottom],
      [C_TILDE]: [bottom, bottom, bottom],
    };

    // find first closer above bottom:
    let closer = this.top;
    while (closer !== null && closer.previous !== bottom) {
      closer = closer.previous;
    }
    // move forward, looking for closers, and handling each
    while (closer !== null) {
      const { cc, next }: Delimiter = closer;
      if (!closer.canClose) {
        closer = next;
        continue;
      }

      // found emphasis closer. now look back for first matching opener:
      const lowest = openersBottom[cc][closer.origdelims % 3];
      let opener = closer.previous;
      while (opener !== null && opener !== bottom && opener !== lowest && !matches(opener, closer)) {
        opener = opener.previous;
      }

      if (opener === null || opener === bottom || opener === lowest) {
        // Set lower bound for future searches for openers:
        openersBottom[cc][closer.origdelims % 3] = closer.previous;
        if (!closer.canOpen) {
          // We can remove a closer that can't be an opener,
          // once we've seen there's no matching opener:
          this.remove(closer);
        }
        closer = next;
        continue;
      }

      // remove elts between opener and closer in delimiters stack
      opener.next = closer;
      closer.previous = opener;

      if (cc === C_TILDE && opener.numdelims !== closer.numdelims) {
        // as on github.com, tilde runs of different lengths both stay literal
        this.remove(opener);
        this.remove(closer);
        closer = next;
        continue;
      }

      // calculate actual number of delimiters used from closer
      const useDelims = closer.numdelims >= 2 && opener.numdelims >= 2 ? 2 : 1;
      const openerInl = opener.node;
      const closerInl = closer.node;
      const [, openerEnd] = openerInl.sourcepos!;
      const [closerStart] = closerInl.sourcepos!;

      // build contents for new emph element
      const type = cc === C_TILDE ? 'strike' : useDelims === 1 ? 'emph' : 'strong';
      const newNode = createNode(type, [
        [openerEnd[0], openerEnd[1] - useDelims + 1],
        [closerStart[0], closerStart[1] + useDelims - 1],
      ]);
      moveBetween(openerInl.next, closerInl, newNode);
      openerInl.insertAfter(newNode);

      // remove used delimiters from stack elts and inlines
      openerEnd[1] -= useDelims;
      closerStart[1] += useDelims;
      openerInl.literal = openerInl.literal!.slice(useDelims);
      closerInl.literal = closerInl.literal!.slice(useDelims);
      opener.numdelims -= useDelims;
      closer.numdelims -= useDelims;

      // if opener has 0 delims, remove it and the inline
      if (opener.numdelims === 0) {
        openerInl.unlink();
        this.remove(opener);
      }

      // if closer has 0 delims, remove it and the inline
      if (closer.numdelims === 0) {
        closerInl.unlink();
        this.remove(closer);
        closer = next;
      }
    }

    // remove all delimiters
    while (this.top !== null && this.top !== bottom) {
      this.remove(this.top);
    }
  }
}
