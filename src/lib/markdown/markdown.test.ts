import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdownBlocks } from './blocks';
import { toggleMarkdownCheckbox } from './checkbox';
import { highlightCodeHtml } from './highlight';
import { renderInlineMarkdownHtml } from './inline';
import { renderMathHtml } from './math';
import { extractMarkdownOutline } from './outline';
import { computeTextStats } from './stats';

test('extractMarkdownOutline extracts headings and ignores code fences and YAML frontmatter', () => {
  const md = '---\ntitle: Demo\n# comment\n---\n# Title\n```md\n## Ignored\n```\n## Section\n### Sub';
  const outline = extractMarkdownOutline(md);
  assert.equal(outline.length, 3);
  assert.deepEqual(outline[0], { level: 1, text: 'Title', line: 5 });
  assert.deepEqual(outline[1], { level: 2, text: 'Section', line: 9 });
});

test('renderInlineMarkdownHtml escapes raw HTML and blocks javascript: URLs', () => {
  const html = renderInlineMarkdownHtml('<script>x</script> [bad](javascript:alert(1)) **bold**');
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('javascript:'), false);
  assert.equal(html.includes('<strong>bold</strong>'), true);
});

test('renderInlineMarkdownHtml supports highlight, wikilinks, tags, images, math, sup/sub, kbd, footnotes', () => {
  const html = renderInlineMarkdownHtml(
    '==mark== ++under++ ^2^ ~i~ <kbd>Ctrl</kbd> [[My Note|Alias]] #project/md ![pic|240](https://example.com/a.png) $E=mc^2$ [^1]'
  );
  assert.equal(html.includes('<mark class="vs-md-highlight">mark</mark>'), true);
  assert.equal(html.includes('<u class="underline-offset-2">under</u>'), true);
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

test('parseMarkdownBlocks parses frontmatter, tables, callouts, math, nested lists, deflists, footnotes', () => {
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
});
