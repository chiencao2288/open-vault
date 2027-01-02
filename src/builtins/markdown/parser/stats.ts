/**
 * Aggregated text metrics displayed in the Status Bar and File Info sidebar panel.
 */
export interface TextStats {
  /** Number of whitespace-delimited words. */
  words: number;
  /** Total UTF-16 character count. */
  chars: number;
  /** Total line count (`0` for empty strings). */
  lines: number;
}

/**
 * Computes word, character, and line counts for a text document.
 *
 * @param  text
 *         Raw text or Markdown content.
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
