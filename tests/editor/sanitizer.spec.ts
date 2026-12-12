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
