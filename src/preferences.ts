import { store } from './documents/store';
import type { Theme } from './documents/types';
import { notice } from './ui/dom';
import { signal } from './signal';
export interface SubstitutionRule { replace: string; with: string; enabled: boolean; }
export interface Preferences {
  capitalise?: boolean;
  smartQuotes?: boolean;
  continueLists?: boolean;
  showLinkDetails?: boolean;
  showStatsWhileTyping?: boolean;
  spellcheck?: Partial<Record<'markdown' | 'code', boolean>>;
  substitutions?: SubstitutionRule[];
  automaticSubstitution?: boolean;
  toolbarGroups?: Record<string, boolean>;
  toolbarItems?: Record<string, boolean>;
  documentZoom?: number;
  menusHidden?: boolean;
  theme?: Theme;
  /** Home: whether Favourites and the recent folders show, and how many recent files are listed (all when unset). */
  homeFavourites?: boolean;
  homeFolders?: boolean;
  homeRecentLimit?: 10 | 25 | 'all';
  /** Home: Favourites as cards or rows, and their order (last opened, newest first, when unset). */
  homeFavouritesView?: 'grid' | 'list';
  homeFavouritesSort?: 'title-asc' | 'title-desc' | 'opened-desc' | 'opened-asc';
  lineNumbers?: boolean;
  showComments?: boolean;
  syntaxHighlighting?: boolean;
  whitespace?: boolean;
  wordWrap?: boolean;
  /** Where Clone repository's folder picker starts: the folder the last clone went into. */
  cloneFolder?: string;
  commitTemplate?: string;
  /** The name and email for commits whenever git has none. */
  gitAuthor?: { name: string; email: string };
}
declare global {
  /** The saved theme, which the desktop app gives the page before it loads. */
  interface Window { wenpadTheme?: unknown }
}
export async function loadPreferences(): Promise<Preferences> {
  return (await store.get<Preferences>('preferences', 'device')) ?? {};
}
let saving = Promise.resolve();
/** Merge the patch into the stored preferences. Saves run one at a time, so none loses another's patch. */
export function savePreferences(patch: Preferences): Promise<void> {
  const saved = saving.then(async () => {
    await store.change([{ store: 'preferences', key: 'device', value: { ...await loadPreferences(), ...patch } }]);
  });
  saving = saved.catch(() => {});
  return saved;
}
export class DevicePreferences {
  value: Preferences = { theme: 'system' };
  private changed = signal();
  /** Calls the listener now and after every change, the system appearance's under "system" too. */
  subscribe(listener: () => void) { const off = this.changed.on(listener); listener(); return off; }
  private system = matchMedia('(prefers-color-scheme: dark)');
  private printing = matchMedia('print');
  constructor() {
    this.system.addEventListener('change', () => {
      if (this.value.theme !== 'system' || this.printing.matches) return;
      this.applyTheme();
      this.changed.emit();
    });
    const saved = window.wenpadTheme;
    if (saved === 'light' || saved === 'dark') this.value = { theme: saved };
    this.applyTheme();
  }
  async load() {
    try {
      const preferences = await loadPreferences();
      this.value = { theme: 'system', ...preferences };
    } catch (e) {
      notice(e);
    }
    this.applyTheme();
    this.changed.emit();
  }
  async save(patch: Preferences) {
    this.value = { ...this.value, ...patch };
    this.applyTheme();
    this.changed.emit();
    try {
      await savePreferences(patch);
    } catch (e) {
      notice('Preferences could not be saved on this device. ' + String(e));
    }
  }
  /** The appearance in use: the chosen one, or the system's. */
  get appearance() {
    const { theme } = this.value;
    return theme === 'system' || !theme ? (this.system.matches ? 'dark' : 'light') : theme;
  }
  private applyTheme() {
    document.documentElement.dataset.theme = this.appearance;
    const background = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')!.setAttribute('content', background);
  }
}
