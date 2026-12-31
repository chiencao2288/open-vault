import type { VaultNode, VaultSession } from '../../types';
import { getDefaultVaultConfig, VAULT_SHELL_DIR } from './constants';
import { getMimeType } from './fileKind';
import { sanitizeRelPath, validateEntryName } from './paths';
import type { VaultFileSystemAdapter } from './types';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

/**
 * Retrieves Tauri v2's global IPC bridge (`window.__TAURI_INTERNALS__`) when running inside Tauri.
 *
 * @returns Tauri IPC handle or `null` in standard web browsers.
 */
export function getTauriInternals(): TauriInternals | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

/**
 * Checks whether VaultShell is currently running inside a Tauri v2 native desktop shell.
 *
 * @returns `true` if Tauri internals are available.
 */
export function isTauriRuntime(): boolean {
  return getTauriInternals() !== null;
}

/**
 * Tauri v2 Rust IPC implementation of {@link VaultFileSystemAdapter}.
 */
export class TauriRustVaultAdapter implements VaultFileSystemAdapter {
  readonly session: VaultSession;
  private readonly rootPath: string;

  /**
   * @param rootPath - Absolute native OS path to the Vault directory.
   * @param name - Display name of the Vault.
   */
  constructor(rootPath: string, name: string) {
    this.rootPath = rootPath;
    this.session = {
      id: `tauri:${rootPath}`,
      name,
      adapterKind: 'tauri-rust',
      locationLabel: rootPath,
    };
  }

  private invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const tauri = getTauriInternals();
    if (!tauri) throw new Error('Tauri runtime is not available.');
    return tauri.invoke<T>(cmd, { vaultRoot: this.rootPath, ...args });
  }

  /** @inheritdoc */
  async ensureVaultShellStructure(): Promise<void> {
    await this.invoke<void>('init_vault_shell_dir');
    if (!(await this.exists(`${VAULT_SHELL_DIR}/config.json`))) {
      await this.writeTextFile(
        `${VAULT_SHELL_DIR}/config.json`,
        JSON.stringify(getDefaultVaultConfig(), null, 2)
      );
    }
  }

  /** @inheritdoc */
  listTree(showHidden = false): Promise<VaultNode[]> {
    return this.invoke<VaultNode[]>('list_vault_tree', { showHidden });
  }

  /** @inheritdoc */
  readTextFile(relPath: string): Promise<string> {
    return this.invoke<string>('read_vault_file', { relPath: sanitizeRelPath(relPath) });
  }

  /** @inheritdoc */
  async readBinaryUrl(relPath: string): Promise<string> {
    const bytes = await this.invoke<number[]>('read_vault_binary', {
      relPath: sanitizeRelPath(relPath),
    });
    return URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: getMimeType(relPath) })
    );
  }

  /** @inheritdoc */
  readFileMeta(relPath: string): Promise<{ size: number; lastModified: number }> {
    return this.invoke<{ size: number; lastModified: number }>('stat_vault_file', {
      relPath: sanitizeRelPath(relPath),
    });
  }

  /** @inheritdoc */
  writeTextFile(relPath: string, content: string): Promise<void> {
    return this.invoke<void>('write_vault_file', {
      relPath: sanitizeRelPath(relPath),
      content,
    });
  }

  /** @inheritdoc */
  writeBinaryFile(relPath: string, data: ArrayBuffer | Uint8Array): Promise<void> {
    const bytes = Array.from(data instanceof Uint8Array ? data : new Uint8Array(data));
    return this.invoke<void>('write_vault_binary', {
      relPath: sanitizeRelPath(relPath),
      bytes,
    });
  }

  /** @inheritdoc */
  createFile(relPath: string, initialContent = ''): Promise<void> {
    return this.invoke<void>('create_vault_entry', {
      relPath: sanitizeRelPath(relPath),
      isDir: false,
      initialContent,
    });
  }

  /** @inheritdoc */
  createDirectory(relPath: string): Promise<void> {
    return this.invoke<void>('create_vault_entry', {
      relPath: sanitizeRelPath(relPath),
      isDir: true,
      initialContent: '',
    });
  }

  /** @inheritdoc */
  renameEntry(oldPath: string, newName: string): Promise<string> {
    return this.invoke<string>('rename_vault_entry', {
      oldPath: sanitizeRelPath(oldPath),
      newName: validateEntryName(newName),
    });
  }

  /** @inheritdoc */
  deleteEntry(relPath: string): Promise<void> {
    return this.invoke<void>('delete_vault_entry', { relPath: sanitizeRelPath(relPath) });
  }

  /** @inheritdoc */
  exists(relPath: string): Promise<boolean> {
    return this.invoke<boolean>('vault_entry_exists', { relPath: sanitizeRelPath(relPath) });
  }

  /** @inheritdoc */
  listDirectoryEntries(
    relPath: string
  ): Promise<Array<{ name: string; kind: 'file' | 'directory' }>> {
    return this.invoke<Array<{ name: string; kind: 'file' | 'directory' }>>(
      'list_vault_dir_entries',
      {
        relPath: sanitizeRelPath(relPath),
      }
    );
  }
}
