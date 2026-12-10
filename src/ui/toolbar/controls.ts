import { InsertDialogs } from '../insert-dialogs';
import { WenPadController } from '../../editor/controller';
import { commandRegistry, type CommandId } from '../../editor/commands';
import type { Preferences } from '../../preferences';
import { el, iconButton, steppedIndex } from '../dom';
import { icon } from '../icons';
import { actionIcon } from '../menu-icons';
import { keysFor, shortcutHint } from '../shortcuts';
import { toolbarGroups, toolbarVisible, toolbarLabel, documentZoomLevels, documentZoom, type ToolbarCommand } from './toolbar';
import { choiceMenu, PopupMenu } from '../popup-menu';

const menusKeys = keysFor('menus')!;
/** Commands that ask for details first, and the dialog that asks. */
const dialogs: Partial<Record<CommandId, string>> = {
  addLink: 'link', addImage: 'image', addTable: 'table', codeBlock: 'codeBlock', alignColumn: 'alignColumn',
};
const headingLabels = Array.from({ length: 7 }, (_, level) => level ? 'Heading ' + level : 'Paragraph');
const zoomLevels = documentZoomLevels.map((percent): [percent: number, label: string] => [percent, percent + '%']);
/** Pressing `button` with the pointer leaves focus, and so the selection, in the text. */
const keepFocus = (button: HTMLButtonElement) =>
  Object.assign(button, { onmousedown: (event: MouseEvent) => event.preventDefault() });
