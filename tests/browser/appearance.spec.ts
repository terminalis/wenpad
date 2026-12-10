import { test, expect, type Locator } from '@playwright/test';
import {
  cancelNextSave,
  written,
  editor,
  expectDraftSaved,
  fileAction,
  home,
  menu,
  newFile,
  noSidewaysScroll,
  openMenu,
  openText,
  readable,
} from './kit';

const radius = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);

/** Red, green and blue from 0 to 255, then alpha, of a computed `rgb()`, `rgba()` or `color(srgb …)` colour. */
function channels(colour: string) {
  const [r, g, b, alpha = 1] = colour.match(/[\d.]+/g)!.map(Number);
  const scale = colour.startsWith('color(') ? 255 : 1;
  return [r * scale, g * scale, b * scale, alpha];
}

/** A computed colour as it shows over an opaque one. */
function over(colour: string, ground: string) {
  const [r, g, b, alpha] = channels(colour);
  const under = channels(ground);
  return `rgb(${[r, g, b].map((v, i) => v * alpha + under[i] * (1 - alpha)).join(', ')})`;
}

/** WCAG contrast ratio of two opaque computed colours. */
function contrast(a: string, b: string) {
  const lum = (c: string) => {
    const [r, g, bl] = channels(c)
      .slice(0, 3)
      .map((v) => v / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

test('the file status stays in view anywhere in a long document', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openText(
    page,
    Array.from({ length: 150 }, (_, i) => `Line ${i + 1}`).join('\n\n'),
    'long.md',
  );
  const column = page.locator('.writing-column');
  const status = page.locator('#save-state');
  await expect(status).not.toBeEmpty();
  for (const top of [0, 1500]) {
    await column.evaluate((el, top) => {
      el.scrollTop = top;
    }, top);
    const box = (await status.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
});

for (const width of [1280, 390])
  test(`a save report shares the status footer instead of adding a line below it (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await newFile(page);
    const footer = page.locator('.editor-footer');
    const before = (await footer.boundingBox())!;
    await cancelNextSave(page);
    await page.locator('#save-file').click();
    const report = page.locator('#file-status');
    await expect(report).toContainText('Save canceled. Your changes are still kept in this app.');
    const box = (await report.boundingBox())!;
    const after = (await footer.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(after.y);
    expect(box.y + box.height).toBeLessThanOrEqual(after.y + after.height);
    expect(after.y + after.height).toBeCloseTo(before.y + before.height, 0);
  });

test('Save stays filled for a file that is only in this app', async ({ page }) => {
  await newFile(page);
  await expect(page.locator('#save-state')).toHaveText('Not saved yet');
  await expect(page.locator('.save-split')).not.toHaveClass(/saved/);
});

test('Preview draws task items as read-only checkboxes without bullets', async ({ page }) => {
  await openText(page, '- [x] Done\n- [ ] Open\n', 'tasks.md');
  await page.locator('[data-mode="preview"]').click();
  const done = readable(page).locator('[role="checkbox"][aria-checked="true"]');
  await expect(done).toBeVisible();
  const look = await done.evaluate((el) => {
    const box = getComputedStyle(el);
    const item = getComputedStyle(el.closest('li')!);
    return {
      text: box.color,
      width: el.getBoundingClientRect().width,
      fill: box.backgroundColor,
      bullet: item.listStyleType,
    };
  });
  expect(look.bullet).toBe('none');
  expect(look.text).toBe('rgba(0, 0, 0, 0)');
  expect(look.width).toBeLessThan(20);
  expect(look.fill).toBe('rgb(31, 42, 68)'); // --ink in light appearance
  await expect(readable(page).locator('li').first()).toContainText('[x] Done');
});

test('at phone width Save shares the title row and the menus sit behind one button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newFile(page);
  const title = (await page.locator('#document-title').boundingBox())!;
  const save = (await page.locator('#save-file').boundingBox())!;
  expect(Math.abs(save.y + save.height / 2 - (title.y + title.height / 2))).toBeLessThan(12);
  const toggle = page.getByRole('button', { name: 'Menus', exact: true });
  const menus = page.locator('.workspace-header .menus');
  expect((await toggle.boundingBox())!.x).toBeGreaterThan(save.x);
  await expect(page.locator('.toolbar-menu-toggle')).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(menus).toBeHidden();
  expect((await page.locator('.workspace-body').boundingBox())!.y).toBeLessThan(150);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(menus).toBeVisible();
  await toggle.click();
  await expect(menus).toBeHidden();
  await toggle.click();
  await editor(page).click();
  await expect(menus).toBeHidden();
  await toggle.click();
  await menu(page, 'File', 'Details');
  await expect(page.getByRole('dialog', { name: 'File details', exact: true })).toBeVisible();
  await expect(menus).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('a saved "hide the menus" choice never hides Save on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await newFile(page);
  await page.keyboard.press('Control+Shift+F');
  await expect(page.locator('#save-file')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#save-file')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Menus', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('#save-file')).toBeHidden();
});

test('between 600 and 760px the menus keep their own row and Save shares the title row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await newFile(page);
  await expect(page.getByRole('button', { name: 'Menus', exact: true })).toBeHidden();
  await expect(page.locator('.workspace-header .menus')).toBeVisible();
  const title = (await page.locator('#document-title').boundingBox())!;
  const save = (await page.locator('#save-file').boundingBox())!;
  expect(Math.abs(save.y + save.height / 2 - (title.y + title.height / 2))).toBeLessThan(12);
  expect((await page.locator('.workspace-header .menus').boundingBox())!.height).toBeLessThan(34);
});

test('phone drawers dim the document, close when it is tapped, and use distinct icons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await newFile(page);
  const files = page.locator('#documents-toggle');
  const body = page.locator('.workspace-body');
  await expect(files.locator('[data-icon="files"]')).toBeVisible();
  await expect(files.locator('[data-icon="layout-sidebar-left-collapse"]')).toBeHidden();
  await expect(page.locator('#repository-toggle [data-icon="folder"]')).toBeVisible();
  await files.click();
  await expect(files).toHaveAttribute('aria-expanded', 'true');
  expect(await body.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('""');
  const firstFile = page.locator('#open-documents button').first();
  expect((await firstFile.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // The pinned status footer sits under the overlay too, so tapping it closes the drawer.
  const footer = (await page.locator('.editor-footer').boundingBox())!;
  expect(
    await page.evaluate(([x, y]) => document.elementFromPoint(x, y)!.className, [
      360,
      footer.y + footer.height / 2,
    ]),
  ).toBe('workspace-body');
  await page.mouse.click(360, 600);
  await expect(files).toHaveAttribute('aria-expanded', 'false');
  expect(await body.evaluate((el) => getComputedStyle(el, '::after').content)).toBe('none');
});

test('desktop panel toggles size to their content', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await newFile(page);
  for (const id of ['#documents-toggle', '#repository-toggle'])
    expect((await page.locator(id).boundingBox())!.width).toBeLessThan(110);
});

test('the Find bar and Home notes use the interface face; Find controls share one height', async ({
  page,
}) => {
  await home(page);
  const face = (locator: Locator) => locator.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(await face(page.locator('#recent .empty'))).toContain('Source Sans 3');
  await newFile(page);
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  const bar = page.locator('.find-card');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Toggle Replace', exact: true }).click();
  for (const selector of ['input[type=search]', 'output', '[data-action="replace"]'])
    expect(await face(bar.locator(selector).first())).toContain('Source Sans 3');
  const controls = [
    'input[type=search]',
    '[data-action="chevron"]',
    '[data-action="previous"]',
    '[data-action="options"]',
    '[data-action="replace"]',
    '[data-action="close"]',
  ];
  const heights = await Promise.all(
    controls.map(async (selector) => {
      const box = (await bar.locator(selector).boundingBox())!;
      return Math.round(box.height);
    }),
  );
  expect(new Set(heights)).toEqual(new Set([32]));
});

test('File menu, View › Appearance and the Home menu theme switch have distinct icons', async ({
  page,
}) => {
  await newFile(page);
  await openMenu(page, 'File');
  const iconOf = (label: RegExp) =>
    page.locator('.menus .menu-items button').filter({ hasText: label }).locator('svg');
  await expect(iconOf(/^Make a copy$/)).toHaveAttribute('data-icon', 'copy');
  await expect(iconOf(/^Save as…$/)).toHaveAttribute('data-icon', 'file-export');
  await expect(iconOf(/^Export as PDF…$/)).toHaveAttribute('data-icon', 'file-type-pdf');
  await page.keyboard.press('Escape');
  await openMenu(page, 'View');
  await expect(
    page
      .locator('.submenu > summary')
      .filter({ hasText: /^Appearance$/ })
      .locator('svg')
      .first(),
  ).toHaveAttribute('data-icon', 'palette');
  await home(page);
  await page.getByRole('button', { name: 'Main menu' }).click();
  for (const [name, icon] of [
    ['Light', 'sun'],
    ['Dark', 'moon'],
    ['System', 'device-desktop'],
  ])
    await expect(page.getByRole('button', { name, exact: true }).locator('svg')).toHaveAttribute(
      'data-icon',
      icon,
    );
});

for (const scheme of ['light', 'dark'] as const)
  test(`text fields have a 3:1 edge and a close focus ring; the page stands out (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await newFile(page);
    await editor(page).click();
    await page.keyboard.press('ControlOrMeta+f');
    const field = page.locator('.find-bar input[type=search]');
    await expect(field).toBeFocused();
    const look = await field.evaluate((el) => ({
      edge: getComputedStyle(el).borderTopColor,
      ground: getComputedStyle(el.closest('.find-card')!).backgroundColor,
      offset: getComputedStyle(el).outlineOffset,
    }));
    expect(contrast(look.edge, look.ground)).toBeGreaterThanOrEqual(3.5);
    expect(look.offset).toBe('0px');
    const background = (selector: string) =>
      page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);
    const surface = await background('.writing-column');
    const surround = await background('.workspace-tools');
    if (scheme === 'dark') {
      expect(surface).toBe('rgb(31, 42, 68)');
      expect(surround).toBe('rgb(15, 20, 32)');
      expect(contrast(surface, surround)).toBeGreaterThanOrEqual(1.25);
    }
  });

for (const scheme of ['light', 'dark'] as const)
  test(`selection, the pressed view, Diff lines and code colours stand out (${scheme})`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openText(page, 'one\ntwo\n', 'lines.txt');
    await editor(page).fill('one\nthree');
    await page.getByRole('button', { name: 'Diff', exact: true }).click();
    const background = (selector: string, pseudo?: string) =>
      page
        .locator(selector)
        .first()
        .evaluate((el, pseudo) => getComputedStyle(el, pseudo).backgroundColor, pseudo);
    const surface = await background('.writing-column');
    const selected = over(await background('.diff-line code', '::selection'), surface);
    const added = over(await background('.diff-add'), surface);
    const removed = over(await background('.diff-remove'), surface);
    expect(contrast(selected, surface)).toBeGreaterThanOrEqual(1.6);
    expect(contrast(selected, added)).toBeGreaterThanOrEqual(1.25);
    expect(contrast(selected, removed)).toBeGreaterThanOrEqual(1.25);
    expect(contrast(removed, surface)).toBeGreaterThanOrEqual(1.25);
    const view = page.getByRole('group', { name: 'Document view', exact: true });
    await page.mouse.move(0, 0);
    const [pressed, group] = await view.evaluate((el) =>
      [el.querySelector('[aria-pressed="true"]')!, el].map(
        (part) => getComputedStyle(part).backgroundColor,
      ),
    );
    expect(contrast(pressed, group)).toBeGreaterThanOrEqual(1.6);
    const token = (name: string) =>
      page.evaluate((name) => {
        const probe = document.body.appendChild(document.createElement('i'));
        probe.style.color = `var(${name})`;
        const colour = getComputedStyle(probe).color;
        probe.remove();
        return colour;
      }, name);
    const code = await token('--code');
    for (const name of ['comment', 'string', 'url', 'keyword', 'number'])
      expect(contrast(await token(`--syntax-${name}`), code), name).toBeGreaterThanOrEqual(4.5);
  });

for (const scheme of ['light', 'dark'] as const)
  test(`selected text is painted in a colour that stands out (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await newFile(page);
    await editor(page).fill('a' + ' '.repeat(20) + 'b');
    await editor(page).press('ControlOrMeta+a');
    // The middle of the line is spaces, so only the selection's colour is painted there.
    const { x, y } = await editor(page).locator('> div').evaluate((line) => {
      const text = document.createRange();
      text.selectNodeContents(line);
      const box = text.getBoundingClientRect();
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    });
    const painted = async (x: number, y: number) => {
      const pixel = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const canvas = document.createElement('canvas').getContext('2d')!;
        canvas.drawImage(image, 0, 0);
        return `rgb(${[...canvas.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(', ')})`;
      }, pixel.toString('base64'));
    };
    expect(contrast(await painted(x, y), await painted(x, y + 100))).toBeGreaterThanOrEqual(1.6);
  });

for (const scheme of ['light', 'dark'] as const)
  test(`every row of an entity diagram is readable (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await openText(page, '```mermaid\nerDiagram\n  USER {\n    string name\n    string email\n  }\n```\n');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    const diagram = readable(page).locator('.preview-diagram svg');
    await expect(diagram).toBeVisible();
    const text = await diagram
      .getByText('email', { exact: true })
      .evaluate((el) => getComputedStyle(el).color);
    for (const row of ['odd', 'even']) {
      const fill = await diagram
        .locator(`.row-rect-${row} path`)
        .first()
        .evaluate((el) => getComputedStyle(el).fill);
      expect(contrast(text, fill), row).toBeGreaterThanOrEqual(4.5);
    }
  });

test('buttons and dialogs share the app shape; Close is never the filled action', async ({
  page,
}) => {
  await newFile(page);
  expect(await radius(page.locator('#save-file'))).toBe('5px');
  expect(await radius(page.locator('.formatting-row'))).toBe('8px');
  await editor(page).click();
  await page.keyboard.press('ControlOrMeta+k');
  const link = page.getByRole('dialog', { name: 'Insert link', exact: true });
  await expect(link).toBeVisible();
  expect(await radius(link)).toBe('8px');
  for (const name of ['Cancel', 'Insert'])
    expect(await radius(link.getByRole('button', { name, exact: true }))).toBe('5px');
  await page.keyboard.press('Escape');
  await menu(page, 'File', 'Details');
  const location = page.getByRole('dialog', { name: 'File details', exact: true });
  const close = location.getByRole('button', { name: 'Close', exact: true });
  await expect(close).not.toHaveClass(/primary/);
  expect(await radius(close)).toBe('5px');
  await page.keyboard.press('Escape');
  await menu(page, 'Tools', 'Preferences…');
  const preferences = page.getByRole('dialog', { name: 'Preferences' });
  await expect(preferences.getByRole('button', { name: 'Close', exact: true })).not.toHaveClass(
    /primary/,
  );
});

test('confirmation dialogs follow Windows: the confirming choice first and filled, a destructive one red, Cancel last', async ({
  page,
}) => {
  await newFile(page);
  await editor(page).fill('only here');
  await expectDraftSaved(page);
  await menu(page, 'File', 'Close file');
  const closing = page.getByRole('dialog', { name: 'Close Untitled file?', exact: true });
  const choice = (dialog: Locator, name: string) =>
    dialog.getByRole('button', { name, exact: true });
  const look = (button: Locator) =>
    button.evaluate((b) => {
      const style = getComputedStyle(b);
      return { text: style.color, edge: style.borderTopColor, fill: style.backgroundColor };
    });
  await expect(closing.locator('.dialog-actions > button')).toHaveText(['Save', 'Discard changes', 'Cancel']);
  await expect(choice(closing, 'Save')).toHaveClass(/primary/);
  await expect(choice(closing, 'Discard changes')).toHaveClass(/danger/);
  await page.mouse.move(0, 0);
  // Destructive choices are the danger red; every other choice is the app's plain outlined button.
  expect(await look(choice(closing, 'Discard changes'))).toMatchObject({
    text: 'rgb(179, 65, 47)',
    edge: 'rgb(179, 65, 47)',
  });
  expect(await look(choice(closing, 'Cancel'))).toEqual({
    text: 'rgb(31, 42, 68)',
    edge: 'rgb(217, 209, 195)',
    fill: 'rgb(251, 248, 242)',
  });
  await expect(page.locator('#app')).toHaveAttribute('inert', '');
  await choice(closing, 'Cancel').click();
  // Close file runs as a transition that ignores hash changes until it ends and un-inerts the app.
  await expect(page.locator('#app')).not.toHaveAttribute('inert', '');
  await home(page);
  await fileAction(page, 'Untitled file', 'Remove');
  const removing = page.getByRole('dialog', { name: 'Remove Untitled file?', exact: true });
  await expect(removing.locator('.dialog-actions > button')).toHaveText(['Remove', 'Cancel']);
  await expect(choice(removing, 'Remove')).toHaveClass(/primary/);
  await expect(choice(removing, 'Remove')).toHaveClass(/danger/);
});

test('on a phone the title row gives a long title room; favourite and details stay in the File menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openText(page, 'text', 'Quarterly planning notes for the design team.md');
  await expect(page.locator('#favourite')).toBeHidden();
  await expect(page.locator('#details')).toBeHidden();
  // About 81px (five characters) with the two icons; 145px without them.
  expect((await page.locator('#document-title').boundingBox())!.width).toBeGreaterThanOrEqual(120);
  await page.getByRole('button', { name: 'Menus', exact: true }).click();
  await openMenu(page, 'File');
  const fileItem = (label: RegExp) =>
    page.locator('.menus .menu-items button').filter({ hasText: label });
  await expect(fileItem(/^Details$/)).toBeVisible();
  await expect(fileItem(/^Add\/remove favourite$/)).toBeVisible();
});

test('the system appearance holds while the page is laid out for printing in the light scheme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await newFile(page);
  const theme = async () => page.evaluate(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return document.documentElement.dataset.theme;
  });
  expect(await theme()).toBe('dark');
  await page.emulateMedia({ media: 'print', colorScheme: 'light' });
  expect(await theme()).toBe('dark');
  await page.emulateMedia({ media: 'screen', colorScheme: 'dark' });
  expect(await theme()).toBe('dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(theme).toBe('light');
});

test('a notice sits on the theme peach with a red outline and rises in, again when another replaces it', async ({ page }) => {
  await home(page);
  await page.evaluate(() => {
    (window as any).entrances = 0;
    document.querySelector('#notice')!.addEventListener('animationstart', () => (window as any).entrances++);
  });
  const entrances = () => page.evaluate(() => (window as any).entrances);
  const show = () => page.evaluate(async path => (await import(path)).notice('Test notice.'), '/src/ui/dom.ts');
  const notice = page.locator('#notice');
  await show();
  await expect(notice).toContainText('Test notice.');
  await expect.poll(entrances).toBe(1);
  await show();
  await expect.poll(entrances).toBe(2);
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(colorScheme);
    const look = await notice.evaluate(element => {
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      const rgb = (colour: string) => {
        paint.fillStyle = colour;
        paint.fillRect(0, 0, 1, 1);
        const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
        return `rgb(${r}, ${g}, ${b})`;
      };
      const probe = document.body.appendChild(document.createElement('div'));
      probe.style.cssText = 'background: var(--warm); color: var(--accent)';
      const theme = getComputedStyle(probe), own = getComputedStyle(element);
      const colours = {
        background: rgb(own.backgroundColor), border: rgb(own.borderTopColor), text: rgb(own.color),
        dismiss: rgb(getComputedStyle(element.querySelector('button')!).color),
        warm: rgb(theme.backgroundColor), accent: rgb(theme.color),
      };
      probe.remove();
      return colours;
    });
    expect(look.background).toBe(look.warm);
    expect(look.border).toBe(look.accent);
    expect(contrast(look.text, look.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(look.dismiss, look.background)).toBeGreaterThanOrEqual(4.5);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(notice).toHaveCSS('animation-name', 'none');
});
