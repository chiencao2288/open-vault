/**
 * Heading descriptor extracted for the Right Dock Outline sidebar panel.
 */
export interface OutlineHeading {
  /** Heading depth (`1` through `6`). */
  level: number;
  /** Clean display label with raw inline Markdown syntax stripped. */
  text: string;
  /** One-based source line number of this heading in the Markdown document. */
  line: number;
}

/**
 * Strips raw inline Markdown formatting tokens (`**`, `*`, `__`, `_`, `` ` ``,
 * `~~`, `==`, `++`, wikilinks, and links) to produce a clean human-readable heading label.
 *
 * @param  raw
 *         Raw heading text extracted from an ATX heading line.
 * @returns Clean plain-text heading label.
 */
export function stripHeadingMarkdown(raw: string): string {
  let out = String(raw ?? '').trim();
  // Wikilinks [[Target|Alias]] or [[Target]]
  out = out.replace(/\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) =>
    (alias ?? target).trim()
  );
  // Markdown links [label](url)
  out = out.replace(/!?\[([^\]]*)\]\([^)]+\)/g, '$1');
  // Inline code spans (single or multi-backtick)
  out = out.replace(/(`+)([^`]+?)\1/g, '$2');
  // Bold / italic / strike / highlight / underline markers
  out = out.replace(/\*\*\*([^*]+?)\*\*\*/g, '$1');
  out = out.replace(/\*\*([^*]+?)\*\*/g, '$1');
  out = out.replace(/\*([^*\s][^*]*?)\*/g, '$1');
  out = out.replace(/(^|[^\p{L}\p{N}_])___([^_\s][^_]*?)___(?=$|[^\p{L}\p{N}_])/gu, '$1$2');
  out = out.replace(/(^|[^\p{L}\p{N}_])__([^_\s][^_]*?)__(?=$|[^\p{L}\p{N}_])/gu, '$1$2');
  out = out.replace(/(^|[^\p{L}\p{N}_])_([^_\s][^_]*?)_(?=$|[^\p{L}\p{N}_])/gu, '$1$2');
  out = out.replace(/~~([^~]+?)~~/g, '$1');
  out = out.replace(/==([^=]+?)==/g, '$1');
  out = out.replace(/(^|\s)\+\+(?!\s|\+)([^+]+?)(?<!\s|\+)\+\+(?=$|\s|[.,;:!?])/g, '$1$2');
  // Backslash escapes
  out = out.replace(/\\([\\`*_{}[\]()#+\-.!~=$])/g, '$1');
  return out.trim();
}

/**
 * Extracts ATX headings (`#` through `######`) from Markdown source while properly
 * tracking fenced code block characters and lengths (`` ``` `` / `~~~`) and skipping
 * optional YAML frontmatter.
 *
 * @param  markdown
 *         Raw Markdown source text.
 * @returns Ordered array of {@link OutlineHeading} entries with cleaned display labels.
 */
export function extractMarkdownOutline(markdown: string): OutlineHeading[] {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const headings: OutlineHeading[] = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let startIdx = 0;

  // Skip optional YAML frontmatter block at start of document ONLY if it contains
  // at least one YAML key-value entry (so a leading horizontal rule `---` followed by
  // headings and another `---` is never misclassified as frontmatter).
  if (lines[0]?.trim() === '---') {
    for (let j = 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t === '---' || t === '...') {
        let hasYamlKey = false;
        for (let k = 1; k < j; k++) {
          if (/^[A-Za-z0-9_-]+\s*:/.test(lines[k])) {
            hasYamlKey = true;
            break;
          }
        }
        if (hasYamlKey) {
          startIdx = j + 1;
        }
        break;
      }
    }
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];

    if (fenceChar) {
      const closeRe = new RegExp(`^\\s*${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openFence = /^\s*(`{3,}|~{3,})/.exec(line);
    if (openFence) {
      const marker = openFence[1];
      const ch = marker[0] as '`' | '~';
      // Info strings for backtick fences cannot contain backticks
      if (ch === '~' || !line.slice(openFence[0].length).includes('`')) {
        fenceChar = ch;
        fenceLen = marker.length;
        continue;
      }
    }

    const match = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        text: stripHeadingMarkdown(match[2]),
        line: i + 1,
      });
    }
  }

  return headings;
}
