/**
 * Toggles a Markdown GFM task checkbox (`[ ]` <-> `[x]`) at a specific 0-based line index.
 *
 * @param  markdown
 *         Raw Markdown source text.
 * @param  lineIndex
 *         Zero-based line index of the task list item.
 * @returns Updated Markdown source with the target checkbox flipped.
 */
export function toggleMarkdownCheckbox(markdown: string, lineIndex: number): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  if (lineIndex < 0 || lineIndex >= lines.length) return markdown;
  lines[lineIndex] = lines[lineIndex].replace(
    /^(\s*[-*+]\s+\[)( |x|X)(\])/,
    (_m, prefix: string, state: string, suffix: string) =>
      `${prefix}${state.toLowerCase() === 'x' ? ' ' : 'x'}${suffix}`
  );
  return lines.join('\n');
}
