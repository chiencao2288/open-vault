export type CalloutType =
  | 'note'
  | 'info'
  | 'tip'
  | 'important'
  | 'warning'
  | 'caution'
  | 'danger'
  | 'success'
  | 'question'
  | 'todo'
  | 'bug'
  | 'example'
  | 'quote';

export type TableAlign = 'left' | 'center' | 'right';

export interface FrontmatterProp {
  key: string;
  value: string | string[];
}

export interface MarkdownListItem {
  text: string;
  checked?: boolean;
  lineIndex?: number;
  indent?: number;
}

export interface MarkdownDefItem {
  term: string;
  definitions: string[];
}

export interface MarkdownFootnoteItem {
  id: string;
  text: string;
}

/** Structured block-level AST node produced by {@link parseMarkdownBlocks}. */
export interface MarkdownBlock {
  kind:
    | 'frontmatter'
    | 'heading'
    | 'paragraph'
    | 'code'
    | 'blockquote'
    | 'callout'
    | 'table'
    | 'math'
    | 'ul'
    | 'ol'
    | 'task-list'
    | 'deflist'
    | 'footnotes'
    | 'hr';
  level?: number;
  lang?: string;
  text?: string;
  items?: MarkdownListItem[];
  // Frontmatter
  properties?: FrontmatterProp[];
  // Callout
  calloutType?: CalloutType;
  calloutTitle?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  // Table
  headers?: string[];
  alignments?: TableAlign[];
  rows?: string[][];
  // Definition list
  definitions?: MarkdownDefItem[];
  // Footnotes
  footnotes?: MarkdownFootnoteItem[];
}

const CALLOUT_ALIASES: Record<string, CalloutType> = {
  note: 'note',
  abstract: 'info',
  summary: 'info',
  tldr: 'info',
  info: 'info',
  tip: 'tip',
  hint: 'tip',
  important: 'important',
  warning: 'warning',
  attention: 'warning',
  caution: 'caution',
  danger: 'danger',
  error: 'danger',
  fail: 'danger',
  failure: 'danger',
  success: 'success',
  check: 'success',
  done: 'success',
  question: 'question',
  help: 'question',
  faq: 'question',
  todo: 'todo',
  bug: 'bug',
  example: 'example',
  quote: 'quote',
  cite: 'quote',
};

