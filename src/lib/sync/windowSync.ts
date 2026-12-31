import type {
  AppLanguage,
  RecentVaultEntry,
  SettingsTabId,
  SystemPrefs,
  ThemeBaseMode,
} from '../../types';

export interface ActiveVaultDescriptor {
  rootPath: string;
  name: string;
}

export type WindowSyncMessage =
  | { type: 'settings:focus-tab'; tab: SettingsTabId }
  | { type: 'vault:changed'; vault: ActiveVaultDescriptor | null }
  | { type: 'sync:language'; lang: AppLanguage }
  | {
      type: 'sync:appearance';
      baseMode: ThemeBaseMode;
      activeThemeId: string;
      enabledSnippets: string[];
      rescan?: boolean;
    }
  | { type: 'sync:system-prefs'; patch: Partial<SystemPrefs>; refreshTree?: boolean }
  | { type: 'sync:plugins' }
  | { type: 'sync:open-file'; path: string }
  | { type: 'sync:open-vault'; entry: RecentVaultEntry };

interface SyncEnvelope {
  id: string;
  senderId: string;
  payload: WindowSyncMessage;
}

const CHANNEL_NAME = 'vaultshell-window-sync';
const STORAGE_MSG_KEY = 'vaultshell:sync:envelope';
const ACTIVE_VAULT_KEY = 'vaultshell:sync:active-vault';

const WINDOW_SENDER_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
const seenMessageIds = new Set<string>();

let channel: BroadcastChannel | null = null;

function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
  }
  return channel;
}

/**
 * Persists the currently open native Vault path so newly created child windows
 * (such as the standalone Settings window) can immediately hydrate the same Vault.
 */
export function setSyncedActiveVault(vault: ActiveVaultDescriptor | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (vault) {
      window.localStorage.setItem(ACTIVE_VAULT_KEY, JSON.stringify(vault));
    } else {
      window.localStorage.removeItem(ACTIVE_VAULT_KEY);
    }
  } catch {
    // Ignore storage quota / restriction errors
  }
}

/**
 * Reads the currently active native Vault descriptor persisted by the main window.
 */
export function getSyncedActiveVault(): ActiveVaultDescriptor | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_VAULT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveVaultDescriptor>;
    if (typeof parsed.rootPath === 'string' && typeof parsed.name === 'string') {
      return { rootPath: parsed.rootPath, name: parsed.name };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Broadcasts a state synchronization message to all other VaultShell windows.
 * Uses both BroadcastChannel and localStorage storage events for maximum WebView compatibility.
 */
export function broadcastWindowSync(payload: WindowSyncMessage): void {
  if (typeof window === 'undefined') return;
  const envelope: SyncEnvelope = {
    id: `${WINDOW_SENDER_ID}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    senderId: WINDOW_SENDER_ID,
    payload,
  };

  try {
    getChannel()?.postMessage(envelope);
  } catch {
    // Fallback to storage event below
  }

  try {
    window.localStorage.setItem(STORAGE_MSG_KEY, JSON.stringify(envelope));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Subscribes to synchronization messages sent by other VaultShell windows.
 *
 * @param handler - Callback invoked for each deduplicated message from another window.
 * @returns Cleanup function to unsubscribe listeners.
 */
export function subscribeWindowSync(handler: (msg: WindowSyncMessage) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const dispatch = (envelope: SyncEnvelope | null | undefined) => {
    if (!envelope || typeof envelope.id !== 'string') return;
    if (envelope.senderId === WINDOW_SENDER_ID) return;
    if (seenMessageIds.has(envelope.id)) return;

    seenMessageIds.add(envelope.id);
    if (seenMessageIds.size > 200) {
      const oldest = seenMessageIds.values().next().value;
      if (oldest) seenMessageIds.delete(oldest);
    }

    handler(envelope.payload);
  };

  const bc = getChannel();
  const onChannelMessage = (event: MessageEvent<SyncEnvelope>) => {
    dispatch(event.data);
  };
  bc?.addEventListener('message', onChannelMessage);

  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_MSG_KEY || !event.newValue) return;
    try {
      dispatch(JSON.parse(event.newValue) as SyncEnvelope);
    } catch {
      // Ignore malformed payloads
    }
  };
  window.addEventListener('storage', onStorage);

  return () => {
    bc?.removeEventListener('message', onChannelMessage);
    window.removeEventListener('storage', onStorage);
  };
}
