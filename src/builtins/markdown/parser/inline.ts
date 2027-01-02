import { escapeHtml, isExternalHttpUrl, sanitizeImageUrl, sanitizeLinkUrl } from './escape';
import { renderMathHtml } from './math';

/**
 * Configuration options for {@link renderInlineMarkdownHtml}.
 */
export interface InlineMarkdownOptions {
  /** Optional resolver mapping a relative Vault image path to a displayable `blob:` or `data:` URL. */
  resolveImageSrc?: (rawSrc: string) => string | undefined;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const TOKEN_RE = /\u0000TOK(\d+)\u0000/g;

/**
 * Extracts the destination URL from a Markdown `(...)` target, stripping any optional
 * quoted title and unwrapping angle-bracketed destinations (`<./my file.png>`).
 */
function parseLinkDestination(rawDestination: string): string {
  let cleaned = rawDestination.trim();
  // Strip optional trailing "title" or 'title'
  cleaned = cleaned.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '').trim();
  if (cleaned.startsWith('<') && cleaned.endsWith('>')) {
    return cleaned.slice(1, -1).trim();
  }
  return cleaned;
}

/**
 * Scans inline code spans (supporting arbitrary multi-backtick delimiters such as
 * `` ``a ` b`` ``) BEFORE backslash escapes so code content is preserved verbatim
 * and HTML-escaped exactly once.
 */
function tokenizeInlineCode(src: string, hold: (snippet: string) => string): string {
  let out = '';
  let i = 0;
  const len = src.length;

  while (i < len) {
    if (src[i] !== '`') {
      out += src[i];
      i++;
      continue;
    }

    // Count opening backtick run length
    let openEnd = i;
    while (openEnd < len && src[openEnd] === '`') openEnd++;
    const tickCount = openEnd - i;

    // Find matching closing backtick run of exact length `tickCount`
    let search = openEnd;
    let matchStart = -1;
    while (search < len) {
      const nextTick = src.indexOf('`', search);
      if (nextTick === -1) break;
      let runEnd = nextTick;
      while (runEnd < len && src[runEnd] === '`') runEnd++;
      if (runEnd - nextTick === tickCount) {
        matchStart = nextTick;
        break;
      }
      search = runEnd;
    }

    if (matchStart === -1) {
      // Unclosed backticks are rendered literally
      out += src.slice(i, openEnd);
      i = openEnd;
      continue;
    }

    let code = src.slice(openEnd, matchStart);
    // CommonMark rule: strip one leading and trailing space when both exist and not all spaces
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim().length > 0) {
      code = code.slice(1, -1);
    }

    out += hold(
      `<code class="px-1.5 py-0.5 rounded text-[0.88em] font-mono bg-[var(--vs-bg-surface)] border border-[var(--vs-border)]">${escapeHtml(code)}</code>`
    );
    i = matchStart + tickCount;
  }

  return out;
}

/**
 * Formats inline emphasis markers on already-escaped text while respecting word boundaries
 * for underscores (`a__b` is not bolded) and double-plus (`C++ and G++` is not underlined).
 */
