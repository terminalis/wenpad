import { button, el, iconButton, onDocumentClick, steppedIndex } from './dom';
import { icon, type IconName } from './icons';
/** A keyboard-accessible menu or overflow toolbar anchored to a control. */
export class PopupMenu {
  readonly element = document.createElement('div');
  private anchor?: HTMLElement;
  private abort = new AbortController();
  private removeOutside?: () => void;
  constructor(label: string, className: string, private options: { toolbar?: boolean; alignEnd?: boolean } = {}) {
    this.element.className = 'toolbar-popup ' + className;
    this.element.setAttribute('role', options.toolbar ? 'toolbar' : 'menu');
    this.element.setAttribute('aria-label', label);
    this.element.tabIndex = -1;
    this.element.hidden = true;
    this.element.addEventListener('mousedown', event => event.preventDefault());
    this.element.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); this.close(true);
      } else if (event.key === 'Tab') this.close(true);
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End', ...(options.toolbar ? ['ArrowLeft', 'ArrowRight'] : [])].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        const items = this.items(), current = items.indexOf(document.activeElement as HTMLButtonElement);
        items[steppedIndex(event.key, current, items.length)!]?.focus();
      }
    });
    document.addEventListener('focusin', event => {
      if (event.target instanceof Node && !this.element.contains(event.target) && !this.anchor?.contains(event.target)) this.close();
    }, { signal: this.abort.signal });
    window.addEventListener('resize', () => this.close(true), { signal: this.abort.signal });
  }
  private items() {
    return [...this.element.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
      .filter(button => !button.hidden && button.getClientRects().length > 0);
  }
  open(anchor: HTMLElement, selected?: HTMLButtonElement) {
    this.anchor = anchor;
    this.removeOutside?.();
    this.removeOutside = onDocumentClick([this.element, anchor], () => this.close());
    anchor.setAttribute('aria-expanded', 'true');
    this.element.hidden = false;
    this.element.scrollTop = 0;
    const bounds = anchor.getBoundingClientRect(), edge = 8;
    const width = this.element.getBoundingClientRect().width;
    const left = this.options.alignEnd ? bounds.right - width : bounds.left;
    this.element.style.left = Math.max(edge, Math.min(left, document.documentElement.clientWidth - width - edge)) + 'px';
    this.element.style.maxHeight = Math.max(64, window.innerHeight - bounds.bottom - edge - 4) + 'px';
    this.element.style.top = bounds.bottom + 4 + 'px';
    (selected ?? this.items()[0] ?? this.element).focus({ preventScroll: true });
  }
  close(focus = false) {
    if (this.element.hidden) return;
    this.removeOutside?.();
    this.element.hidden = true;
    this.anchor?.setAttribute('aria-expanded', 'false');
    if (focus && this.anchor?.getClientRects().length) this.anchor.focus({ preventScroll: true });
  }
  dispose() { this.abort.abort(); this.removeOutside?.(); this.element.remove(); }
}
/** A ⋯ menu item: its label, icon and what it does. One with `checked` shows a switch, on or off. */
export type MenuItem = [label: string, icon: IconName, run: () => void, checked?: boolean];
/** A ⋯ button that opens `items` in `menu` as the actions for `target`; a function gives the items as they are when ⋯
 * is pressed. */
export function moreButton(menu: PopupMenu, target: string, items: MenuItem[] | (() => MenuItem[]),
  className = 'folder-row-more') {
  const label = `Actions for ${target}`;
  const toggle = iconButton('dots-vertical', label, () => {
    if (toggle.getAttribute('aria-expanded') === 'true') return menu.close(true);
    menu.element.setAttribute('aria-label', label);
    menu.element.replaceChildren(...(typeof items === 'function' ? items() : items).map(([text, name, run, checked]) => {
      // Focus goes back to ⋯ first, so the dialog that follows returns focus there.
      const item = Object.assign(button(text, () => { menu.close(true); run(); }), { role: 'menuitem' });
      item.prepend(icon(name));
      if (checked !== undefined) {
        Object.assign(item, { role: 'menuitemcheckbox', ariaChecked: String(checked) });
        item.append(el('span', { className: 'menu-switch', ariaHidden: 'true' }));
      }
      return item;
    }));
    menu.open(toggle);
  }, className);
  return Object.assign(toggle, { ariaHasPopup: 'menu', ariaExpanded: 'false' });
}
/** Opens `menu` at `anchor` with `options` to pick one from, `current` ticked and focused; closes it when it is open. */
export function choiceMenu<T>(menu: PopupMenu, anchor: HTMLElement, options: [value: T, label: string | Node][],
  current: T, pick: (value: T) => void) {
  if (!menu.element.hidden) return menu.close(true);
  const items = options.map(([value, label]) => {
    const checked = value === current;
    return el('button', { type: 'button', role: 'menuitemradio', ariaChecked: String(checked),
      onclick: () => { menu.close(true); pick(value); } },
    el('span', { className: 'toolbar-menu-check' }, ...(checked ? [icon('check')] : [])), label);
  });
  menu.element.replaceChildren(...items);
  menu.open(anchor, items[options.findIndex(([value]) => value === current)]);
}
