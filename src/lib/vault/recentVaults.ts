import type { RecentVaultEntry } from '../../types';
import { deleteDirectoryHandle } from './handleRegistry';

const RECENT_VAULTS_KEY = 'vaultshell.recentVaults.v1';
const LAST_VAULT_ID_KEY = 'vaultshell.lastVaultId.v1';

/**
 * Returns the ID of the last opened Vault, or `null` if none is persisted.
 */
export function getLastVaultId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return localStorage.getItem(LAST_VAULT_ID_KEY) || null;
  } catch {
    return null;
  }
}

/**
 * Persists (or clears) the ID of the last opened Vault for automatic restore on startup.
 */
export function saveLastVaultId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (id) localStorage.setItem(LAST_VAULT_ID_KEY, id);
    else localStorage.removeItem(LAST_VAULT_ID_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Loads the persisted recent Vaults list sorted by most recently opened.
 *
 * @returns Array of {@link RecentVaultEntry} objects.
 */
export function getRecentVaults(): RecentVaultEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_VAULTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentVaultEntry[];
    return Array.isArray(parsed)
      ? parsed.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      : [];
  } catch {
    return [];
  }
}

/**
 * Upserts a Vault into the recent Vaults history (capped at 12 entries).
 *
 * @param entry - Recent Vault descriptor to record.
 */
export function recordRecentVault(entry: RecentVaultEntry): void {
  if (typeof window === 'undefined') return;
  try {
    const list = getRecentVaults().filter((item) => item.id !== entry.id);
    const next = [entry, ...list].slice(0, 12);
    localStorage.setItem(RECENT_VAULTS_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Removes a Vault from the recent Vaults list and cleans up its IndexedDB handle.
 *
 * @param id - Recent Vault identifier.
 */
export async function removeRecentVault(id: string): Promise<void> {
  if (typeof window !== 'undefined') {
    try {
      const next = getRecentVaults().filter((item) => item.id !== id);
      localStorage.setItem(RECENT_VAULTS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  await deleteDirectoryHandle(id);
}
