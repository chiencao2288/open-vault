import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMarkdownBlocks } from './blocks';
import { toggleMarkdownCheckbox } from './checkbox';
import { sanitizeImageUrl, sanitizeLinkUrl } from './escape';
import { highlightCodeHtml } from './highlight';
import { renderInlineMarkdownHtml } from './inline';
import { renderMathHtml } from './math';
import { extractMarkdownOutline, stripHeadingMarkdown } from './outline';
import { computeTextStats } from './stats';
import { sanitizeSvgForPreview } from '../../image/svgSanitizer';

test('extractMarkdownOutline tracks fence lengths, ignores nested fences & YAML frontmatter, and strips heading markup', () => {
  const md = [
    '---',
    'title: Demo',
    '# frontmatter comment',
    '---',
    '# **Bold** `Title`',
    '````md',
    '```',
    '## Still Inside 4-Backtick Fence',
    '```',
    '````',
    '~~~txt',
    '### Inside Tilde Fence',
    '~~~',
    '## [[Target|Clean Alias]] Section',
    '### Sub',
  ].join('\n');

  const outline = extractMarkdownOutline(md);
  assert.equal(outline.length, 3);
  assert.deepEqual(outline[0], { level: 1, text: 'Bold Title', line: 5 });
  assert.deepEqual(outline[1], { level: 2, text: 'Clean Alias Section', line: 14 });
  assert.deepEqual(outline[2], { level: 3, text: 'Sub', line: 15 });
  assert.equal(stripHeadingMarkdown('[Docs](https://example.com) `v1`'), 'Docs v1');
});

test('renderInlineMarkdownHtml avoids double-escaping URLs and math quotes', () => {
  const linkHtml = renderInlineMarkdownHtml('[Query](https://example.com/?a=1&b=2)');
  assert.equal(linkHtml.includes('?a=1&amp;b=2'), true);
  assert.equal(linkHtml.includes('&amp;amp;'), false);

  const mathHtml = renderInlineMarkdownHtml("Derivative: $f'(x) = 2x$");
  assert.equal(mathHtml.includes('&#39;'), false);
  assert.equal(mathHtml.includes("f'(x)"), true);
});

test('renderInlineMarkdownHtml never leaks \\0TOK0\\0 placeholders on escaped code or code-in-link', () => {
  const codeWithBackslash = renderInlineMarkdownHtml('Run `a\\.b` now');
  assert.equal(codeWithBackslash.includes('\u0000TOK'), false);
  assert.equal(codeWithBackslash.includes('TOK0'), false);
  assert.equal(codeWithBackslash.includes('a\\.b'), true);

  const codeInLink = renderInlineMarkdownHtml('[`code`](https://example.com)');
  assert.equal(codeInLink.includes('\u0000TOK'), false);
  assert.equal(codeInLink.includes('TOK0'), false);
  assert.equal(codeInLink.includes('<code'), true);
  assert.equal(codeInLink.includes('href="https://example.com"'), true);
});

test('renderInlineMarkdownHtml avoids C++ and G++ underline collision while supporting ++underline++', () => {
  const cpp = renderInlineMarkdownHtml('Compare C++ and G++ compilers');
  assert.equal(cpp.includes('<u '), false);
  assert.equal(cpp.includes('C++ and G++'), true);

  const underlined = renderInlineMarkdownHtml('This is ++underlined++ text.');
  assert.equal(underlined.includes('<u class="underline-offset-2">underlined</u>'), true);
});

