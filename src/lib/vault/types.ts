import type { VaultNode, VaultSession } from '../../types';

/**
 * Error raised when a browser environment restricts `window.showDirectoryPicker`
 * (for example inside an embedded sandbox iframe).
 */
export class DirectoryPickerBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectoryPickerBlockedError';
  }
}

/**
 * Unified Vault filesystem contract implemented by both browser `FileSystemDirectoryHandle`
 * and Tauri v2 Rust native adapters.
 */
export interface VaultFileSystemAdapter {
  readonly session: VaultSession;
  ensureVaultShellStructure(): Promise<void>;
  listTree(showHidden?: boolean): Promise<VaultNode[]>;
  readTextFile(relPath: string): Promise<string>;
  readBinaryUrl(relPath: string): Promise<string>;
  readFileMeta(relPath: string): Promise<{ size: number; lastModified: number }>;
  writeTextFile(relPath: string, content: string): Promise<void>;
  writeBinaryFile(relPath: string, data: ArrayBuffer | Uint8Array): Promise<void>;
  createFile(relPath: string, initialContent?: string): Promise<void>;
  createDirectory(relPath: string): Promise<void>;
  renameEntry(oldPath: string, newName: string): Promise<string>;
  deleteEntry(relPath: string): Promise<void>;
  exists(relPath: string): Promise<boolean>;
  listDirectoryEntries(
    relPath: string
  ): Promise<Array<{ name: string; kind: 'file' | 'directory' }>>;
}
