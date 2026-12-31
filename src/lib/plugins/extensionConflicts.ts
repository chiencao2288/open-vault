/**
 * Normalizes a file extension for conflict checks (`'.QUOTE '` → `'.quote'`, `'md'` → `'.md'`).
 * Wildcard `'*'` is preserved as `'*'`.
 */
export function normalizeFileExtension(ext: string): string {
  const clean = ext.trim().toLowerCase();
  if (!clean) return '';
  if (clean === '*') return '*';
  return clean.startsWith('.') ? clean : `.${clean}`;
}

/**
 * Normalizes and deduplicates an array of file extensions.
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
 * Best-effort extraction of file extensions statically claimed by a plugin via
 * `registerFileView({ extensions: [...] })` in its entry script.
 * Used during installation to reject conflicting plugins before activation.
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
 * Finds the first conflicting extension between `candidateExtensions` and a list of
 * existing plugin extension ownership records. Built-in default viewers are never included.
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
