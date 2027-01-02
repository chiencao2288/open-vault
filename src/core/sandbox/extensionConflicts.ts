/**
 * Normalizes a file extension for conflict checks (`'.QUOTE '` -> `'.quote'`, `'md'` -> `'.md'`).
 * Wildcard `'*'` is preserved as `'*'`.
 *
 * @param  ext
 *         Raw extension string.
 * @returns Normalized extension string.
 */
export function normalizeFileExtension(ext: string): string {
  const clean = ext.trim().toLowerCase();
  if (!clean) return '';
  if (clean === '*') return '*';
  return clean.startsWith('.') ? clean : `.${clean}`;
}

/**
 * Normalizes and deduplicates an array of file extensions.
 *
 * @param  extensions
 *         Raw extension list.
 * @returns Deduplicated normalized extensions.
 */
export function normalizeFileExtensions(extensions: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of extensions) {
    const norm = normalizeFileExtension(raw);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

/**
 * Statically scans plugin entry code for `registerFileView({ extensions: [...] })`
 * declarations to detect External-vs-External extension conflicts before installation.
 *
 * @param  mainJs
 *         JavaScript entry file source.
 * @returns Array of normalized extensions statically claimed by the plugin.
 */
export function extractClaimedExtensionsFromCode(mainJs: string): string[] {
  const found = new Set<string>();
  const blockRe = /registerFileView\s*\(\s*\{[\s\S]*?extensions\s*:\s*\[([^\]]*)\]/g;
  let blockMatch: RegExpExecArray | null;
  while ((blockMatch = blockRe.exec(mainJs)) !== null) {
    const listText = blockMatch[1];
    const strRe = /['"`]([^'"`]+)['"`]/g;
    let strMatch: RegExpExecArray | null;
    while ((strMatch = strRe.exec(listText)) !== null) {
      const norm = normalizeFileExtension(strMatch[1]);
      if (norm) found.add(norm);
    }
  }
  return Array.from(found);
}

/**
 * Finds the first conflicting extension between `candidateExtensions` and existing
 * External plugin owners. Built-in viewers (`priority < 100`) are intentionally excluded
 * because External plugins are allowed to override Built-in viewers.
 *
 * @param  candidateExtensions
 *         Extensions requested by the incoming plugin.
 * @param  existingOwners
 *         Currently installed/active External extension owners.
 * @param  excludePluginId
 *         Optional plugin ID to exclude when upgrading an existing plugin in place.
 * @returns Conflict descriptor or `null` when no conflict exists.
 */
export function findExtensionConflict(
  candidateExtensions: string[],
  existingOwners: Array<{ pluginId: string; pluginName: string; extensions: string[] }>,
  excludePluginId?: string
): { extension: string; pluginId: string; pluginName: string } | null {
  const candidates = normalizeFileExtensions(candidateExtensions);
  if (candidates.length === 0) return null;

  for (const owner of existingOwners) {
    if (excludePluginId && owner.pluginId === excludePluginId) continue;
    const ownedSet = new Set(normalizeFileExtensions(owner.extensions));
    for (const ext of candidates) {
      if (ownedSet.has(ext)) {
        return { extension: ext, pluginId: owner.pluginId, pluginName: owner.pluginName };
      }
    }
  }

  return null;
}