function computeIndentLevel(line: string): number {
  const match = /^([ \t]*)/.exec(line);
  if (!match) return 0;
  let spaces = 0;
  for (const ch of match[1]) {
    spaces += ch === '\t' ? 2 : 1;
  }
  return Math.min(5, Math.floor(spaces / 2));
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let cur = '';
  let escaped = false;
  for (const ch of trimmed) {
    if (escaped) {
      cur += ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    const clean = cell.trim();
    if (!/^:?-{3,}:?$/.test(clean)) return null;
    if (clean.startsWith(':') && clean.endsWith(':')) aligns.push('center');
    else if (clean.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function parseYamlFrontmatter(lines: string[], endIdx: number): FrontmatterProp[] {
  const props: FrontmatterProp[] = [];
  let i = 1;
  while (i < endIdx) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) {
      i++;
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(raw);
    if (!kv) {
      i++;
      continue;
    }
    const key = kv[1].trim();
    const rest = kv[2].trim();
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      const arr = inner
        ? inner
            .split(',')
            .map((s) => s.trim().replace(/^["']|["']$/g, ''))
            .filter(Boolean)
        : [];
      props.push({ key, value: arr });
      i++;
    } else if (!rest) {
      const arr: string[] = [];
      i++;
      while (i < endIdx && /^\s*-\s+/.test(lines[i])) {
        arr.push(lines[i].replace(/^\s*-\s+/, '').trim().replace(/^["']|["']$/g, ''));
        i++;
      }
      props.push({ key, value: arr.length > 0 ? arr : '' });
    } else {
      props.push({ key, value: rest.replace(/^["']|["']$/g, '') });
      i++;
    }
  }
  return props;
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line || !line.trim()) return true;
  if (/^\s*(```|~~~)/.test(line)) return true;
  if (/^\s*\$\$/.test(line)) return true;
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) return true;
  if (/^(#{1,6})\s+/.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (/^\s*[-*+]\s+/.test(line)) return true;
  if (/^\s*\d+\.\s+/.test(line)) return true;
  if (/^\[\^([^\]]+)\]:\s*/.test(line)) return true;
  if (
    line.includes('|') &&
    idx + 1 < lines.length &&
    parseTableSeparator(lines[idx + 1]) !== null
  ) {
    return true;
  }
  if (idx + 1 < lines.length && /^:\s+/.test(lines[idx + 1])) {
    return true;
  }
  return false;
}

/**
 * Parses a Markdown document into an ordered list of rich block-level AST nodes:
 * YAML frontmatter, headings, paragraphs, fenced code blocks, callouts, blockquotes,
 * GFM tables, display math, nested lists, task lists, definition lists, footnotes, and rules.
 *
 * @param markdown - Raw Markdown source text.
 * @returns Ordered array of parsed {@link MarkdownBlock} nodes.
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  const footnotes: MarkdownFootnoteItem[] = [];
  let i = 0;

  // 1. Optional YAML frontmatter at line 0
  if (lines[0]?.trim() === '---') {
    let closeIdx = -1;
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t === '---' || t === '...') {
        closeIdx = j;
        break;
      }
    }
    if (closeIdx > 1) {
      const properties = parseYamlFrontmatter(lines, closeIdx);
      if (properties.length > 0) {
        blocks.push({ kind: 'frontmatter', properties });
        i = closeIdx + 1;
      }
    }
  }

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    // 2. Fenced code block (``` or ~~~)
    const fence = /^(\s*)(`{3,}|~{3,})([\w#+-]*)/.exec(line);
    if (fence) {
      const fenceChar = fence[2][0];
      const fenceLen = fence[2].length;
      const lang = fence[3] || '';
      const codeLines: string[] = [];
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: 'code', lang, text: codeLines.join('\n') });
      continue;
    }

    // 3. Display Math block ($$ ... $$)
    if (line.trim().startsWith('$$')) {
      const trimmed = line.trim();
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        blocks.push({ kind: 'math', text: trimmed.slice(2, -2).trim() });
        i++;
        continue;
      }
      const mathLines: string[] = [];
      const afterOpen = trimmed.slice(2).trim();
      if (afterOpen) mathLines.push(afterOpen);
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const beforeClose = lines[i].trim().slice(0, -2).trim();
        if (beforeClose) mathLines.push(beforeClose);
        i++;
      }
      blocks.push({ kind: 'math', text: mathLines.join('\n') });
      continue;
    }

    // 4. Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push({ kind: 'hr' });
      i++;
      continue;
    }

    // 5. ATX Heading
    const heading = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      blocks.push({
        kind: 'heading',
        level: heading[1].length,
        text: heading[2].trim(),
      });
      i++;
      continue;
    }

    // 6. Footnote definition ([^id]: text)
    const fnDef = /^\[\^([^\]]+)\]:\s*(.*)$/.exec(line);
    if (fnDef) {
      const id = fnDef[1].trim();
      const parts = [fnDef[2].trim()];
      i++;
      while (i < lines.length && /^\s{2,}\S/.test(lines[i])) {
        parts.push(lines[i].trim());
        i++;
      }
      footnotes.push({ id, text: parts.filter(Boolean).join(' ') });
      continue;
    }

    // 7. GFM Table
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitTableRow(line);
        const colCount = Math.max(headers.length, alignments.length);
        while (headers.length < colCount) headers.push('');
        while (alignments.length < colCount) alignments.push('left');

        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
          const row = splitTableRow(lines[i]);
          while (row.length < colCount) row.push('');
          rows.push(row.slice(0, colCount));
          i++;
        }
        blocks.push({ kind: 'table', headers: headers.slice(0, colCount), alignments, rows });
        continue;
      }
    }

    // 8. Callout or Blockquote (> [!TYPE] ... or > ...)
    if (line.trimStart().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const firstLine = quoteLines[0] ?? '';
      const calloutMatch = /^\[!([A-Za-z0-9_-]+)\]([+-])?(?:\s+(.*))?$/.exec(firstLine.trim());
      if (calloutMatch) {
        const rawType = calloutMatch[1].toLowerCase();
        const calloutType: CalloutType = CALLOUT_ALIASES[rawType] ?? 'note';
        const fold = calloutMatch[2];
        const title =
          (calloutMatch[3] || '').trim() ||
          rawType.charAt(0).toUpperCase() + rawType.slice(1);
        blocks.push({
          kind: 'callout',
          calloutType,
          calloutTitle: title,
          collapsible: fold === '+' || fold === '-',
          defaultOpen: fold !== '-',
          text: quoteLines.slice(1).join('\n').trim(),
        });
      } else {
        blocks.push({ kind: 'blockquote', text: quoteLines.join('\n') });
      }
      continue;
    }

    // 9. Task List (supports nested indentation)
    if (/^\s*[-*+]\s+\[( |x|X)\]\s+/.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length && /^\s*[-*+]\s+\[( |x|X)\]\s+/.test(lines[i])) {
        const m = /^(\s*)[-*+]\s+\[( |x|X)\]\s+(.*)$/.exec(lines[i]);
        if (m) {
          items.push({
            checked: m[2].toLowerCase() === 'x',
            text: m[3],
            lineIndex: i,
            indent: computeIndentLevel(lines[i]),
          });
        }
        i++;
      }
      blocks.push({ kind: 'task-list', items });
      continue;
    }

    // 10. Unordered List (supports nested indentation)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: MarkdownListItem[] = [];
      while (
        i < lines.length &&
        /^\s*[-*+]\s+/.test(lines[i]) &&
        !/^\s*[-*+]\s+\[( |x|X)\]\s+/.test(lines[i])
      ) {
        items.push({
          text: lines[i].replace(/^\s*[-*+]\s+/, ''),
          indent: computeIndentLevel(lines[i]),
        });
        i++;
      }
      blocks.push({ kind: 'ul', items });
      continue;
    }

    // 11. Ordered List (supports nested indentation)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: MarkdownListItem[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push({
          text: lines[i].replace(/^\s*\d+\.\s+/, ''),
          indent: computeIndentLevel(lines[i]),
        });
        i++;
      }
      blocks.push({ kind: 'ol', items });
      continue;
    }

    // 12. Definition List (Term \n : Definition)
    if (i + 1 < lines.length && /^:\s+/.test(lines[i + 1])) {
      const definitions: MarkdownDefItem[] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        i + 1 < lines.length &&
        /^:\s+/.test(lines[i + 1])
      ) {
        const term = lines[i].trim();
        const defs: string[] = [];
        i++;
        while (i < lines.length && /^:\s+/.test(lines[i])) {
          defs.push(lines[i].replace(/^:\s+/, '').trim());
          i++;
        }
        definitions.push({ term, definitions: defs });
        while (i < lines.length && lines[i].trim() === '') {
          // Allow single blank line only if next is another definition term
          if (i + 2 < lines.length && /^:\s+/.test(lines[i + 2])) {
            i++;
          } else {
            break;
          }
        }
      }
      blocks.push({ kind: 'deflist', definitions });
      continue;
    }

    // 13. Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', text: paraLines.join('\n') });
    } else {
      i++;
    }
  }

  if (footnotes.length > 0) {
    blocks.push({ kind: 'footnotes', footnotes });
  }

  return blocks;
}
