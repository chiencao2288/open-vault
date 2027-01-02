import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getTauriInternals, isTauriRuntime } from '../platform/capabilities';
import type { VaultNode, VaultSession } from '../types';
import { getMimeType } from './fileKind';
import { sanitizeRelPath, validateEntryName } from './paths';
import type { VaultFileSystemAdapter, VaultFsChangeEvent } from './types';

export { getTauriInternals, isTauriRuntime };

/**
 * Encodes a `Uint8Array` into standard Base64 in 32 KiB chunks to avoid call-stack
 * overflows and expensive `Array.from()` JSON serialization across IPC.
 *
 * @param  bytes
 *         Raw binary byte array.
 * @returns Base64-encoded string.
 */
export function encodeUint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Normalizes binary responses returned by `read_vault_binary`, supporting Tauri v2
 * `ArrayBuffer`, `Uint8Array`, and legacy `number[]` payloads cleanly.
 *
 * @param  raw
 *         Raw IPC response from `read_vault_binary`.
 * @returns Normalized `Uint8Array` copy.
 */
export function normalizeTauriBinaryResponse(
  raw: ArrayBuffer | Uint8Array | number[]
): Uint8Array {
  if (raw instanceof Uint8Array) {
    const out = new Uint8Array(raw.byteLength);
    out.set(raw);
    return out;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw);
  }
  return new Uint8Array(0);
}

/**
 * Authorizes a local Vault root with the Rust backend and starts its native
 * filesystem watcher (which emits `"vault:fs-change"` events).
 *
 * @param  vaultRoot
 *         Absolute OS path to the Vault directory.
 * @returns Canonical `{ rootPath, name }` returned by the Rust backend.
 */
export async function authorizeTauriVaultRoot(
  vaultRoot: string
): Promise<{ rootPath: string; name: string }> {
  const tauri = getTauriInternals();
  if (!tauri) {
    throw new Error('Tauri runtime is not available.');
  }
  return tauri.invoke<{ rootPath: string; name: string }>('authorize_vault_root', {
    vaultRoot,
  });
}

/**
 * Subscribes to native `"vault:fs-change"` events emitted by the Rust backend's
 * active Vault filesystem watcher.
 *
 * @param  handler
 *         Callback invoked whenever external filesystem changes occur inside the Vault.
 * @returns Cleanup function removing the native event listener.
 */
export async function listenVaultFsChanges(
  handler: (event: VaultFsChangeEvent) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  try {
    const unlisten: UnlistenFn = await listen<VaultFsChangeEvent>('vault:fs-change', (ev) => {
      if (ev.payload && typeof ev.payload.vaultRoot === 'string') {
        handler(ev.payload);
      }
    });
    return () => {
      unlisten();
    };
  } catch (err) {
    console.warn('[TauriAdapter] Failed subscribing to vault:fs-change:', err);
    return () => {};
  }
}

/**
 * Tauri v2 Rust IPC implementation of {@link VaultFileSystemAdapter}.
 */
export class TauriRustVaultAdapter implements VaultFileSystemAdapter {
  readonly session: VaultSession;
  private readonly rootPath: string;

  /**
   * Constructs a Tauri Vault adapter for an already-authorized Vault root directory.
   *
   * @param  rootPath
   *         Absolute native OS path to the Vault directory.
   * @param  name
   *         Display name of the Vault.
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
  async readBinaryBytes(relPath: string): Promise<Uint8Array> {
    const raw = await this.invoke<ArrayBuffer | Uint8Array | number[]>('read_vault_binary', {
      relPath: sanitizeRelPath(relPath),
    });
    return normalizeTauriBinaryResponse(raw);
  }

  /** @inheritdoc */
  async readBinaryUrl(relPath: string): Promise<string> {
    const bytes = await this.readBinaryBytes(relPath);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return URL.createObjectURL(new Blob([copy], { type: getMimeType(relPath) }));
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
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const base64Data = encodeUint8ToBase64(bytes);
    return this.invoke<void>('write_vault_binary_b64', {
      relPath: sanitizeRelPath(relPath),
      base64Data,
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
    return this.invoke<void>('ensure_vault_dir', {
      relPath: sanitizeRelPath(relPath),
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
  moveEntry(srcPath: string, destDir: string): Promise<string> {
    return this.invoke<string>('move_vault_entry', {
      srcPath: sanitizeRelPath(srcPath),
      destDir: sanitizeRelPath(destDir),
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
