/** Heading descriptor extracted for the Right Sidebar outline panel. */
export interface OutlineHeading {
  level: number;
  text: string;
  line: number;
}

/**
 * Extracts ATX headings (`#` through `######`) from Markdown source while ignoring
 * lines inside fenced code blocks.
 *
 * @param markdown - Raw Markdown source text.
 * @returns Ordered array of {@link OutlineHeading} entries.
 */
export function extractMarkdownOutline(markdown: string): OutlineHeading[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const headings: OutlineHeading[] = [];
  let inCodeFence = false;
  let startIdx = 0;

  // Skip optional YAML frontmatter block at start of document
  if (lines[0]?.trim() === '---') {
    for (let j = 1; j < lines.length; j++) {
      if (lines[j].trim() === '---' || lines[j].trim() === '...') {
        startIdx = j + 1;
        break;
      }
    }
  }

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*#*$/.exec(line);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].trim(),
        line: i + 1,
      });
    }
  }
  return headings;
}
