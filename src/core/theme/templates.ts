import type { ThemeBaseMode } from '../types';
import { slugifyThemeId } from './metadata';
import { getBaseTokens } from './tokens';

/**
 * Generates starter `manifest.json` and `theme.css` files for a new custom Vault theme.
 *
 * @param  displayName
 *         Human-readable name for the theme.
 * @param  baseMode
 *         Starting color mode (`'dark'` or `'light'`).
 * @returns Generated slug ID, manifest JSON string, and CSS starter string.
 */
export function buildThemeStarterFiles(
  displayName: string,
  baseMode: ThemeBaseMode
): { id: string; manifestJson: string; cssText: string } {
  const id = slugifyThemeId(displayName);
  const tokens = getBaseTokens(baseMode);

  const manifestJson = JSON.stringify(
    {
      id,
      name: displayName,
      version: '1.0.0',
      author: 'Local',
      description: `Custom Open Vault theme (${baseMode})`,
      mode: baseMode,
    },
    null,
    2
  );

  const cssText = `/*
 * @name ${displayName}
 * @author Local
 * @version 1.0.0
 * @mode ${baseMode}
 */

:root {
  --vs-bg-app: ${tokens['--vs-bg-app']};
  --vs-bg-sidebar: ${tokens['--vs-bg-sidebar']};
  --vs-bg-ribbon: ${tokens['--vs-bg-ribbon']};
  --vs-bg-surface: ${tokens['--vs-bg-surface']};
  --vs-accent: ${tokens['--vs-accent']};
  --vs-text-primary: ${tokens['--vs-text-primary']};
  --vs-border: ${tokens['--vs-border']};
}
`;

  return { id, manifestJson, cssText };
}

/**
 * Generates a starter CSS snippet file template.
 *
 * @param  displayName
 *         Human-readable snippet name.
 * @returns Slug ID and starter CSS content.
 */
export function buildSnippetStarterFile(displayName: string): { id: string; cssText: string } {
  const id = slugifyThemeId(displayName);
  const cssText = `/* CSS Snippet: ${displayName} */\n\n:root {\n  /* Example: --vs-note-max-width: 820px; */\n}\n`;
  return { id, cssText };
}
