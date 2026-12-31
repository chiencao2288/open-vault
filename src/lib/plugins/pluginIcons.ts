import { icons } from 'lucide-vue-next';
import type { Component } from 'vue';

const ICON_ALIASES: Record<string, string> = {
  sync: 'RefreshCw',
  'sync-icon': 'RefreshCw',
  home: 'House',
  'layout-dashboard': 'LayoutDashboard',
  quote: 'Quote',
  'graduation-cap': 'GraduationCap',
  cloud: 'Cloud',
  dice: 'Dices',
  document: 'File',
  'file-text': 'FileText',
};

function toPascalCase(kebab: string): string {
  return kebab
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

/**
 * Resolves a Lucide icon component from an Obsidian/Lucide-style kebab-case name.
 *
 * @param name - Icon name such as `'book-open'` or `'refresh-cw'`.
 * @returns Lucide icon component, or `null` when the name is unknown.
 */
export function resolvePluginIcon(name?: string): Component | null {
  if (!name) return null;
  const key = name.trim().toLowerCase().replace(/^lucide-/, '');
  const table = icons as unknown as Record<string, Component>;
  const alias = ICON_ALIASES[key];
  if (alias && table[alias]) return table[alias];
  const pascal = toPascalCase(key);
  return table[pascal] ?? null;
}
