import type { AppLanguage } from '../types';

const LANG_STORAGE_KEY = 'openvault.language.v1';
const LEGACY_LANG_STORAGE_KEY = 'vaultshell.language.v1';

/**
 * Loads the persisted display language from `localStorage`, defaulting to Vietnamese (`'vi'`).
 *
 * @returns Persisted {@link AppLanguage}.
 */
export function loadLocalLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'vi';
  try {
    const val =
      localStorage.getItem(LANG_STORAGE_KEY) || localStorage.getItem(LEGACY_LANG_STORAGE_KEY);
    return val === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

/**
 * Persists the user's preferred UI language to `localStorage`.
 *
 * @param  lang
 *         Target {@link AppLanguage} (`'vi'` or `'en'`).
 */
export function saveLocalLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota errors
  }
}
