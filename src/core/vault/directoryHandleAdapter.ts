import type { VaultNode, VaultSession } from '../types';
import { VAULT_SHELL_DIR } from './constants';
import { getMimeType } from './fileKind';
import {
  getBasename,
  getParentPath,
  joinRelPath,
  sanitizeRelPath,
  validateEntryName,
} from './paths';
import type { VaultFileSystemAdapter } from './types';

async function copyDirectoryRecursive(
  src: FileSystemDirectoryHandle,
  dest: FileSystemDirectoryHandle
): Promise<void> {
  for await (const [name, handle] of src.entries()) {
    if (handle.kind === 'directory') {
      const subDest = await dest.getDirectoryHandle(name, { create: true });
      await copyDirectoryRecursive(handle as FileSystemDirectoryHandle, subDest);
    } else {
      const file = await (handle as FileSystemFileHandle).getFile();
      const destFile = await dest.getFileHandle(name, { create: true });
      const writable = await destFile.createWritable();
      await writable.write(await file.arrayBuffer());
      await writable.close();
    }
  }
}

/**
 * Browser File System Access API & OPFS implementation of {@link VaultFileSystemAdapter}.
 */
export class DirectoryHandleVaultAdapter implements VaultFileSystemAdapter {
  readonly session: VaultSession;
  private readonly rootHandle: FileSystemDirectoryHandle;

  /**
   * Constructs a browser directory-handle Vault adapter.
   *
   * @param  rootHandle
   *         Root directory handle representing the mounted Vault.
   * @param  session
   *         Descriptive Vault session metadata.
   */
  constructor(rootHandle: FileSystemDirectoryHandle, session: VaultSession) {
    this.rootHandle = rootHandle;
    this.session = session;
  }

  private async resolveDir(
    relDirPath: string,
    create = false
  ): Promise<FileSystemDirectoryHandle> {
    const clean = sanitizeRelPath(relDirPath);
    if (!clean) return this.rootHandle;
    const segments = clean.split('/');
    let current = this.rootHandle;
    for (const seg of segments) {
      current = await current.getDirectoryHandle(seg, { create });
    }
    return current;
  }

  private async resolveFile(
    relPath: string,
    create = false
  ): Promise<FileSystemFileHandle> {
    const clean = sanitizeRelPath(relPath);
    if (!clean) throw new Error('File path cannot be empty.');
    const parts = clean.split('/');
    const fileName = parts.pop()!;
    const dir = await this.resolveDir(parts.join('/'), create);
    return dir.getFileHandle(fileName, { create });
  }

  /** @inheritdoc */
  async ensureVaultShellStructure(): Promise<void> {
    await this.createDirectory(`${VAULT_SHELL_DIR}/themes`);
    await this.createDirectory(`${VAULT_SHELL_DIR}/snippets`);
    await this.createDirectory(`${VAULT_SHELL_DIR}/plugins`);
    await this.createDirectory(`${VAULT_SHELL_DIR}/builtins`);
  }

