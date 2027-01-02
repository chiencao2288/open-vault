import type { VaultNode, VaultSession } from '../types';

/**
 * Error raised when a browser environment restricts `window.showDirectoryPicker`
 * (for example inside an embedded sandbox iframe or unsupported browser).
 */
export class DirectoryPickerBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectoryPickerBlockedError';
  }
}

/**
 * Filesystem change payload emitted by the Rust watcher on `"vault:fs-change"`.
 */
export interface VaultFsChangeEvent {
  /** Absolute native root path of the watched Vault. */
  vaultRoot: string;
  /** Coarse change classification (`'create'`, `'modify'`, `'remove'`, `'rename'`, etc.). */
  kind: string;
  /** Vault-relative POSIX paths affected by the change. */
  paths: string[];
}

/**
 * Unified Vault filesystem contract implemented by both Tauri v2 Rust native adapters
 * and browser `FileSystemDirectoryHandle` / OPFS adapters.
 */
export interface VaultFileSystemAdapter {
  /** Descriptive session metadata for the mounted Vault. */
  readonly session: VaultSession;
  /** Ensures `.vaultshell/` directory layout and default `config.json` exist. */
  ensureVaultShellStructure(): Promise<void>;
  /** Lists the recursive Vault directory tree. */
  listTree(showHidden?: boolean): Promise<VaultNode[]>;
  /** Reads a UTF-8 text file relative to the Vault root. */
  readTextFile(relPath: string): Promise<string>;
  /** Reads raw binary bytes relative to the Vault root. */
  readBinaryBytes(relPath: string): Promise<Uint8Array>;
  /** Reads a binary file and returns a Blob object URL (caller must revoke). */
  readBinaryUrl(relPath: string): Promise<string>;
  /** Returns file size in bytes and last-modified epoch milliseconds. */
  readFileMeta(relPath: string): Promise<{ size: number; lastModified: number }>;
  /** Writes UTF-8 text content to a file, creating parent folders if needed. */
  writeTextFile(relPath: string, content: string): Promise<void>;
  /** Writes raw binary data to a file, creating parent folders if needed. */
  writeBinaryFile(relPath: string, data: ArrayBuffer | Uint8Array): Promise<void>;
  /** Creates a new file with optional initial text content. */
  createFile(relPath: string, initialContent?: string): Promise<void>;
  /** Ensures a directory and all missing intermediate folders exist. */
  createDirectory(relPath: string): Promise<void>;
  /** Renames a file or directory within its current parent directory. */
  renameEntry(oldPath: string, newName: string): Promise<string>;
  /** Moves a file or directory into `destDir` (empty string for Vault root). */
  moveEntry(srcPath: string, destDir: string): Promise<string>;
  /** Permanently deletes a file or directory recursively. */
  deleteEntry(relPath: string): Promise<void>;
  /** Checks whether a file or directory exists at `relPath`. */
  exists(relPath: string): Promise<boolean>;
  /** Lists immediate children of a directory. */
  listDirectoryEntries(
    relPath: string
  ): Promise<Array<{ name: string; kind: 'file' | 'directory' }>>;
}
