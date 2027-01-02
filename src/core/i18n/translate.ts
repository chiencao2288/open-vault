import type { AppLanguage } from '../types';
import { EN_MESSAGES } from './en';
import { VI_MESSAGES, type TranslationKey } from './vi';

export type { TranslationKey };

/**
 * Resolves a localized string for `lang` and interpolates `{param}` tokens.
 *
 * @param  lang
 *         Active application language (`'vi'` or `'en'`).
 * @param  key
 *         Typed message key defined in {@link VI_MESSAGES}.
 * @param  params
 *         Optional interpolation dictionary substituting `{name}` placeholders.
 * @returns Resolved localized message string.
 */
export function translate(
  lang: AppLanguage,
  key: TranslationKey,
  params?: Record<string, string | number>
): string {
  const dict = lang === 'en' ? EN_MESSAGES : VI_MESSAGES;
  const template = dict[key] ?? VI_MESSAGES[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, token: string) =>
    params[token] !== undefined ? String(params[token]) : `{${token}}`
  );
}
