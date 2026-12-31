import { escapeHtml, sanitizeImageUrl, sanitizeLinkUrl } from './escape';
import { renderMathHtml } from './math';

export interface InlineMarkdownOptions {
  /** Optional resolver mapping a relative Vault image path to a displayable blob/data URL. */
  resolveImageSrc?: (rawSrc: string) => string | undefined;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

/**
 * Converts rich inline Markdown syntax into XSS-safe HTML:
 * inline code, inline math (`$...$`), images (`![alt|w](url)` & `![[img.png]]`),
 * wikilinks (`[[Note|Alias]]`), links, autolinks, footnotes (`[^1]`),
 * bold/italic/strikethrough/highlight/underline/sup/sub, `<kbd>`, and `#tags`.
 *
 * @param text - Single line or paragraph of raw Markdown text.
 * @param options - Optional image URL resolver for Vault-relative assets.
 * @returns Safe HTML string for `v-html` rendering.
 */
export function renderInlineMarkdownHtml(
  text: string,
  options?: InlineMarkdownOptions
): string {
  const tokens: string[] = [];
  const hold = (snippet: string): string => {
    const idx = tokens.length;
    tokens.push(snippet);
    return `\u0000TOK${idx}\u0000`;
  };

  let html = escapeHtml(text);

  // 1. Escaped Markdown punctuation (\* \_ \[ \] \~ \= \# \$ \`)
  html = html.replace(/\\([\\`*_{}[\]()#+\-.!~=$])/g, (_m, ch: string) => hold(ch));

  // 2. Inline code spans (protected first so inner syntax is untouched)
  html = html.replace(/`([^`]+)`/g, (_m, code: string) =>
    hold(
      `<code class="px-1.5 py-0.5 rounded text-[0.88em] font-mono bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">${code}</code>`
    )
  );

  // 3. Inline LaTeX math ($...$) — avoid currency like "$5 and $10" (no leading/trailing space)
  html = html.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_m, expr: string) =>
    hold(`<span class="vs-math-inline">${renderMathHtml(expr)}</span>`)
  );

  // 4. Safe <kbd>Key</kbd> tags (already escaped to &lt;kbd&gt;...&lt;/kbd&gt;)
  html = html.replace(
    /&lt;kbd&gt;([^&\n]{1,32})&lt;\/kbd&gt;/gi,
    (_m, label: string) =>
      hold(
        `<kbd class="px-1.5 py-0.5 rounded text-[0.8em] font-mono bg-[var(--vs-bg-surface)] border border-[var(--vs-border-strong)] shadow-xs text-[var(--vs-text-primary)]">${label}</kbd>`
      )
  );

  // 5. Obsidian Embedded Images ![[file.png]] or ![[file.png|320]]
  html = html.replace(/!\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget: string, rawWidth?: string) => {
    const target = rawTarget.trim();
    if (!IMAGE_EXT_RE.test(target)) {
      return hold(
        `<a href="#" data-vs-wikilink="${escapeHtml(target)}" class="vs-wikilink">${escapeHtml(rawWidth?.trim() || target)}</a>`
      );
    }
    const resolved = options?.resolveImageSrc?.(target) ?? sanitizeImageUrl(target);
    if (!resolved) return hold(`<span class="text-[var(--vs-text-muted)] text-[12px]">[${escapeHtml(target)}]</span>`);
    const widthNum = rawWidth && /^\d{2,4}$/.test(rawWidth.trim()) ? Number(rawWidth.trim()) : null;
    const style = widthNum ? ` style="max-width:${widthNum}px"` : '';
    return hold(
      `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(target)}" loading="lazy" class="my-2 max-w-full rounded-[var(--vs-radius-md)] border border-[var(--vs-border)]"${style} />`
    );
  });

  // 6. Standard Markdown Images ![alt](url) or Obsidian ![alt|320](url)
  html = html.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_m, rawAlt: string, rawUrl: string) => {
    const cleanUrl = rawUrl.trim().split(/\s+/)[0] || '';
    const resolved = options?.resolveImageSrc?.(cleanUrl) ?? sanitizeImageUrl(cleanUrl);
    if (!resolved) {
      return hold(`<span class="text-[var(--vs-text-muted)] text-[12px]">[${escapeHtml(rawAlt || cleanUrl)}]</span>`);
    }
    let alt = rawAlt;
    let widthNum: number | null = null;
    const pipeIdx = rawAlt.lastIndexOf('|');
    if (pipeIdx >= 0) {
      const maybeW = rawAlt.slice(pipeIdx + 1).trim();
      if (/^\d{2,4}$/.test(maybeW)) {
        widthNum = Number(maybeW);
        alt = rawAlt.slice(0, pipeIdx).trim();
      }
    }
    const style = widthNum ? ` style="max-width:${widthNum}px"` : '';
    return hold(
      `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(alt)}" loading="lazy" class="my-2 max-w-full rounded-[var(--vs-radius-md)] border border-[var(--vs-border)]"${style} />`
    );
  });

