import type {
  InstalledCssSnippet,
  InstalledVaultTheme,
  ThemeBaseMode,
  VaultThemeManifest,
} from '../types';
import { VAULT_SHELL_DIR } from '../vault/constants';
import type { VaultFileSystemAdapter } from '../vault/types';
import {
  extractThemePreviewSwatches,
  parseThemeCssHeader,
  resolveEffectiveBaseMode,
  slugifyThemeId,
} from './metadata';

/** Vault-relative directory storing installed custom themes. */
export const VAULT_THEMES_DIR = `${VAULT_SHELL_DIR}/themes`;

/** Vault-relative directory storing user CSS snippets. */
export const VAULT_SNIPPETS_DIR = `${VAULT_SHELL_DIR}/snippets`;

/**
 * Scans `.vaultshell/themes/` for folder-based themes (`manifest.json` + `theme.css`)
 * and single-file `.css` themes.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  fallbackBaseMode
 *         Fallback concrete color mode used for swatch extraction.
 * @returns Sorted array of {@link InstalledVaultTheme} entries.
 */
export async function scanVaultThemes(
  adapter: VaultFileSystemAdapter,
  fallbackBaseMode: ThemeBaseMode
): Promise<InstalledVaultTheme[]> {
  const entries = await adapter.listDirectoryEntries(VAULT_THEMES_DIR);
  const themes: InstalledVaultTheme[] = [];

  for (const entry of entries) {
    if (entry.kind === 'directory') {
      const folderPath = `${VAULT_THEMES_DIR}/${entry.name}`;
      const cssPath = `${folderPath}/theme.css`;
      if (!(await adapter.exists(cssPath))) continue;
      try {
        const cssText = await adapter.readTextFile(cssPath);
        const header = parseThemeCssHeader(cssText);
        let manifest: Partial<VaultThemeManifest> = {};
        const manifestPath = `${folderPath}/manifest.json`;
        const hasManifest = await adapter.exists(manifestPath);
        if (hasManifest) {
          try {
            manifest = JSON.parse(
              await adapter.readTextFile(manifestPath)
            ) as Partial<VaultThemeManifest>;
          } catch {
            manifest = {};
          }
        }
        const mode = manifest.mode || header.mode || 'auto';
        const effective = resolveEffectiveBaseMode(fallbackBaseMode, mode);
        themes.push({
          id: manifest.id || slugifyThemeId(entry.name),
          name: manifest.name || header.name || entry.name,
          version: manifest.version || header.version || '1.0.0',
          author: manifest.author || header.author || 'Local',
          description: manifest.description || header.description || '',
          mode,
          sourceKind: 'folder',
          cssPath,
          manifestPath: hasManifest ? manifestPath : undefined,
          cssText,
          swatches: extractThemePreviewSwatches(cssText, effective),
        });
      } catch (err) {
        console.warn(`[ThemeScanner] Failed reading theme folder ${folderPath}:`, err);
      }
    } else if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.css')) {
      const cssPath = `${VAULT_THEMES_DIR}/${entry.name}`;
      try {
        const cssText = await adapter.readTextFile(cssPath);
        const header = parseThemeCssHeader(cssText);
        const baseName = entry.name.replace(/\.css$/i, '');
        const mode = header.mode || 'auto';
        const effective = resolveEffectiveBaseMode(fallbackBaseMode, mode);
        themes.push({
          id: slugifyThemeId(baseName),
          name: header.name || baseName,
          version: header.version || '1.0.0',
          author: header.author || 'Local',
          description: header.description || '',
          mode,
          sourceKind: 'file',
          cssPath,
          cssText,
          swatches: extractThemePreviewSwatches(cssText, effective),
        });
      } catch (err) {
        console.warn(`[ThemeScanner] Failed reading theme file ${cssPath}:`, err);
      }
    }
  }

  return themes.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/**
 * Scans `.vaultshell/snippets/` for `.css` files and hydrates their enabled state.
 *
 * @param  adapter
 *         Active Vault filesystem adapter.
 * @param  enabledSnippetIds
 *         Snippet IDs enabled in Vault config.
 * @returns Sorted array of {@link InstalledCssSnippet} entries.
 */
export async function scanVaultSnippets(
  adapter: VaultFileSystemAdapter,
  enabledSnippetIds: string[]
): Promise<InstalledCssSnippet[]> {
  const entries = await adapter.listDirectoryEntries(VAULT_SNIPPETS_DIR);
  const enabledSet = new Set(enabledSnippetIds);
  const snippets: InstalledCssSnippet[] = [];

  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.toLowerCase().endsWith('.css')) continue;
    const path = `${VAULT_SNIPPETS_DIR}/${entry.name}`;
    try {
      const cssText = await adapter.readTextFile(path);
      const baseName = entry.name.replace(/\.css$/i, '');
      const id = slugifyThemeId(baseName);
      snippets.push({
        id,
        name: baseName,
        path,
        enabled: enabledSet.has(id),
        cssText,
      });
    } catch (err) {
      console.warn(`[ThemeScanner] Failed reading snippet ${path}:`, err);
    }
  }

  return snippets.sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}