function applyEmphasisFormatting(escapedText: string): string {
  let html = escapedText;
  html = html.replace(/\*\*\*([^*]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  html = html.replace(
    /(^|[^\p{L}\p{N}_])___([^_\s](?:[^_]*?[^_\s])?)___(?=$|[^\p{L}\p{N}_])/gu,
    '$1<strong><em>$2</em></strong>'
  );
  html = html.replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(
    /(^|[^\p{L}\p{N}_])__([^_\s](?:[^_]*?[^_\s])?)__(?=$|[^\p{L}\p{N}_])/gu,
    '$1<strong>$2</strong>'
  );
  html = html.replace(/\*([^*\s](?:[^*]*?[^*\s])?)\*/g, '<em>$1</em>');
  html = html.replace(
    /(^|[^\p{L}\p{N}_])_([^_\s](?:[^_]*?[^_\s])?)_(?=$|[^\p{L}\p{N}_])/gu,
    '$1<em>$2</em>'
  );
  html = html.replace(/~~([^~]+?)~~/g, '<del class="opacity-70">$1</del>');
  html = html.replace(/==([^=]+?)==/g, '<mark class="vs-md-highlight">$1</mark>');
  html = html.replace(
    /(^|[\s([{"'])\+\+(?!\s|\+)([^+]+?)(?<!\s|\+)\+\+(?=$|[\s.,;:!?)\]}"'])/g,
    '$1<u class="underline-offset-2">$2</u>'
  );
  html = html.replace(/\^([^^\s]+)\^/g, '<sup>$1</sup>');
  html = html.replace(/(?<!~)~([^~\s]+)~(?!~)/g, '<sub>$1</sub>');
  return html;
}

/**
 * Converts rich inline Markdown syntax into XSS-safe HTML without double-escaping:
 * multi-backtick inline code, inline math (`$...$`), backslash escapes, `<kbd>`,
 * images (`![alt|w](url)` & `![[img.png]]`), wikilinks (`[[Note|Alias]]`),
 * footnotes (`[^1]`), relative & external links, autolinks, emphasis, and `#tags`.
 *
 * All placeholder tokens (`\0TOK{n}\0`) are iteratively expanded so nested constructs
 * (such as `` [`code`](url) ``) render cleanly and never leak placeholder strings.
 *
 * @param  text
 *         Single line or paragraph of raw Markdown text.
 * @param  options
 *         Optional image URL resolver for Vault-relative assets.
 * @returns XSS-safe HTML string ready for `v-html` rendering.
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

  // Strip NUL bytes up front so user text can never forge placeholder tokens
  let src = String(text ?? '').replace(/\0/g, '');

  // 1. Inline code spans FIRST (multi-backtick safe, before backslash escapes)
  src = tokenizeInlineCode(src, hold);

  // 2. Inline LaTeX math ($...$) BEFORE backslash escapes so \alpha, \frac, \{ remain intact
  src = src.replace(
    /(?<!\\)\$(?!\s|\$)((?:[^$\n\\]|\\.)+?)(?<!\s)\$(?!\d)/g,
    (_m, expr: string) => hold(`<span class="vs-math-inline">${renderMathHtml(expr)}</span>`)
  );

  // 3. Escaped Markdown punctuation (\* \_ \[ \] \~ \= \# \$ \` \\)
  src = src.replace(/\\([\\`*_{}[\]()#+\-.!~=$|])/g, (_m, ch: string) => hold(escapeHtml(ch)));

  // 4. Safe <kbd>Key</kbd> tags
  src = src.replace(/<kbd>([^<\n]{1,32})<\/kbd>/gi, (_m, label: string) =>
    hold(
      `<kbd class="px-1.5 py-0.5 rounded text-[0.8em] font-mono bg-[var(--vs-bg-surface)] border border-[var(--vs-border-strong)] shadow-xs text-[var(--vs-text-primary)]">${escapeHtml(label)}</kbd>`
    )
  );

  // 5. Obsidian Embedded Images ![[file.png]] or ![[file.png|320]]
  src = src.replace(
    /!\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g,
    (_m, rawTarget: string, rawWidth?: string) => {
      const target = rawTarget.trim();
      if (!IMAGE_EXT_RE.test(target)) {
        return hold(
          `<a href="#" data-vs-wikilink="${escapeHtml(target)}" class="vs-wikilink">${escapeHtml(rawWidth?.trim() || target)}</a>`
        );
      }
      const rawResolved = options?.resolveImageSrc?.(target);
      const resolved = sanitizeImageUrl(rawResolved ?? target);
      if (!resolved) {
        return hold(
          `<span class="text-[var(--vs-text-muted)] text-[12px]">[${escapeHtml(target)}]</span>`
        );
      }
      const widthNum =
        rawWidth && /^\d{2,4}$/.test(rawWidth.trim()) ? Number(rawWidth.trim()) : null;
      const style = widthNum ? ` style="max-width:${widthNum}px"` : '';
      return hold(
        `<img src="${escapeHtml(resolved)}" alt="${escapeHtml(target)}" loading="lazy" class="my-2 max-w-full rounded-[var(--vs-radius-md)] border border-[var(--vs-border)]"${style} />`
      );
    }
  );

  // 6. Standard Markdown Images ![alt](url) or Obsidian ![alt|320](url)
  src = src.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, rawAlt: string, rawDest: string) => {
    const cleanUrl = parseLinkDestination(rawDest);
    const rawResolved = options?.resolveImageSrc?.(cleanUrl);
    const resolved = sanitizeImageUrl(rawResolved ?? cleanUrl);
    if (!resolved) {
      return hold(
        `<span class="text-[var(--vs-text-muted)] text-[12px]">[${escapeHtml(rawAlt || cleanUrl)}]</span>`
      );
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
  src = src.replace(
    /\[\[([^\]|\n]+?)(?:\|([^\]\n]+))?\]\]/g,
    (_m, rawTarget: string, rawAlias?: string) => {
      const target = rawTarget.trim();
      const label = (rawAlias || target).trim();
      return hold(
        `<a href="#" data-vs-wikilink="${escapeHtml(target)}" class="vs-wikilink">${escapeHtml(label)}</a>`
      );
    }
  );

  // 8. Footnote References [^1]
  src = src.replace(/\[\^([^\]\n]+)\]/g, (_m, rawId: string) => {
    const id = escapeHtml(rawId.trim());
    return hold(
      `<sup class="ml-0.5"><a href="#vs-fn-${id}" data-vs-footnote="${id}" class="text-[var(--vs-accent)] hover:underline font-mono text-[0.78em]">[${id}]</a></sup>`
    );
  });

  // 9. Standard Markdown Links [label](url) (supports external & relative Vault links)
  src = src.replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, (_m, rawLabel: string, rawDest: string) => {
    const dest = parseLinkDestination(rawDest);
    const safeHref = sanitizeLinkUrl(dest);
    const formattedLabel = applyEmphasisFormatting(escapeHtml(rawLabel));

    if (isExternalHttpUrl(safeHref)) {
      const escHref = escapeHtml(safeHref);
      return hold(
        `<a href="${escHref}" data-vs-external-href="${escHref}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${formattedLabel}</a>`
      );
    }

    if (safeHref.startsWith('mailto:')) {
      const escHref = escapeHtml(safeHref);
      return hold(
        `<a href="${escHref}" class="underline text-[var(--vs-accent)] hover:opacity-85">${formattedLabel}</a>`
      );
    }

    if (safeHref === '#') {
      return hold(
        `<a href="#" class="underline text-[var(--vs-accent)] hover:opacity-85">${formattedLabel}</a>`
      );
    }

    const escHref = escapeHtml(safeHref);
    return hold(
      `<a href="${escHref}" data-vs-rel-link="${escHref}" class="underline text-[var(--vs-accent)] hover:opacity-85">${formattedLabel}</a>`
    );
  });

  // 10. Angle-bracket autolinks <https://...>
  src = src.replace(/<(https?:\/\/[^<>\s]+)>/gi, (_m, rawUrl: string) => {
    const safeHref = sanitizeLinkUrl(rawUrl);
    const escHref = escapeHtml(safeHref);
    return hold(
      `<a href="${escHref}" data-vs-external-href="${escHref}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${escHref}</a>`
    );
  });

  // 11. Bare HTTP(S) autolinks
  src = src.replace(/(^|[\s(])(https?:\/\/[^\s<)"']+)/gi, (_m, prefix: string, rawUrl: string) => {
    const trimmed = rawUrl.replace(/[.,;:!?]+$/, '');
    const trailing = rawUrl.slice(trimmed.length);
    const safeHref = sanitizeLinkUrl(trimmed);
    const escHref = escapeHtml(safeHref);
    return `${prefix}${hold(
      `<a href="${escHref}" data-vs-external-href="${escHref}" target="_blank" rel="noopener noreferrer" class="underline text-[var(--vs-accent)] hover:opacity-85">${escHref}</a>`
    )}${trailing}`;
  });

  // 12. Escape all remaining plain text ONCE (placeholder tokens contain no HTML specials)
  let html = escapeHtml(src);

  // 13. Emphasis & inline formatting
  html = applyEmphasisFormatting(html);

  // 14. Obsidian inline #tags (must follow start-of-line or whitespace, starts with a letter)
  html = html.replace(
    /(^|\s)(#[\p{L}][\p{L}\p{N}_/-]*)/gu,
    (_m, prefix: string, tag: string) => `${prefix}<span class="vs-md-tag">${tag}</span>`
  );

  // 15. Iteratively expand all protected tokens (including nested ones like [`code`](url))
  let passes = 0;
  while (html.includes('\u0000TOK') && passes < 12) {
    html = html.replace(TOKEN_RE, (_m, idx: string) => tokens[Number(idx)] ?? '');
    passes++;
  }

  return html;
}
