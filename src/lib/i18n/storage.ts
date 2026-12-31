import type { AppLanguage } from '../../types';

const LANG_STORAGE_KEY = 'vaultshell.ui.language.v1';

/**
 * Loads the persisted UI display language (`'vi'` or `'en'`) from `localStorage`.
 *
 * @returns Stored {@link AppLanguage}, defaulting to `'vi'`.
 */
export function loadLocalLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'vi';
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    return raw === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
}

/**
 * Persists the selected UI display language in `localStorage`.
 *
 * @param lang - Target {@link AppLanguage}.
 */
export function saveLocalLanguage(lang: AppLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota errors
  }
}
