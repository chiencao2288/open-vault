import type { InstalledVaultTheme, ThemeBaseMode, VaultThemeManifest } from '../types';
import type { VaultFileSystemAdapter } from '../vault/types';
import { slugifyThemeId } from './metadata';
import { buildSnippetStarterFile, buildThemeStarterFiles } from './templates';
import { VAULT_SNIPPETS_DIR, VAULT_THEMES_DIR } from './vaultThemeScanner';

/**
 * Creates a starter folder-based custom theme inside `.vaultshell/themes/<id>/`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  displayName
 *         Human-readable theme name.
 * @param  baseMode
 *         Starting concrete color mode.
 * @returns Created theme slug ID and CSS file path.
 */
export async function createStarterThemeInVault(
  adapter: VaultFileSystemAdapter,
  displayName: string,
  baseMode: ThemeBaseMode
): Promise<{ id: string; cssPath: string }> {
  const starter = buildThemeStarterFiles(displayName.trim(), baseMode);
  const folderPath = `${VAULT_THEMES_DIR}/${starter.id}`;
  await adapter.createDirectory(folderPath);
  await adapter.writeTextFile(`${folderPath}/manifest.json`, starter.manifestJson);
  const cssPath = `${folderPath}/theme.css`;
  await adapter.writeTextFile(cssPath, starter.cssText);
  return { id: starter.id, cssPath };
}

/**
 * Imports user-selected local CSS (and optional `manifest.json`) into `.vaultshell/themes/`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  files
 *         CSS text, original CSS filename, and optional manifest JSON.
 * @returns Imported theme slug ID.
 */
export async function importThemeFilesToVault(
  adapter: VaultFileSystemAdapter,
  files: { cssText: string; cssFileName: string; manifestJson?: string }
): Promise<string> {
  let id = slugifyThemeId(files.cssFileName.replace(/\.css$/i, ''));
  let manifestJson = files.manifestJson;

  if (manifestJson) {
    try {
      const parsed = JSON.parse(manifestJson) as Partial<VaultThemeManifest>;
      if (parsed.id) id = slugifyThemeId(parsed.id);
      else if (parsed.name) id = slugifyThemeId(parsed.name);
    } catch {
      manifestJson = undefined;
    }
  }

  const folderPath = `${VAULT_THEMES_DIR}/${id}`;
  await adapter.createDirectory(folderPath);
  await adapter.writeTextFile(`${folderPath}/theme.css`, files.cssText);
  if (manifestJson) {
    await adapter.writeTextFile(`${folderPath}/manifest.json`, manifestJson);
  }
  return id;
}

/**
 * Deletes an installed custom Vault theme (folder or single CSS file).
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  theme
 *         Target installed theme descriptor.
 */
export async function deleteThemeFromVault(
  adapter: VaultFileSystemAdapter,
  theme: InstalledVaultTheme
): Promise<void> {
  if (theme.sourceKind === 'folder') {
    const folderPath = theme.cssPath.replace(/\/[^/]+$/, '');
    await adapter.deleteEntry(folderPath);
  } else {
    await adapter.deleteEntry(theme.cssPath);
  }
}

/**
 * Creates a starter CSS snippet file inside `.vaultshell/snippets/`.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  displayName
 *         Human-readable snippet name.
 * @returns Created snippet slug ID and relative file path.
 */
export async function createStarterSnippetInVault(
  adapter: VaultFileSystemAdapter,
  displayName: string
): Promise<{ id: string; path: string }> {
  const starter = buildSnippetStarterFile(displayName.trim());
  const path = `${VAULT_SNIPPETS_DIR}/${starter.id}.css`;
  await adapter.createDirectory(VAULT_SNIPPETS_DIR);
  await adapter.writeTextFile(path, starter.cssText);
  return { id: starter.id, path };
}
