// The desktop app: the shared app in a Tauri window, with the files the system asks WenPad to open, and git and
// GitHub for repository folders. It has no landing page.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { homeDir } from '@tauri-apps/api/path';
import { openPaths, start } from '../app';
import './git.css';
import type { Extensions } from '../extensions';
import { notice } from '../ui/dom';
import { accountButton } from './account';
import { cloneButton, cloneCommand } from './clone';
import { diskPath, fileFolder } from './files';
import { offerRepository } from './folder';
import { openHistory } from './history';
import { askBeforeQuitting } from './quit';
import { changed, saveAll } from './save';
import { gitPreferences } from './save-dialog';
import { githubStatus, syncCommand, syncInFolder } from './sync';

/** Opens the files handed to WenPad that are waiting. */
const openFiles = async () => {
  const paths = await invoke<string[]>('opened_files');
  if (paths.length) await openPaths(paths);
};
/** The window frame takes WenPad's background and text colours, and its light or dark appearance. */
const colourFrame = () => {
  const root = document.documentElement, style = getComputedStyle(root);
  void invoke('set_frame', {
    dark: root.dataset.theme === 'dark',
    background: style.getPropertyValue('--bg').trim(),
    text: style.getPropertyValue('--ink').trim(),
  }).catch(() => {});
};
const extensions: Extensions = {
  save: saveAll, changed, history: openHistory,
  folder: (source, panel) => { offerRepository(source, panel); syncInFolder(source, panel); },
  home: (header, actions) => { accountButton(header); cloneButton(actions); },
  workspace: (doc, header, footer) => { accountButton(header); githubStatus(doc, footer); },
  commands: doc => [cloneCommand, syncCommand(doc)],
  preferences: gitPreferences, diskPath,
};
// Home shows a file opened on its own by its folder from the user folder, so that is looked up before the first screen.
void homeDir().catch(() => '').then(home => {
  extensions.fileFolder = identity => fileFolder(home, identity);
  return start({ extensions });
}).then(async () => {
  colourFrame();
  new MutationObserver(colourFrame).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  await askBeforeQuitting();
  // Files handed over before the page listens wait in the app, so take them after listening starts.
  await listen('open-files', () => void openFiles().catch(notice));
  await openFiles().catch(notice);
});
