import type { SystemPrefs, VaultConfigFile } from '../../types';
import { loadLocalLanguage } from '../i18n/storage';
import { loadLocalBaseMode } from '../theme/domApplier';
import { DEFAULT_APPEARANCE_CONFIG } from '../theme/tokens';

/** Reserved configuration subfolder created inside every VaultShell Vault. */
export const VAULT_SHELL_DIR = '.vaultshell';

/** Default system preferences for newly initialized Vaults. */
export const DEFAULT_SYSTEM_PREFS: SystemPrefs = {
  language: 'vi',
  autoSave: true,
  autoSaveDelayMs: 900,
  confirmBeforeDelete: true,
  toastDurationMs: 3600,
  enableOsNotifications: false,
  showHiddenFiles: false,
};

/**
 * Builds a fresh default `.vaultshell/config.json` document hydrated with local
 * language and color mode preferences.
 *
 * @returns Default {@link VaultConfigFile}.
 */
export function getDefaultVaultConfig(): VaultConfigFile {
  return {
    version: 2,
    appearance: {
      ...DEFAULT_APPEARANCE_CONFIG,
      baseMode: loadLocalBaseMode(),
    },
    systemPrefs: {
      ...DEFAULT_SYSTEM_PREFS,
      language: loadLocalLanguage(),
    },
    plugins: {},
  };
}
