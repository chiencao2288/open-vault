import { ref } from 'vue';
import { getTauriInternals } from '../platform/capabilities';
import type { KeystoreStatus, ScopedSecretsApi } from '../types';

/**
 * Callback invoked by {@link KeystoreClient} when a plugin requests a secret while
 * the keystore is locked with a Master Password.
 */
export type MasterPasswordPrompter = () => Promise<string | null>;

/**
 * Host-authenticated Keystore client wrapping the Rust AES-256-GCM IPC commands
 * (`keystore_*`) with an automatic in-memory fallback for plain browser preview.
 *
 * Every plugin receives a scoped {@link ScopedSecretsApi} whose `pluginId` is bound
 * exclusively on the host side so plugins can never read or overwrite sibling secrets.
 */
export class KeystoreClient {
  readonly status = ref<KeystoreStatus>({
    initialized: true,
    unlocked: true,
    hasMasterPassword: false,
    storagePath: 'memory://keystore',
  });

  private prompter: MasterPasswordPrompter | null = null;
  private readonly webFallback = new Map<string, Map<string, string>>();
  private webMasterPassword: string | null = null;
  private webUnlocked = true;

  /**
   * Binds the UI password prompt callback used to interactively unlock the keystore
   * once per session when a Master Password is enabled.
   *
   * @param  prompter
   *         Async callback returning the user-entered password or `null` if cancelled.
   */
  bindUnlockPrompter(prompter: MasterPasswordPrompter): void {
    this.prompter = prompter;
  }

  /**
   * Refreshes the reactive {@link KeystoreStatus} snapshot from the Rust backend.
   *
   * @returns Latest {@link KeystoreStatus}.
   */
  async refreshStatus(): Promise<KeystoreStatus> {
    const tauri = getTauriInternals();
    if (!tauri) {
      this.status.value = {
        initialized: true,
        unlocked: this.webUnlocked,
        hasMasterPassword: this.webMasterPassword !== null,
        storagePath: 'memory://keystore',
      };
      return this.status.value;
    }
    const next = await tauri.invoke<KeystoreStatus>('keystore_status');
    this.status.value = next;
    return next;
  }

  /**
   * Unlocks the encrypted keystore using the configured Master Password.
   *
   * @param  masterPassword
   *         User-supplied Master Password string.
   * @returns Updated {@link KeystoreStatus}.
   */
  async unlock(masterPassword: string): Promise<KeystoreStatus> {
    const tauri = getTauriInternals();
    if (!tauri) {
      if (this.webMasterPassword && masterPassword !== this.webMasterPassword) {
        throw new Error('Incorrect Master Password.');
      }
      this.webUnlocked = true;
      return this.refreshStatus();
    }
    const next = await tauri.invoke<KeystoreStatus>('keystore_unlock', { masterPassword });
    this.status.value = next;
    return next;
  }

  /**
   * Immediately locks the keystore in memory so subsequent secret operations require re-unlocking.
   *
   * @returns Updated {@link KeystoreStatus}.
   */
  async lock(): Promise<KeystoreStatus> {
    const tauri = getTauriInternals();
    if (!tauri) {
      if (this.webMasterPassword !== null) {
        this.webUnlocked = false;
      }
      return this.refreshStatus();
    }
    const next = await tauri.invoke<KeystoreStatus>('keystore_lock');
    this.status.value = next;
    return next;
  }

  /**
   * Sets, changes, or removes the optional Master Password on the encrypted keystore.
   *
   * Pass `newPassword: null` to clear the Master Password and return to automatic device-key mode.
   *
   * @param  currentPassword
   *         Existing Master Password (or `null` when none is set).
   * @param  newPassword
   *         New Master Password to apply, or `null` to disable password locking.
   * @returns Updated {@link KeystoreStatus}.
   */
  async setMasterPassword(
    currentPassword: string | null,
    newPassword: string | null
  ): Promise<KeystoreStatus> {
    const tauri = getTauriInternals();
    if (!tauri) {
      if (this.webMasterPassword && currentPassword !== this.webMasterPassword) {
        throw new Error('Incorrect current Master Password.');
      }
      this.webMasterPassword = newPassword;
      this.webUnlocked = true;
      return this.refreshStatus();
    }
    const next = await tauri.invoke<KeystoreStatus>('keystore_set_master_password', {
      currentPassword,
      newPassword,
    });
    this.status.value = next;
    return next;
  }

  /**
   * Ensures the keystore is currently unlocked, prompting the user interactively if a
   * Master Password is enabled and the keystore is locked.
   *
   * @throws {Error}
   *         If the keystore remains locked or the user cancels the unlock prompt.
   */
  async ensureUnlocked(): Promise<void> {
    const current = await this.refreshStatus();
    if (current.unlocked) return;

    if (!this.prompter) {
      throw new Error('Keystore is locked. Unlock it in General Settings first.');
    }

    const password = await this.prompter();
    if (password === null) {
      throw new Error('Keystore unlock was cancelled by the user.');
    }
    await this.unlock(password);
  }

  /**
   * Creates a host-authenticated {@link ScopedSecretsApi} strictly bound to `pluginId`.
   *
   * @param  pluginId
   *         Authenticated Built-in or External plugin identifier.
   * @param  assertAllowed
   *         Optional capability guard invoked before every secret operation (used for External plugins).
   * @returns Scoped secrets API safe to expose as `ctx.secrets`.
   */
  createScopedSecretsApi(
    pluginId: string,
    assertAllowed?: () => void
  ): ScopedSecretsApi {
    const check = async () => {
      assertAllowed?.();
      await this.ensureUnlocked();
    };

    return {
      get: async (key: string): Promise<string | null> => {
        await check();
        const cleanKey = String(key || '').trim();
        if (!cleanKey) return null;
        const tauri = getTauriInternals();
        if (!tauri) {
          return this.webFallback.get(pluginId)?.get(cleanKey) ?? null;
        }
        return tauri.invoke<string | null>('keystore_secret_get', {
          pluginId,
          key: cleanKey,
        });
      },

      set: async (key: string, value: string): Promise<void> => {
        await check();
        const cleanKey = String(key || '').trim();
        if (!cleanKey) throw new Error('Secret key cannot be empty.');
        const tauri = getTauriInternals();
        if (!tauri) {
          let bucket = this.webFallback.get(pluginId);
          if (!bucket) {
            bucket = new Map();
            this.webFallback.set(pluginId, bucket);
          }
          bucket.set(cleanKey, String(value ?? ''));
          return;
        }
        await tauri.invoke<void>('keystore_secret_set', {
          pluginId,
          key: cleanKey,
          value: String(value ?? ''),
        });
      },

      delete: async (key: string): Promise<boolean> => {
        await check();
        const cleanKey = String(key || '').trim();
        if (!cleanKey) return false;
        const tauri = getTauriInternals();
        if (!tauri) {
          return this.webFallback.get(pluginId)?.delete(cleanKey) ?? false;
        }
        return tauri.invoke<boolean>('keystore_secret_delete', {
          pluginId,
          key: cleanKey,
        });
      },

      list: async (): Promise<string[]> => {
        await check();
        const tauri = getTauriInternals();
        if (!tauri) {
          return Array.from(this.webFallback.get(pluginId)?.keys() ?? []).sort();
        }
        return tauri.invoke<string[]>('keystore_secret_list', { pluginId });
      },
    };
  }
}

/** Shared Micro-Kernel Keystore Client singleton. */
export const keystoreClient = new KeystoreClient();
