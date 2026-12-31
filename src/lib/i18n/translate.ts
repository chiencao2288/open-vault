import { ref } from 'vue';
import type { AppLanguage } from '../../types';
import { EN_MESSAGES } from './en';
import { VI_MESSAGES, type TranslationKey } from './vi';

export type { TranslationKey };

let viDict: Record<string, string> = VI_MESSAGES;
let enDict: Record<string, string> = EN_MESSAGES;

/** Reactive counter bumped on Vite HMR dictionary updates so templates re-render live. */
export const i18nDictVersion = ref(0);

if (import.meta.hot) {
  import.meta.hot.accept(['./vi', './en'], (mods) => {
    const [viMod, enMod] = mods;
    if (viMod?.VI_MESSAGES) viDict = viMod.VI_MESSAGES;
    if (enMod?.EN_MESSAGES) enDict = enMod.EN_MESSAGES;
    i18nDictVersion.value += 1;
  });
}

/**
 * Resolves a localized string for `lang` and interpolates `{placeholder}` tokens.
 *
 * @param lang - Active application language (`'vi'` or `'en'`).
 * @param key - Strongly-typed message key.
 * @param params - Optional key-value interpolation map.
 * @returns Localized, interpolated string.
 */
export function translate(
  lang: AppLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  // Touch reactive version so Vue re-evaluates translations after HMR dictionary updates
  void i18nDictVersion.value;
  const dict = lang === 'en' ? enDict : viDict;
  let msg: string = dict[key] ?? viDict[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      msg = msg.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return msg;
}
