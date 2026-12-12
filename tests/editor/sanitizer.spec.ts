// @vitest-environment jsdom
import { sanitizeHTML } from '@/sanitizer/htmlSanitizer';

it.each([
  ['<a href="https://example.com" data-raw-html="script">safe text</a>', '<a href="https://example.com">safe text</a>'],

  ['<script>alert("test");</script>', ''],
  ['<embed type="image/jpg" src="">', ''],
  ['<object>child die</object>', 'child die'],
  ['<input type="image" />', ''],
  ['<base href=https://avocadot0ast.free.beeceptor.com>', ''],
])('sanitizes %s', (html, expected) => {
  expect(sanitizeHTML(html)).toBe(expected);
});

it('style attributes are stripped', () => {
  expect(sanitizeHTML('<span style="position:fixed;inset:0">unsafe CSS</span><p style="color:red">text</p>'))
    .toBe('<span>unsafe CSS</span><p>text</p>');
});
