import { defineAsyncComponent } from 'vue';
import type { BuiltinPluginContext, BuiltinPluginDefinition } from '../../core';
import MarkdownModeSwitcher from './MarkdownModeSwitcher.vue';
import { parseMarkdownBlocks } from './parser/blocks';
import { escapeHtml } from './parser/escape';
import { highlightCodeHtml } from './parser/highlight';
import { renderInlineMarkdownHtml } from './parser/inline';
import { renderMathHtml } from './parser/math';
import { extractMarkdownOutline, stripHeadingMarkdown } from './parser/outline';
import { computeTextStats } from './parser/stats';

const MARKDOWN_EXTENSIONS = ['.md', '.markdown', '.mdx'];

const LazyMarkdownViewer = defineAsyncComponent(() => import('./MarkdownViewer.vue'));

/**
 * Renders a complete Markdown document into XSS-safe HTML using the Open Vault
 * block and inline Markdown parsers. Exposed via the shared `'markdown.parser'` Provider.
 *
 * @param  markdown
 *         Raw Markdown document source text.
 * @returns Sanitized HTML string representing the rendered document.
 */
export function renderMarkdownDocumentHtml(markdown: string): string {
  const blocks = parseMarkdownBlocks(markdown);
  const parts: string[] = [];

  for (const block of blocks) {
    switch (block.kind) {
      case 'heading': {
        const lvl = Math.min(6, Math.max(1, block.level || 1));
        const cleanLabel = escapeHtml(stripHeadingMarkdown(block.text || ''));
        const lineAttr = block.line ? ` data-vs-heading-line="${block.line}"` : '';
        parts.push(
          `<h${lvl} data-vs-heading="${cleanLabel}"${lineAttr}>${renderInlineMarkdownHtml(block.text || '')}</h${lvl}>`
        );
        break;
      }
      case 'paragraph':
        parts.push(`<p>${renderInlineMarkdownHtml(block.text || '')}</p>`);
        break;
      case 'code':
        parts.push(
          `<pre><code data-lang="${escapeHtml(block.lang || '')}">${highlightCodeHtml(block.text || '', block.lang || '')}</code></pre>`
        );
        break;
      case 'math':
        parts.push(`<div class="vs-math-display">${renderMathHtml(block.text || '')}</div>`);
        break;
      case 'blockquote':
        parts.push(`<blockquote>${renderInlineMarkdownHtml(block.text || '')}</blockquote>`);
        break;
      case 'callout':
        parts.push(
          `<div class="vs-callout" data-callout="${escapeHtml(block.calloutType || 'note')}"><strong>${renderInlineMarkdownHtml(block.calloutTitle || 'Note')}</strong>${block.text ? `<div>${renderInlineMarkdownHtml(block.text)}</div>` : ''}</div>`
        );
        break;
      case 'table': {
        const headCells = (block.headers || [])
          .map((h) => `<th>${renderInlineMarkdownHtml(h)}</th>`)
          .join('');
        const bodyRows = (block.rows || [])
          .map(
            (row) =>
              `<tr>${row.map((cell) => `<td>${renderInlineMarkdownHtml(cell)}</td>`).join('')}</tr>`
          )
          .join('');
        parts.push(`<table><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table>`);
        break;
      }
      case 'ul':
        parts.push(
          `<ul>${(block.items || []).map((i) => `<li>${renderInlineMarkdownHtml(i.text)}</li>`).join('')}</ul>`
        );
        break;
      case 'ol':
        parts.push(
          `<ol>${(block.items || []).map((i) => `<li>${renderInlineMarkdownHtml(i.text)}</li>`).join('')}</ol>`
        );
        break;
      case 'task-list':
        parts.push(
          `<ul>${(block.items || [])
            .map(
              (i) =>
                `<li><input type="checkbox" disabled ${i.checked ? 'checked' : ''} /> ${renderInlineMarkdownHtml(i.text)}</li>`
            )
            .join('')}</ul>`
        );
        break;
      case 'deflist':
        parts.push(
          `<dl>${(block.definitions || [])
            .map(
              (d) =>
                `<dt>${renderInlineMarkdownHtml(d.term)}</dt>${d.definitions.map((desc) => `<dd>${renderInlineMarkdownHtml(desc)}</dd>`).join('')}`
            )
            .join('')}</dl>`
        );
        break;
      case 'footnotes':
        parts.push(
          `<section class="vs-footnotes">${(block.footnotes || [])
            .map(
              (fn) =>
                `<div id="vs-fn-${escapeHtml(fn.id)}">[${escapeHtml(fn.id)}] ${renderInlineMarkdownHtml(fn.text)}</div>`
            )
            .join('')}</section>`
        );
        break;
      case 'hr':
        parts.push('<hr />');
        break;
      default:
        break;
    }
  }

  return parts.join('\n');
}

function extractStringInput(payload: unknown, keys: string[]): string {
  if (typeof payload === 'string') return payload;
  if (payload && typeof payload === 'object') {
    const rec = payload as Record<string, unknown>;
    for (const key of keys) {
      if (typeof rec[key] === 'string') return rec[key] as string;
    }
  }
  return '';
}

/**
 * Built-in Markdown Editor & Preview plugin (`builtin.markdown`).
 *
 * Registers:
 * - Lazy-loaded `MarkdownViewer` into Slot 1 (`extensions: ['.md', '.markdown', '.mdx']`, `priority: 20`)
 * - `MarkdownModeSwitcher` (`Write | Split | Read`) into Slot 5 Action Bar (`align: 'right'`, `priority: 100`)
 * - Shared Provider `'markdown.parser'` exposing `renderHtml`, `extractOutline`, and `computeStats`
 */
export const markdownBuiltinPlugin: BuiltinPluginDefinition = {
  id: 'builtin.markdown',
  nameKey: 'builtin.markdown.name',
  descKey: 'builtin.markdown.desc',
  version: '1.0.0',
  defaultEnabled: true,
  providers: {
    export: [
      {
        id: 'markdown.parser',
        label: 'Open Vault Markdown Parser',
        description:
          'Renders Markdown to XSS-safe HTML, extracts document heading outlines, and computes text statistics.',
        methods: ['renderHtml', 'extractOutline', 'computeStats'],
      },
    ],
  },
  activate(ctx: BuiltinPluginContext): void {
    ctx.registerFileViewer({
      id: 'viewer',
      label: ctx.t('builtin.markdown.name'),
      extensions: MARKDOWN_EXTENSIONS,
      priority: 20,
      component: LazyMarkdownViewer,
    });

    ctx.registerActionBarItem({
      id: 'mode-switcher',
      align: 'right',
      priority: 100,
      extensions: MARKDOWN_EXTENSIONS,
      component: MarkdownModeSwitcher,
    });

    ctx.registerProvider({
      id: 'markdown.parser',
      label: 'Open Vault Markdown Parser',
      description:
        'Renders Markdown to XSS-safe HTML, extracts document heading outlines, and computes text statistics.',
      methods: {
        renderHtml: (payload) =>
          renderMarkdownDocumentHtml(extractStringInput(payload, ['markdown', 'text', 'content'])),
        extractOutline: (payload) =>
          extractMarkdownOutline(extractStringInput(payload, ['markdown', 'text', 'content'])),
        computeStats: (payload) =>
          computeTextStats(extractStringInput(payload, ['text', 'markdown', 'content'])),
      },
    });
  },
};