test('renderInlineMarkdownHtml supports relative links, XSS blocking, wikilinks, tags, images, math, sup/sub, kbd, footnotes', () => {
  const html = renderInlineMarkdownHtml(
    '<script>x</script> [bad](javascript:alert(1)) [Local](./notes/guide.md) **bold** ==mark== ^2^ ~i~ <kbd>Ctrl</kbd> [[My Note|Alias]] #project/md ![pic|240](https://example.com/a.png) $E=mc^2$ [^1]'
  );
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('javascript:'), false);
  assert.equal(html.includes('data-vs-rel-link="./notes/guide.md"'), true);
  assert.equal(html.includes('<strong>bold</strong>'), true);
  assert.equal(html.includes('<mark class="vs-md-highlight">mark</mark>'), true);
  assert.equal(html.includes('<sup>2</sup>'), true);
  assert.equal(html.includes('<sub>i</sub>'), true);
  assert.equal(html.includes('<kbd '), true);
  assert.equal(html.includes('data-vs-wikilink="My Note"'), true);
  assert.equal(html.includes('>Alias</a>'), true);
  assert.equal(html.includes('class="vs-md-tag">#project/md</span>'), true);
  assert.equal(html.includes('max-width:240px'), true);
  assert.equal(html.includes('vs-math-inline'), true);
  assert.equal(html.includes('data-vs-footnote="1"'), true);
});

test('parseMarkdownBlocks parses frontmatter, tables, callouts, math, nested task-lists, deflists, footnotes', () => {
  const md = [
    '---',
    'title: Notebook',
    'tags: [vault, markdown]',
    '---',
    '',
    '# H1',
    '',
    '| Name | Score |',
    '| :--- | ---: |',
    '| Alice | 95 |',
    '',
    '> [!TIP]- Pro Tip',
    '> Use wikilinks!',
    '',
    '$$',
    '\\frac{a}{b} = c',
    '$$',
    '',
    '- [x] Done',
    '  - [ ] Nested Todo',
    '',
    'Term',
    ': Explanation here',
    '',
    '[^1]: Footnote body',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].kind, 'frontmatter');
  assert.equal(blocks[0].properties?.length, 2);
  assert.equal(blocks[1].kind, 'heading');
  assert.equal(blocks[2].kind, 'table');
  assert.deepEqual(blocks[2].alignments, ['left', 'right']);
  assert.equal(blocks[2].rows?.length, 1);
  assert.equal(blocks[3].kind, 'callout');
  assert.equal(blocks[3].calloutType, 'tip');
  assert.equal(blocks[3].collapsible, true);
  assert.equal(blocks[3].defaultOpen, false);
  assert.equal(blocks[4].kind, 'math');
  assert.equal(blocks[5].kind, 'task-list');
  assert.equal(blocks[5].items?.[1].indent, 1);
  assert.equal(blocks[6].kind, 'deflist');
  assert.equal(blocks[7].kind, 'footnotes');
  assert.equal(blocks[7].footnotes?.[0].id, '1');
});

test('highlightCodeHtml highlights keywords and escapes HTML safely', () => {
  const out = highlightCodeHtml('const x = "<img onerror=1>"; // note', 'ts');
  assert.equal(out.includes('<img'), false);
  assert.equal(out.includes('vs-tok-kw'), true);
  assert.equal(out.includes('vs-tok-str'), true);
  assert.equal(out.includes('vs-tok-comment'), true);
});

test('renderMathHtml converts fractions, symbols, and exponents safely', () => {
  const out = renderMathHtml('\\frac{1}{2} + \\alpha^2');
  assert.equal(out.includes('vs-math-frac'), true);
  assert.equal(out.includes('α<sup>2</sup>'), true);
});

test('toggleMarkdownCheckbox flips checkbox state at target line', () => {
  const md = '- [ ] First\n- [x] Second';
  assert.equal(toggleMarkdownCheckbox(md, 0), '- [x] First\n- [x] Second');
  assert.equal(toggleMarkdownCheckbox(md, 1), '- [ ] First\n- [ ] Second');
});

test('computeTextStats counts words, chars, and lines accurately', () => {
  assert.deepEqual(computeTextStats('Hello world\nSecond line'), {
    words: 4,
    chars: 23,
    lines: 2,
  });
  assert.deepEqual(computeTextStats(''), { words: 0, chars: 0, lines: 0 });
  assert.deepEqual(computeTextStats('   \n  '), { words: 0, chars: 6, lines: 2 });
  assert.deepEqual(computeTextStats('Xin chào\r\nThế giới'), {
    words: 4,
    chars: 18,
    lines: 2,
  });
});

