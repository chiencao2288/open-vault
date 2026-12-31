/**
 * Normalizes a Vault-relative path to clean POSIX slashes and prevents directory traversal (`..`).
 *
 * @param relPath - Raw path string.
 * @returns Normalized relative path without leading/trailing slashes.
 */
export function sanitizeRelPath(relPath: string): string {
  const parts = relPath
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) {
    throw new Error('Path traversal ("..") is not permitted inside a Vault.');
  }
  return parts.join('/');
}

/**
 * Validates a single file or directory entry name against illegal filesystem characters.
 *
 * @param name - Raw user-supplied filename or directory name.
 * @returns Trimmed valid entry name.
 */
export function validateEntryName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Name cannot be empty.');
  if (trimmed === '.' || trimmed === '..') throw new Error('Invalid entry name.');
  if (/[\\/:*?"<>|]/.test(trimmed)) {
    throw new Error('Name contains unsupported filesystem characters.');
  }
  return trimmed;
}

/**
 * Joins a parent directory path and child entry name into a normalized relative POSIX path.
 *
 * @param parentDir - Parent directory relative path (empty string for Vault root).
 * @param childName - Child entry name.
 * @returns Joined relative path.
 */
export function joinRelPath(parentDir: string, childName: string): string {
  const cleanParent = sanitizeRelPath(parentDir);
  const cleanChild = sanitizeRelPath(childName);
  return cleanParent ? `${cleanParent}/${cleanChild}` : cleanChild;
}

/**
 * Extracts the parent directory path from a Vault-relative file or folder path.
 *
 * @param relPath - Target relative path.
 * @returns Parent directory path, or `''` if the entry is at Vault root.
 */
export function getParentPath(relPath: string): string {
  const clean = sanitizeRelPath(relPath);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

/**
 * Extracts the final file or directory name from a Vault-relative path.
 *
 * @param relPath - Target relative path.
 * @returns Basename segment.
 */
export function getBasename(relPath: string): string {
  const clean = sanitizeRelPath(relPath);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}
