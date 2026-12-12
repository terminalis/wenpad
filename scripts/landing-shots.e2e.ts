// Screenshots of the real app for the landing page: npm run app:build-test, then npm run landing-shots (Windows).
// Drives the test app with a sample folder and writes website/landing/<shot>-<theme>-<size>.webp, plus their sizes in
// website/landing-shots.js. Re-run it whenever the workspace changes, then commit both.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import existing from '../website/landing-shots.js';
import { $, browser, expect } from '@wdio/globals';
import { fixClock, folder, openFolder, reset, theme, windowSize } from '../tests/app/kit';

const sample: Record<string, string> = {
  'trip-notes.md': '# Trip notes\n\n**Day 1:** the harbour, then the old town.\n\n| Stop | Time |\n| --- | --- |\n| Harbour | 09:00 |\n| Old town | 11:30 |\n\n- [x] Book the ferry\n- [ ] Find the market\n',
  'guide.md': '# Guide\n\nHow to use the project, step by step.\n\n## Getting started\n\n1. Open the `field-notes` folder.\n2. Pick a file from the tree.\n3. Save writes straight back to it.\n',
  'README.md': '# Field notes\n\nNotes and guides for the project.\n',
  'site.yaml': '# Site settings\ntitle: "Field notes"\ndraft: false\npages: 3\nnav:\n  - guide.md\n  - README.md\n',
  'theme.css': '/* Reading width */\n.page {\n  max-width: 72ch;\n  line-height: 1.6;\n}\n',
  'to-do.txt': 'Call the venue by Friday.\nBring the long cable.\n',
  'stops.json': '{\n  "stops": 3,\n  "start": "09:00",\n  "walk": true\n}\n',
  'drafts/ideas.md': '# Ideas\n',
};
const sizes = { desktop: { width: 880, height: 600 }, phone: { width: 390, height: 640 } } as const;
type Size = keyof typeof sizes;
type Theme = 'light' | 'dark';

const md = () => $('.md-mode .ProseMirror');
const dialog = (label: string) => $(`dialog[aria-label="${label}"]`);

/** Opens the sample folder, named field-notes, in a fresh app of this size and appearance. */
async function start(t: Theme, size: Size, changes: Record<string, string> = {}) {
  await reset();
  await windowSize(sizes[size].width, sizes[size].height);
  await theme(t);
  // A fixed clock keeps Version history times the same on every run.
  await fixClock('2026-10-01T10:24:00');
  const files = Object.entries({ ...sample, ...changes }).map(([path, text]) => [`field-notes/${path}`, text]);
  return join(await folder(Object.fromEntries(files)), 'field-notes');
}

/** Opens the folder through Home and one of its top-level files from the dialog that follows. */
async function openFromHome(root: string, name: string) {
  await openFolder(root);
  await dialog('Open a file in field-notes').$(`button[title="${name}"]`).click();
  await expect($('#document-title')).toHaveText(name);
}

const shown = (which: 'documents' | 'repository') =>
  browser.execute(which => !document.getElementById('workspace')!.classList.contains('hide-' + which), which);

/** Opens another file from the workspace's Folder panel. */
async function openFromPanel(name: string, size: Size) {
  if (size === 'phone') await $('#repository-toggle').click();
  await $('#repository-panel').$(`button[title="${name}"]`).click();
  await expect($('#document-title')).toHaveText(name);
  if (size === 'phone' && await shown('repository')) await $('#repository-toggle').click();
}

/** Shows or hides a side panel (desktop) or drawer (phone). */
async function panel(which: 'documents' | 'repository', open: boolean) {
  if (await shown(which) !== open) await $(`#${which}-toggle`).click();
}

async function view(mode: 'preview' | 'diff') {
  await $(`[data-mode="${mode}"]`).click();
  await expect($(`[data-mode="${mode}"]`)).toHaveAttribute('aria-pressed', 'true');
}

/** Pastes text into the editor as one input, so list continuation and typing substitutions leave it as written. The
 * paste is the page's own event; the system clipboard is untouched. */