test('extractMarkdownOutline and parseMarkdownBlocks handle leading hr, C# headings, and inline triple-backtick lines', () => {
  const md = [
    '---',
    '# C# Guide ###',
    '```inline``` text on one line',
    '## After Inline Code',
    '---',
  ].join('\n');

  const outline = extractMarkdownOutline(md);
  assert.deepEqual(outline, [
    { level: 1, text: 'C# Guide', line: 2 },
    { level: 2, text: 'After Inline Code', line: 4 },
  ]);

  const blocks = parseMarkdownBlocks(md);
  assert.equal(blocks[0].kind, 'hr');
  assert.equal(blocks[1].kind, 'heading');
  assert.equal(blocks[1].text, 'C# Guide');
  assert.equal(blocks[1].line, 2);
  assert.equal(blocks[2].kind, 'paragraph');
  assert.equal(blocks[3].kind, 'heading');
  assert.equal(blocks[3].text, 'After Inline Code');
  assert.equal(blocks[4].kind, 'hr');
});

test('sanitizeLinkUrl and sanitizeImageUrl block control-char scheme obfuscation, protocol-relative URLs, and SVG data URIs', () => {
  assert.equal(sanitizeLinkUrl('java\tscript:alert(1)'), '#');
  assert.equal(sanitizeLinkUrl('java\nscript:alert(1)'), '#');
  assert.equal(sanitizeLinkUrl('\x01javascript:alert(1)'), '#');
  assert.equal(sanitizeLinkUrl('data:text/html,<script>alert(1)</script>'), '#');
  assert.equal(sanitizeLinkUrl('//evil.example/phish'), '#');
  assert.equal(sanitizeLinkUrl('https:no-slashes'), '#');
  assert.equal(sanitizeLinkUrl('https://example.com/ok'), 'https://example.com/ok');
  assert.equal(sanitizeLinkUrl('./notes/a.md'), './notes/a.md');

  assert.equal(sanitizeImageUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), '');
  assert.equal(sanitizeImageUrl('java\tscript:alert(1)'), '');
  assert.equal(sanitizeImageUrl('//evil.example/pixel.png'), '');
  assert.equal(sanitizeImageUrl('../secret.png'), '');
  assert.equal(
    sanitizeImageUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );

  // Even a buggy resolveImageSrc callback cannot inject javascript: URLs
  const html = renderInlineMarkdownHtml('![alt](pic.png)', {
    resolveImageSrc: () => 'javascript:alert(1)',
  });
  assert.equal(html.includes('javascript:'), false);
});

test('sanitizeSvgForPreview strips active scripts, event handlers, foreignObject, and javascript hrefs while keeping shapes', () => {
  const hostileSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)">',
    '  <script>alert(2)</script>',
    '  <foreignObject><body onload="alert(3)">x</body></foreignObject>',
    '  <a xlink:href="javascript:alert(4)"><rect width="10" height="10" onclick="alert(5)" /></a>',
    '  <set attributeName="href" to="javascript:alert(6)" />',
    '  <circle cx="5" cy="5" r="4" fill="#38bdf8" />',
    '</svg>',
  ].join('\n');

  const safe = sanitizeSvgForPreview(hostileSvg);
  assert.equal(/<script/i.test(safe), false);
  assert.equal(/<foreignObject/i.test(safe), false);
  assert.equal(/\bonload\s*=/i.test(safe), false);
  assert.equal(/\bonclick\s*=/i.test(safe), false);
  assert.equal(/javascript:/i.test(safe), false);
  assert.equal(/<set\b/i.test(safe), false);
  assert.equal(safe.includes('<circle cx="5" cy="5" r="4" fill="#38bdf8" />'), true);
});
