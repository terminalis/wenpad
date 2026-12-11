// @vitest-environment jsdom
import { sanitizeHTML } from '@/sanitizer/htmlSanitizer';

it.each([
  ['<a href="https://example.com" data-raw-html="script">safe text</a>', '<a href="https://example.com">safe text</a>'],

  ['<script>alert("test");</script>', ''],
  ['<embed type="image/jpg" src="">', ''],
  ['<object>child die</object>', 'child die'],
  ['<input type="image" />', ''],
  ['<base href=https://avocadot0ast.free.beeceptor.com>', ''],

  [`<TABLE BACKGROUND="javascript:alert('XSS')">`, '<table></table>'],
  [`<TABLE><TD BACKGROUND="javascript:alert('XSS')"></TD>`, '<table><tbody><tr><td></td></tr></tbody></table>'],

  ['<a href="javascript:alert();">xss</a>', '<a>xss</a>'],
  ['<a href="  JaVaScRiPt: alert();">xss</a>', '<a>xss</a>'],
  ['<a href="vbscript:alert();">xss</a>', '<a>xss</a>'],
  ['<a href="  VBscript: alert(); ">xss</a>', '<a>xss</a>'],
  ['<a href="livescript:alert();">xss</a>', '<a>xss</a>'],
  ['<a href="  LIVEScript: alert() ;">xss</a>', '<a>xss</a>'],
  [`123<a href=' javascript:alert();'>xss</a>`, '123<a>xss</a>'],
  [`<a href='javas cript:alert()'>xss</a>`, '<a>xss</a>'],

  ['<img src="javascript:alert();">', '<img>'],
  ['<img src="  JaVaScRiPt: alert();">', '<img>'],
  ['<img src="vbscript:alert();">', '<img>'],
  ['<img src="  VBscript: alert(); ">', '<img>'],
  ['<img src="  LIVEScript: alert() ;">', '<img>'],
  ['<img src="java script:alert();">', '<img>'],
  ['<img src = x onerror = "javascript: window.onerror = alert; throw XSS">', '<img src="x">'],
  ['"><img src="x:x" onerror="alert(XSS)">', '"&gt;<img>'],
  ['<img src=x:alert(alt) onerror=eval(src) alt=0>', '<img alt="0">'],

  ['<svg><svg onload=alert(111)> </svg></svg>', '<svg><svg> </svg></svg>'],
  ['<svg><svg onLOad=alert(111)> </svg></svg>', '<svg><svg> </svg></svg>'],
  ['<svg><svg onLOad="alert(111)"> </svg></svg>', '<svg><svg> </svg></svg>'],
  [`<svg><svg onLOad='alert(111)'> </svg></svg>`, '<svg><svg> </svg></svg>'],
  ['<svg><svg onload=alert(1) onload=alert(2)>', '<svg><svg></svg></svg>'],
  ['<svg><svg x=">" onload=alert(1)>', '<svg><svg x="&gt;"></svg></svg>'],
  ['<p><svg><svg onload=onload=alert(1)></svg></svg></p>', '<p><svg><svg></svg></svg></p>'],
  ['<svg><use href="data:image/svg+xml;base64,PHN2ZyBpZD0neCcgeG1sbnM9J2h0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnJyAKICAgIHhtbG5zOnhsaW5rPSdodHRwOi8vd3d3LnczLm9yZy8xOTk5L3hsaW5rJyB3aWR0aD0nMTAwJyBoZWlnaHQ9JzEwMCc+PGEgeGxpbms6aHJlZj0namF2YXNjcmlwdDphbGVydCgxKSc+PHJlY3QgeD0nMCcgeT0nMCcgd2lkdGg9JzEwMCcgaGVpZ2h0PScxMDAnIC8+PC9hPjwvc3ZnPg#x"></use></svg>', '<svg></svg>'],
  [`<svg><use href="data:image/svg+xml;charset=ISO-2022-JP,<svg id='x' xmlns='http://www.w3.org/2000/svg' xmlns:xlink='http://www.w3.org/1999/xlink' width='100' height='100'><a xlink:href='javas%1B%28Bcript:alert(1)'><rect x='0' y='0' width='100' height='100' /></a></svg>#x"></use></svg>`, '<svg></svg>'],

  ['<details open ontoggle=alert(1)>', '<details open=""></details>'],
])('sanitizes %s', (html, expected) => {
  expect(sanitizeHTML(html)).toBe(expected);
});
