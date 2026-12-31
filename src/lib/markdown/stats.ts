/** Basic text metrics displayed in the Right Sidebar File Info panel. */
export interface TextStats {
  words: number;
  chars: number;
  lines: number;
}

/**
 * Computes word, character, and line counts for a text document.
 *
 * @param text - Raw text content.
 * @returns Aggregated {@link TextStats} counts.
 */
export function computeTextStats(text: string): TextStats {
  const normalized = text || '';
  const trimmed = normalized.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const chars = normalized.length;
  const lines = normalized ? normalized.replace(/\r\n/g, '\n').split('\n').length : 0;
  return { words, chars, lines };
}
