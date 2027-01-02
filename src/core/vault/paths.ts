/**
 * Normalizes a Vault-relative path to clean POSIX slashes and rejects traversal (`..`),
 * NUL/control characters, and Windows drive prefixes.
 *
 * @param  relPath
 *         Raw path string.
 * @returns Normalized relative path without leading or trailing slashes.
 * @throws {Error}
 *         If the path contains a parent-directory traversal segment (`..`), control characters,
 *         or a Windows drive prefix.
 */
export function sanitizeRelPath(relPath: string): string {
  const raw = String(relPath ?? '');
  if (/[\x00-\x1f\x7f]/.test(raw)) {
    throw new Error('Path contains illegal control or NUL characters.');
  }
  const parts = raw
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p !== '' && p !== '.');
  if (parts.length > 0 && /^[a-zA-Z]:/.test(parts[0])) {
    throw new Error('Absolute drive paths are not permitted inside a Vault.');
  }
  if (parts.some((p) => p === '..')) {
    throw new Error('Path traversal ("..") is not permitted inside a Vault.');
  }
  return parts.join('/');
}

/**
 * Checks whether a Vault-relative path targets the reserved `.openvault` (or legacy `.vaultshell`)
 * configuration directory, accounting for case differences, Unicode compatibility forms, and
 * trailing dots/spaces (Windows NTFS canonicalization bypasses).
 *
 * @param  relPath
 *         Raw or normalized Vault-relative path.
 * @returns `true` if any path segment targets `.openvault` or `.vaultshell`.
 */
export function isReservedVaultShellPath(relPath: string): boolean {
  const normalized = sanitizeRelPath(relPath);
  if (!normalized) return false;
  const segments = normalized.split('/');
  for (const seg of segments) {
    const canonical = seg
      .normalize('NFKC')
      .trim()
      .replace(/[. ]+$/, '')
      .toLowerCase();
    if (canonical === '.openvault' || canonical === '.vaultshell') {
      return true;
    }
  }
  return false;
}

/**
 * Validates a single file or directory entry name against illegal filesystem characters.
 *
 * @param  name
 *         Raw user-supplied filename or directory name.
 * @returns Trimmed valid entry name.
 * @throws {Error}
 *         If the name is empty, `.` / `..`, or contains forbidden characters.
 */
export function validateEntryName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Name cannot be empty.');
  if (trimmed === '.' || trimmed === '..') throw new Error('Invalid entry name.');
  if (/[\x00-\x1f\\/:*?"<>|]/.test(trimmed)) {
    throw new Error('Name contains unsupported filesystem characters.');
  }
  return trimmed;
}

/**
 * Joins a parent directory path and child entry name into a normalized relative POSIX path.
 *
 * @param  parentDir
 *         Parent directory relative path (empty string for Vault root).
 * @param  childName
 *         Child entry name or relative subpath.
 * @returns Joined normalized relative path.
 */
export function joinRelPath(parentDir: string, childName: string): string {
  const cleanParent = sanitizeRelPath(parentDir);
  const cleanChild = sanitizeRelPath(childName);
  return cleanParent ? `${cleanParent}/${cleanChild}` : cleanChild;
}

/**
 * Extracts the parent directory path from a Vault-relative file or folder path.
 *
 * @param  relPath
 *         Target relative path.
 * @returns Parent directory path, or `''` if the entry sits at Vault root.
 */
export function getParentPath(relPath: string): string {
  const clean = sanitizeRelPath(relPath);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

/**
 * Extracts the final file or directory name from a Vault-relative path.
 *
 * @param  relPath
 *         Target relative path.
 * @returns Basename segment.
 */
export function getBasename(relPath: string): string {
  const clean = sanitizeRelPath(relPath);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}