const paste = (text: string) => browser.execute(text => {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  document.querySelector('.md-mode .ProseMirror')!.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, text);

/** Inserts text at the end. */
async function typeAtEnd(text: string) {
  await md().click();
  await browser.keys(['Control', 'End']);
  await paste(text);
}

/** Replaces the whole file text. */
async function replaceText(text: string) {
  await md().click();
  await browser.keys(['Control', 'a']);
  await paste(text);
}

async function saveAt(time: string) {
  await fixClock(`2026-10-01T${time}:00`);
  await $('#save-file').click();
  await expect($('#save-state')).toHaveText('Saved');
}

type Clip = { x: number; y: number; width: number; height: number };

/** Captures the window (or a region of it, measured once the view has settled) and writes it as WebP, cropped and
 * encoded by the page so no extra tool is needed. */
async function shot(name: string, t: Theme, size: Size, region?: () => Promise<Clip>) {
  await browser.execute(async () => {
    // Passing messages ("Saved to guide.md.") are not part of the view being shown.
    document.querySelector('#notice')?.replaceChildren();
    const status = document.querySelector('#file-status');
    if (status) status.textContent = '';
    (document.activeElement as HTMLElement | null)?.blur();
    await document.fonts.ready;
    await new Promise(resolve => setTimeout(resolve, 200));
  });
  await browser.action('pointer').move({ x: sizes[size].width - 2, y: sizes[size].height / 2, origin: 'viewport' })
    .perform();
  const clip = await region?.();
  const png = await browser.takeScreenshot();
  const webp = await browser.execute(async (data, clip) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + data;
    await image.decode();
    const scale = devicePixelRatio, area = clip ?? { x: 0, y: 0, width: innerWidth, height: innerHeight };
    const canvas = Object.assign(document.createElement('canvas'),
      { width: Math.round(area.width * scale), height: Math.round(area.height * scale) });
    canvas.getContext('2d')!.drawImage(image, -Math.round(area.x * scale), -Math.round(area.y * scale));
    return canvas.toDataURL('image/webp', 0.92).split(',')[1];
  }, png, clip ?? null);
  mkdirSync('website/landing', { recursive: true });
  writeFileSync(`website/landing/${name}-${t}-${size}.webp`, Buffer.from(webp, 'base64'));
  (dimensions[name] ??= {})[size] =
    [Math.round(clip?.width ?? sizes[size].width), Math.round(clip?.height ?? sizes[size].height)];
}

const box = (selector: string) => browser.execute(selector => {
  const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
  return { x, y, width, height };
}, selector);

/** CSS-pixel sizes per shot and screen size, so the landing reserves each image's space before it loads. The desktop
 * app's shots, captured by hand, keep their entries. */
const dimensions: Record<string, Partial<Record<Size, [number, number]>>> = {};

describe('landing shots', () => {
  before(async () => {
    expect(await browser.execute(() => [devicePixelRatio, navigator.language])).toEqual([2, 'en-GB']);
  });

  after(() => {
    const all: Record<string, unknown> = { ...existing, ...Object.fromEntries(Object.entries(dimensions)
      .map(([name, sizes]) => [name, { desktop: sizes.desktop, phone: sizes.phone }])) };
    writeFileSync('website/landing-shots.js', 'export default ' + JSON.stringify(Object.fromEntries(Object.keys(all)
      .sort().map(name => [name, all[name]])), null, 2) + ';\n');
  });

  for (const size of Object.keys(sizes) as Size[])
    for (const t of ['light', 'dark'] as const) {
      it(`write ${t} ${size}`, async () => {
        await openFromHome(await start(t, size), 'trip-notes.md');
        await panel('documents', false);
        await panel('repository', false);
        await shot('write-edit', t, size);
        await view('preview');
        await shot('write-preview', t, size, async () => {
          const tools = await box('.workspace-tools');
          return { x: 0, y: tools.y, width: sizes[size].width, height: sizes[size].height - tools.y };
        });
      });

      it(`files ${t} ${size}`, async () => {
        await openFromHome(await start(t, size), 'to-do.txt');
        for (const name of ['theme.css', 'stops.json', 'site.yaml']) await openFromPanel(name, size);
        await panel('repository', false);
        // On a phone the Open Files drawer would cover the file, so the file itself is shown.
        await panel('documents', size === 'desktop');
        await shot('files', t, size);
      });

      it(`folder ${t} ${size}`, async () => {
        await openFromHome(await start(t, size), 'README.md');
        await typeAtEnd('\nOpen guide.md first.');
        await openFromPanel('guide.md', size);
        await view('preview');
        await panel('documents', false);
        await panel('repository', true);
        await shot('folder', t, size);
      });

      it(`history ${t} ${size}`, async () => {
        const intro = '# Guide\n\nHow to use the project.\n\n## Getting started\n';
        const root = await start(t, size, { 'guide.md': intro });
        await fixClock('2026-10-01T09:12:00');
        await openFromHome(root, 'guide.md');
        await replaceText(intro + '\n1. Open the `field-notes` folder.\n');
        await saveAt('10:24');
        await replaceText(intro + '\n1. Open the `field-notes` folder.\n2. Pick a file from the tree.\n');
        await saveAt('11:02');
        await replaceText(sample['guide.md']);
        await panel('documents', false);
        await panel('repository', false);
        await view('diff');
        await shot('history-diff', t, size);
        await $('#version-history').click();
        await expect(dialog('Version history').$$('.version-row')).toBeElementsArrayOfSize(3);
        const times = await dialog('Version history').getText();
        for (const time of ['11:02', '10:24', '09:12']) expect(times).toContain(`Today, ${time}`);
        expect(times).not.toMatch(/\b[AP]M\b/i);
        await shot('history-versions', t, size, () => box('dialog[aria-label="Version history"]'));
      });
    }
});
