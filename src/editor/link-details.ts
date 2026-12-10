import { el } from '../ui/dom';

/** A note under the link the pointer or focus is on, with its address and an Open link. */
export class LinkDetails {
  private details?: HTMLElement;
  constructor(
    private readonly follow: (event: MouseEvent, url: string) => void,
    private readonly focusDocument: () => void,
  ) {}
  get element() { return this.details; }
  close() { this.details?.remove(); }
  show(link: HTMLElement, url: string) {
    this.close();
    const open = el('a', { textContent: 'Open link', href: url, target: '_blank', rel: 'noopener noreferrer' });
    for (const type of ['click', 'auxclick'])
      open.addEventListener(type, event => this.follow(event as MouseEvent, url));
    const details = this.details = el('div', { className: 'link-details', role: 'note', ariaLabel: 'Link details' },
      el('span', { textContent: url }), open);
    document.body.append(details);
    const bounds = link.getBoundingClientRect();
    const left = Math.min(bounds.left, window.innerWidth - details.offsetWidth - 8);
    details.style.left = Math.max(8, left) + 'px';
    details.style.top = Math.min(bounds.bottom + 4, window.innerHeight - details.offsetHeight - 8) + 'px';
    const leave = (to: EventTarget | null) => { if (!details.contains(to as Node)) details.remove(); };
    details.addEventListener('mouseleave', () => leave(document.activeElement));
    details.addEventListener('focusout', event => leave(event.relatedTarget));
    details.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      this.focusDocument(); details.remove();
    });
  }
}