  // 7. Obsidian Wikilinks [[Target]] or [[Target|Alias]]
  html = html.replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_m, rawTarget: string, rawAlias?: string) => {
    const target = rawTarget.trim();
    const label = (rawAlias || target).trim();
    return hold(
      `<a href="#" data-vs-wikilink="${escapeHtml(target)}" class="vs-wikilink">${label}</a>`
    );
  });

  // 8. Footnote References [^1]
  html = html.replace(/\[\^([^\]]+)\]/g, (_m, id: string) =>
    hold(
      `<sup class="ml-0.5"><a href="#vs-fn-${escapeHtml(id)}" data-vs-footnote="${escapeHtml(id)}" class="text-[var(--vs-accent)] hover:underline font-mono text-[0.78em]">[${escapeHtml(id)}]</a></sup>`
    )
  );

  // 9. Standard Markdown Links [label](url)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const safeHref = sanitizeLinkUrl(url);
    return hold(
      `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${label}</a>`
    );
  });

  // 10. Angle-bracket autolinks <https://...>
  html = html.replace(/&lt;(https?:\/\/[^&\s]+)&gt;/gi, (_m, url: string) => {
    const safeHref = sanitizeLinkUrl(url);
    return hold(
      `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${escapeHtml(safeHref)}</a>`
    );
  });

  // 11. Bare HTTP(S) autolinks
  html = html.replace(/(^|[\s(])(https?:\/\/[^\s<)"']+)/gi, (_m, prefix: string, url: string) => {
    const trimmed = url.replace(/[.,;:!?]+$/, '');
    const trailing = url.slice(trimmed.length);
    const safeHref = sanitizeLinkUrl(trimmed);
    return `${prefix}${hold(
      `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${escapeHtml(safeHref)}</a>`
    )}${trailing}`;
  });

  // 12. Emphasis & Formatting
  html = html.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(/___([^_]+)___/g, '<strong><em>$1</em></strong>');
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  html = html.replace(/(^|[\s(])_([^_\s][^_]*?)_(?=$|[\s.,;:!?)])/g, '$1<em>$2</em>');
  html = html.replace(/~~([^~]+)~~/g, '<del class="opacity-70">$1</del>');
  html = html.replace(/==([^=]+)==/g, '<mark class="vs-md-highlight">$1</mark>');
  html = html.replace(/\+\+([^+]+)\+\+/g, '<u class="underline-offset-2">$1</u>');
  html = html.replace(/\^([^^\s]+)\^/g, '<sup>$1</sup>');
  html = html.replace(/~([^~\s]+)~/g, '<sub>$1</sub>');

  // 13. Obsidian inline #tags (must follow start-of-line or whitespace, starts with a letter)
  html = html.replace(
    /(^|\s)(#[\p{L}][\p{L}\p{N}_/-]*)/gu,
    (_m, prefix: string, tag: string) =>
      `${prefix}<span class="vs-md-tag">${tag}</span>`
  );

  // 14. Restore all protected tokens
  html = html.replace(/\u0000TOK(\d+)\u0000/g, (_m, idx: string) => tokens[Number(idx)] ?? '');

  return html;
}
