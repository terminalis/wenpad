import { basename, join } from 'node:path';
import { $, $$, browser, expect } from '@wdio/globals';
import { folder, home, offer, openFile, openFolder, pageErrors, reset } from './kit';

const dot = [...Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')];
const showPreview = () => $('[aria-label="Document view"] [data-mode="preview"]').click();
const within = { timeout: 10000 };

describe('preview', () => {
  beforeEach(reset);
  afterEach(async () => expect(await pageErrors()).toEqual([]));

  it('folder images show in Preview', async () => {
    const root = await folder({ 'a.md': '![Dot](images/dot.png)\n', 'images/dot.png': dot });
    await openFolder(root);
    await $(`dialog[aria-label="Open a file in ${basename(root)}"] button[title="a.md"]`).click();
    await expect($('#document-title')).toHaveText('a.md');
    await showPreview();
    await browser.waitUntil(() => browser.execute(() => {
      const image = document.querySelector<HTMLImageElement>('#editor [data-readable] img[alt="Dot"]');
      return !!image?.complete && image.naturalWidth === 1;
    }), { timeoutMsg: 'the image never showed' });
  });

  it('a Mermaid diagram draws, and an invalid one stays as source', async () => {
    await openFile('d.md', '```mermaid\nnot a diagram\n```\n\n```mermaid\ngraph TD\n  A --> B\n```\n');
    await showPreview();
    const [invalid, valid] = await $$('#editor [data-readable] .preview-diagram');
    // Diagrams draw in order, so the invalid one has had its turn once the valid one is drawn.
    await expect(valid.$('svg')).toBeExisting();
    await expect(invalid.$('svg')).not.toBeExisting();
    await expect(invalid.$('pre')).toHaveText('not a diagram');
  });

  it('a 1 MiB file opens within 30 s, and edits and previews within 10 s each', async () => {
    const paragraphs: string[] = [];
    for (let size = 0, i = 0; size < 1 << 20; i++) {
      const paragraph = `Paragraph ${i} of a long file, with **bold** words and a [link](https://example.com/${i}).`;
      paragraphs.push(paragraph);
      size += paragraph.length + 2;
    }
    const last = () =>
      browser.execute(() => document.querySelector('#editor .ProseMirror')?.lastElementChild?.textContent);
    // The file has no Q, so a Q shows the edit.
    const edited = (selector: string) =>
      browser.execute((selector: string) => !!document.querySelector(selector)?.textContent?.includes('Q'), selector);
    const name = 'big.md', path = join(await folder({ [name]: paragraphs.join('\n\n') }), name);

    offer(path);
    await home();
    await $('button=Open file').click();
    await browser.waitUntil(async () => (await last())?.startsWith(`Paragraph ${paragraphs.length - 1} `),
      { timeout: 30000, timeoutMsg: 'the file never opened' });

    await $('#editor .ProseMirror').click();
    await browser.keys('Q');
    await browser.waitUntil(() => edited('#editor .ProseMirror'), { ...within, timeoutMsg: 'the edit never showed' });

    await showPreview();
    await browser.waitUntil(() => edited('#editor [data-readable]'),
      { ...within, timeoutMsg: 'Preview never showed the file' });
  });
});