export class EditorControls {
  readonly element =
    el('div', { className: 'wenpad-controls workspace-toolbar', role: 'toolbar', ariaLabel: 'Editing tools' });
  private resize = new ResizeObserver(() => this.layoutSoon());
  private layoutTimer?: ReturnType<typeof setTimeout>;
  private subscriptions: (() => void)[] = [];
  private inserts: InsertDialogs;
  private buttons = new Map<ToolbarCommand, HTMLButtonElement>();
  private groups: HTMLElement[] = [];
  private more = keepFocus(
    iconButton('dots-vertical', 'More toolbar controls', () => this.toggleOverflow(), 'toolbar-more'));
  private menuToggle = keepFocus(iconButton('chevron-down', '', () => { this.closeMenus(); this.toggleMenus?.(); },
    'toolbar-menu-toggle'));
  private overflow =
    new PopupMenu('More toolbar controls', 'toolbar-overflow', { toolbar: true, alignEnd: true });
  private headings = new PopupMenu('Paragraph style', 'toolbar-heading-menu');
  private zoomLabel = el('span');
  private zoom = keepFocus(el('button', { type: 'button', className: 'toolbar-zoom', ariaLabel: 'Document zoom',
    ariaHasPopup: 'menu', ariaExpanded: 'false', onclick: () => this.toggleZoom() }, this.zoomLabel, icon('chevron-down')));
  private zoomMenu = new PopupMenu('Document zoom', 'toolbar-zoom-menu');
  private zoomPercent = 100;
  onFolderImage?: () => void;
  constructor(
    private controller: WenPadController,
    private find?: () => void,
    private toggleMenus?: () => void,
    private changeZoom?: (percent: number) => void
  ) {
    this.inserts = new InsertDialogs(controller);
    if (changeZoom) {
      this.element.append(this.zoom);
      this.setZoom(100);
    }
    for (const { id, label, items } of toolbarGroups) {
      const group = el('span', { className: 'toolbar-group', role: 'group', ariaLabel: label });
      group.dataset.toolbarGroup = id;
      for (const item of items) if (item !== 'find' || find) group.append(this.commandButton(item));
      this.groups.push(group);
    }
    Object.assign(this.more, { ariaExpanded: 'false', hidden: true });
    this.element.append(...this.groups, this.more,
      this.overflow.element, this.headings.element, this.zoomMenu.element);
    if (toggleMenus) {
      this.menuToggle.setAttribute('aria-controls', 'workspace-header');
      this.menuToggle.ariaKeyShortcuts = menusKeys.replace('Ctrl', 'Control').replace(/-/g, '+');
      this.element.append(this.menuToggle);
      this.setMenusHidden(false);
    }
    this.element.addEventListener('keydown', event => this.onKeyDown(event));
    this.subscriptions.push(
      controller.subscribeToolbar(() => this.refresh()),
      controller.subscribePopup(command => this.activate(command))
    );
    this.resize.observe(this.element);
    queueMicrotask(() => this.layout());
    void document.fonts.ready.then(() => this.layoutSoon());
  }
  private commandButton(id: ToolbarCommand) {
    const label = toolbarLabel(id), heading = id === 'heading', keys = keysFor(id);
    const name = heading ? 'hash' : id === 'codeBlock' ? 'terminal-2' : actionIcon(id)!;
    const button = keepFocus(iconButton(name, label, () => {
      if (id === 'find') { this.closeMenus(); this.find?.(); }
      else this.activate(id);
    }));
    button.append(el('span', { className: 'toolbar-button-label', textContent: heading ? 'Paragraph' : label }));
    if (heading) {
      button.append(icon('chevron-down'));
      Object.assign(button, { ariaHasPopup: 'menu', ariaExpanded: 'false' });
    }
    if (keys) button.title += ` (${shortcutHint(keys)})`;
    if (id === 'find') button.id = 'find-file';
    button.dataset.command = id;
    this.buttons.set(id, button);
    return button;
  }
  setVisibility(preferences: Preferences) {
    this.closeMenus();
    for (const [id, button] of this.buttons) button.hidden = !toolbarVisible(preferences, id);
    for (const group of this.groups)
      group.hidden = !group.querySelector('button:not([hidden])');
    this.layout();
  }
  setMenusHidden(hidden: boolean) {
    const label = hidden ? 'Show the menus' : 'Hide the menus';
    Object.assign(this.menuToggle,
      { ariaLabel: label, ariaExpanded: String(!hidden), title: `${label} (${shortcutHint(menusKeys)})` });
  }
  setZoom(percent?: number) {
    this.zoomPercent = documentZoom(percent);
    this.zoomLabel.textContent = this.zoomPercent + '%';
    this.zoom.title = 'Document zoom: ' + this.zoomPercent + '%';
  }
  private layoutSoon() {
    this.layoutTimer ??= setTimeout(() => { this.layoutTimer = undefined; this.layout(); }, 200);
  }
  private layout() {
    if (!this.element.isConnected || !this.element.clientWidth) return;
    const focused = document.activeElement as HTMLElement;
    const hadFocus = this.element.contains(focused);
    const wasOverflowOpen = !this.overflow.element.hidden;
    const previousOverflow = [...this.overflow.element.children];
    for (const [index, group] of this.groups.entries()) {
      // Keep unchanged controls attached: moving a pressed button's ancestor
      // between pointerdown and pointerup can swallow the click in WebKit.
      if (group.parentElement !== this.element)
        this.element.insertBefore(group,
          this.groups.slice(index + 1).find(next => next.parentElement === this.element) ?? this.more);
    }
    const groups = this.groups.filter(group => !group.hidden);
    groups.forEach((group, index) => group.classList.toggle('first-visible', index === 0));
    this.more.hidden = true;
    const widths = groups.map(group => group.getBoundingClientRect().width);
    const total = widths.reduce((sum, width) => sum + width, 0);
    const toolbarWidth = this.element.clientWidth - this.menuToggle.getBoundingClientRect().width - this.zoom.getBoundingClientRect().width;
    if (total > toolbarWidth) {
      this.more.hidden = false;
      const available = toolbarWidth - this.more.getBoundingClientRect().width;
      let used = 0, overflow = false;
      groups.forEach((group, index) => {
        used += widths[index]; overflow ||= used > available;
        if (overflow) {
          this.overflow.element.append(group);
        }
      });
    }
    const overflowChanged = previousOverflow.length !== this.overflow.element.children.length ||
      previousOverflow.some((group, index) => group !== this.overflow.element.children[index]);
    if (overflowChanged) this.closeMenus();
    else if (this.more.hidden) this.overflow.close();
    if (hadFocus) {
      if (focused.getClientRects().length) focused.focus({ preventScroll: true });
      else if (!this.more.hidden) this.more.focus({ preventScroll: true });
    }
    if (wasOverflowOpen && !overflowChanged && !this.more.hidden)
      this.overflow.open(this.more, this.overflow.element.contains(focused) ? focused as HTMLButtonElement : undefined);
  }
  private toggleOverflow() {
    if (!this.overflow.element.hidden) this.overflow.close(true);
    else { this.closeMenus(); this.overflow.open(this.more); }
  }
  private toggleZoom() {
    this.closeMenus(this.zoomMenu);
    choiceMenu(this.zoomMenu, this.zoom, zoomLevels, this.zoomPercent, percent => this.changeZoom?.(percent));
  }
  private closeMenus(except?: PopupMenu) {
    for (const menu of [this.overflow, this.headings, this.zoomMenu]) if (menu !== except) menu.close();
  }
  private onKeyDown(event: KeyboardEvent) {
    if (!(event.target instanceof HTMLButtonElement) || event.target.closest('.toolbar-popup')) return;
    const target = event.target;
    if (['ArrowDown', 'ArrowUp'].includes(event.key) && (target === this.more || target === this.zoom || target.dataset.command === 'heading')) {
      event.preventDefault();
      if (target === this.more) this.toggleOverflow(); else if (target === this.zoom) this.toggleZoom(); else this.activate('heading');
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = [...this.element.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
        .filter(button => !button.closest('.toolbar-popup') && button.getClientRects().length > 0);
      buttons[steppedIndex(event.key, buttons.indexOf(target), buttons.length)!]?.focus();
    }
  }
  activate(command: CommandId) {
    if (this.controller.commandState(command).disabled) return;
    if (command === 'heading') return this.popup();
    this.closeMenus();
    const dialog = dialogs[command];
    if (dialog) this.openInsert(dialog); else this.controller.execute(command);
  }
  openInsert(kind: string) {
    if (kind === 'folderImage') return this.onFolderImage?.();
    this.closeMenus();
    this.inserts.open(kind);
  }
  refresh() {
    for (const [id, button] of this.buttons) {
      if (id === 'find') continue;
      const state = this.controller.commandState(id);
      button.disabled = state.disabled;
      if (id === 'heading')
        button.querySelector('.toolbar-button-label')!.textContent = this.controller.blockLabel();
      if ('state' in commandRegistry[button.dataset.command as CommandId])
        button.setAttribute('aria-pressed', String(state.selected));
    }
    if (this.controller.commandState('heading').disabled) this.headings.close();
  }
  private popup() {
    const button = this.buttons.get('heading')!;
    const anchor = button.getClientRects().length && !this.overflow.element.contains(button) ? button : this.more;
    this.closeMenus(this.headings);
    this.inserts.close();
    const context = this.controller.captureSourceContext();
    const options = headingLabels.map((label, level): [number, Node] => {
      const text = el('span', { textContent: label });
      text.dataset.headingLevel = String(level);
      return [level, text];
    });
    choiceMenu(this.headings, anchor, options, headingLabels.indexOf(this.controller.blockLabel()), level => {
      if (!context.valid()) return;
      context.restore();
      this.controller.execute('heading', level);
    });
  }
  dispose() {
    this.overflow.dispose(); this.headings.dispose(); this.zoomMenu.dispose();
    this.inserts.dispose();
    this.resize.disconnect();
    clearTimeout(this.layoutTimer);
    this.subscriptions.forEach((fn) => fn());
    this.element.remove();
  }
}
