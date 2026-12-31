import { acceptHMRUpdate, defineStore } from 'pinia';
import { ref } from 'vue';
import type { AppLanguage } from '../types';
import { loadLocalLanguage, saveLocalLanguage } from '../lib/i18n/storage';
import { translate, type TranslationKey } from '../lib/i18n/translate';

/**
 * Pinia store managing the active application display language (`'vi'` | `'en'`)
 * and providing a reactive translation helper `t()`.
 */
export const useI18nStore = defineStore('i18n', () => {
  const lang = ref<AppLanguage>(loadLocalLanguage());

  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang.value;
  }

  /**
   * Switches the active UI language immediately and persists it to `localStorage`.
   *
   * @param next - Target {@link AppLanguage}.
   */
  function setLanguage(next: AppLanguage): void {
    lang.value = next;
    saveLocalLanguage(next);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
  }

  /**
   * Translates a localization key using the current reactive language.
   *
   * @param key - Typed message key.
   * @param params - Optional placeholder interpolation values.
   * @returns Localized string.
   */
  function t(key: TranslationKey, params?: Record<string, string | number>): string {
    return translate(lang.value, key, params);
  }

  return {
    lang,
    setLanguage,
    t,
  };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useI18nStore, import.meta.hot));
}