  /** @inheritdoc */
  async listTree(showHidden = false): Promise<VaultNode[]> {
    const walk = async (
      dirHandle: FileSystemDirectoryHandle,
      prefix: string
    ): Promise<VaultNode[]> => {
      const entries: VaultNode[] = [];
      for await (const [name, handle] of dirHandle.entries()) {
        if (!showHidden && name.startsWith('.')) continue;
        const itemPath = prefix ? `${prefix}/${name}` : name;
        if (handle.kind === 'directory') {
          const children = await walk(handle as FileSystemDirectoryHandle, itemPath);
          entries.push({ name, path: itemPath, kind: 'directory', children });
        } else {
          const file = await (handle as FileSystemFileHandle).getFile();
          entries.push({
            name,
            path: itemPath,
            kind: 'file',
            size: file.size,
            lastModified: file.lastModified,
          });
        }
      }
      return entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name, 'vi', { numeric: true, sensitivity: 'base' });
      });
    };
    return walk(this.rootHandle, '');
  }

  /** @inheritdoc */
  async readTextFile(relPath: string): Promise<string> {
    const fh = await this.resolveFile(relPath, false);
    const file = await fh.getFile();
    return file.text();
  }

  /** @inheritdoc */
  async readBinaryBytes(relPath: string): Promise<Uint8Array> {
    const fh = await this.resolveFile(relPath, false);
    const file = await fh.getFile();
    return new Uint8Array(await file.arrayBuffer());
  }

  /** @inheritdoc */
  async readBinaryUrl(relPath: string): Promise<string> {
    const fh = await this.resolveFile(relPath, false);
    const file = await fh.getFile();
    if (file.type) return URL.createObjectURL(file);
    return URL.createObjectURL(new Blob([file], { type: getMimeType(relPath) }));
  }

  /** @inheritdoc */
  async readFileMeta(relPath: string): Promise<{ size: number; lastModified: number }> {
    const fh = await this.resolveFile(relPath, false);
    const file = await fh.getFile();
    return { size: file.size, lastModified: file.lastModified };
  }

  /** @inheritdoc */
  async writeTextFile(relPath: string, content: string): Promise<void> {
    const fh = await this.resolveFile(relPath, true);
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
  }

  /** @inheritdoc */
  async writeBinaryFile(relPath: string, data: ArrayBuffer | Uint8Array): Promise<void> {
    const fh = await this.resolveFile(relPath, true);
    const writable = await fh.createWritable();
    if (data instanceof Uint8Array) {
      const copy = new Uint8Array(data.byteLength);
      copy.set(data);
      await writable.write(copy);
    } else {
      await writable.write(data);
    }
    await writable.close();
  }

  /** @inheritdoc */
  async createFile(relPath: string, initialContent = ''): Promise<void> {
    if (await this.exists(relPath)) {
      throw new Error(`File "${relPath}" already exists.`);
    }
    await this.writeTextFile(relPath, initialContent);
  }

  /** @inheritdoc */
  async createDirectory(relPath: string): Promise<void> {
    await this.resolveDir(relPath, true);
  }

  /** @inheritdoc */
  async renameEntry(oldPath: string, newName: string): Promise<string> {
    const cleanOld = sanitizeRelPath(oldPath);
    const validNew = validateEntryName(newName);
    const parentPath = getParentPath(cleanOld);
    const oldName = getBasename(cleanOld);
    const newPath = joinRelPath(parentPath, validNew);
    if (cleanOld === newPath) return newPath;
    if (await this.exists(newPath)) {
      throw new Error(`"${validNew}" already exists in this folder.`);
    }

    const parentDir = await this.resolveDir(parentPath, false);
    let isDir = false;
    try {
      await parentDir.getDirectoryHandle(oldName);
      isDir = true;
    } catch {
      isDir = false;
    }

    if (!isDir) {
      const oldFileHandle = await parentDir.getFileHandle(oldName);
      const file = await oldFileHandle.getFile();
      const buffer = await file.arrayBuffer();
      const newFileHandle = await parentDir.getFileHandle(validNew, { create: true });
      const writable = await newFileHandle.createWritable();
      await writable.write(buffer);
      await writable.close();
      await parentDir.removeEntry(oldName);
    } else {
      const oldDirHandle = await parentDir.getDirectoryHandle(oldName);
      const newDirHandle = await parentDir.getDirectoryHandle(validNew, { create: true });
      await copyDirectoryRecursive(oldDirHandle, newDirHandle);
      await parentDir.removeEntry(oldName, { recursive: true });
    }

    return newPath;
  }

  /** @inheritdoc */
  async moveEntry(srcPath: string, destDir: string): Promise<string> {
    const cleanSrc = sanitizeRelPath(srcPath);
    const cleanDestDir = sanitizeRelPath(destDir);
    const name = getBasename(cleanSrc);
    const targetPath = joinRelPath(cleanDestDir, name);
    if (cleanSrc === targetPath) return targetPath;
    if (targetPath.startsWith(`${cleanSrc}/`)) {
      throw new Error('Cannot move a folder into itself.');
    }
    if (await this.exists(targetPath)) {
      throw new Error(`"${targetPath}" already exists.`);
    }

    const srcParent = await this.resolveDir(getParentPath(cleanSrc), false);
    const destParent = await this.resolveDir(cleanDestDir, true);

    let isDir = false;
    try {
      await srcParent.getDirectoryHandle(name);
      isDir = true;
    } catch {
      isDir = false;
    }

    if (!isDir) {
      const bytes = await this.readBinaryBytes(cleanSrc);
      await this.writeBinaryFile(targetPath, bytes);
      await srcParent.removeEntry(name);
    } else {
      const oldDir = await srcParent.getDirectoryHandle(name);
      const newDir = await destParent.getDirectoryHandle(name, { create: true });
      await copyDirectoryRecursive(oldDir, newDir);
      await srcParent.removeEntry(name, { recursive: true });
    }
    return targetPath;
  }

  /** @inheritdoc */
  async deleteEntry(relPath: string): Promise<void> {
    const clean = sanitizeRelPath(relPath);
    if (!clean) throw new Error('Cannot delete the Vault root directory.');
    const parentPath = getParentPath(clean);
    const name = getBasename(clean);
    const parentDir = await this.resolveDir(parentPath, false);
    await parentDir.removeEntry(name, { recursive: true });
  }

  /** @inheritdoc */
  async exists(relPath: string): Promise<boolean> {
    const clean = sanitizeRelPath(relPath);
    if (!clean) return true;
    const parentPath = getParentPath(clean);
    const name = getBasename(clean);
    try {
      const parentDir = await this.resolveDir(parentPath, false);
      try {
        await parentDir.getFileHandle(name);
        return true;
      } catch {
        await parentDir.getDirectoryHandle(name);
        return true;
      }
    } catch {
      return false;
    }
  }

  /** @inheritdoc */
  async listDirectoryEntries(
    relPath: string
  ): Promise<Array<{ name: string; kind: 'file' | 'directory' }>> {
    try {
      const dir = await this.resolveDir(relPath, false);
      const items: Array<{ name: string; kind: 'file' | 'directory' }> = [];
      for await (const [name, handle] of dir.entries()) {
        items.push({ name, kind: handle.kind });
      }
      return items;
    } catch {
      return [];
    }
  }
}
