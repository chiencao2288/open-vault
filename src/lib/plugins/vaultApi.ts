import type { VaultNode } from '../../types';
import { eventBus } from '../event-bus/eventBus';
import { VAULT_SHELL_DIR } from '../vault/constants';
import type { VaultFileSystemAdapter } from '../vault/types';
import type { PluginHostBridge } from './runtime';
import { assertPluginPermission } from './permissions';
import type { PluginPermission } from '../../types';

/** Plain stat record returned by `ctx.vault.stat`. */
export interface PluginFileStat {
  size: number;
  mtime: number;
  kind: 'file' | 'directory';
}

function dirname(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx < 0 ? '' : path.slice(0, idx);
}

function basename(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx < 0 ? path : path.slice(idx + 1);
}

function cleanPath(raw: string): string {
  const segments = String(raw ?? '')
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s && s !== '.');
  if (segments.some((s) => s === '..')) {
    throw new Error(`Invalid Vault path: ${raw}`);
  }
  return segments.join('/');
}

async function readBytes(adapter: VaultFileSystemAdapter, path: string): Promise<Uint8Array> {
  const url = await adapter.readBinaryUrl(path);
  try {
    const res = await fetch(url);
    return new Uint8Array(await res.arrayBuffer());
  } finally {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

async function movePath(
  adapter: VaultFileSystemAdapter,
  from: string,
  to: string
): Promise<void> {
  if (from === to) return;
  if (await adapter.exists(to)) {
    throw new Error(`Destination already exists: ${to}`);
  }

  const fromParent = dirname(from);
  const toParent = dirname(to);

  if (fromParent === toParent) {
    await adapter.renameEntry(from, basename(to));
    return;
  }

  const siblings = await adapter.listDirectoryEntries(fromParent);
  const entry = siblings.find((e) => e.name === basename(from));
  if (!entry) throw new Error(`Source not found: ${from}`);

  if (entry.kind === 'file') {
    const bytes = await readBytes(adapter, from);
    await adapter.writeBinaryFile(to, bytes);
    await adapter.deleteEntry(from);
    return;
  }

  await adapter.createDirectory(to);
  for (const child of await adapter.listDirectoryEntries(from)) {
    await movePath(adapter, `${from}/${child.name}`, `${to}/${child.name}`);
  }
  await adapter.deleteEntry(from);
}

let treeRefreshTimer: number | null = null;

function emitWriteEvent(existed: boolean, path: string): void {
  if (existed) eventBus.emit('file:modified', { path });
  else eventBus.emit('file:created', { path, kind: 'file' });
}

/**
 * Builds the capability-gated `ctx.vault` API exposed to plugins: text + binary I/O,
 * stat/list/exists/mkdir/remove/rename (including cross-folder moves), hidden-file
 * enumeration, and automatic `file:*` event emission for write-side operations.
 *
 * @param host - Host bridge (adapter access and tree refresh).
 * @param pluginId - Calling plugin identifier.
 * @param granted - Permissions approved for the plugin.
 * @returns Plain object of vault helper functions.
 */
export function buildPluginVaultApi(
  host: PluginHostBridge,
  pluginId: string,
  granted: ReadonlySet<PluginPermission>
) {
  const adapter = (): VaultFileSystemAdapter => {
    const a = host.getAdapter();
    if (!a) throw new Error('No active Vault.');
    return a;
  };

  const needRead = () => assertPluginPermission(pluginId, granted, 'vault:read');
  const needWrite = () => assertPluginPermission(pluginId, granted, 'vault:write');

  const scheduleTreeRefresh = (): void => {
    if (treeRefreshTimer !== null) window.clearTimeout(treeRefreshTimer);
    treeRefreshTimer = window.setTimeout(() => {
      treeRefreshTimer = null;
      void host.refreshTree();
    }, 350);
  };

  return {
    /** Name of the hidden per-Vault config directory (Obsidian's `.obsidian` equivalent). */
    configDir: VAULT_SHELL_DIR,

    /** Visible Vault tree (respects the user's "show hidden files" preference). */
    listFiles: (): VaultNode[] => {
      needRead();
      return host.getTree();
    },

    /** Flat-able tree of EVERY file under the Vault root, including dot-folders. */
    listAllFiles: async (): Promise<VaultNode[]> => {
      needRead();
      return host.listAllFiles();
    },

    readFile: async (path: string): Promise<string> => {
      needRead();
      return adapter().readTextFile(cleanPath(path));
    },

    readBinary: async (path: string): Promise<Uint8Array> => {
      needRead();
      return readBytes(adapter(), cleanPath(path));
    },

    exists: async (path: string): Promise<boolean> => {
      needRead();
      const p = cleanPath(path);
      if (!p) return true;
      return adapter().exists(p);
    },

    stat: async (path: string): Promise<PluginFileStat | null> => {
      needRead();
      const p = cleanPath(path);
      const a = adapter();
      if (!(await a.exists(p))) return null;
      const siblings = await a.listDirectoryEntries(dirname(p));
      const entry = siblings.find((e) => e.name === basename(p));
      if (entry?.kind === 'directory') return { size: 0, mtime: 0, kind: 'directory' };
      const meta = await a.readFileMeta(p);
      return { size: meta.size, mtime: meta.lastModified, kind: 'file' };
    },

    list: async (dir = ''): Promise<Array<{ name: string; kind: 'file' | 'directory' }>> => {
      needRead();
      return adapter().listDirectoryEntries(cleanPath(dir));
    },

    writeFile: async (path: string, content: string): Promise<void> => {
      needWrite();
      const p = cleanPath(path);
      const a = adapter();
      const existed = await a.exists(p);
      await a.writeTextFile(p, content);
      emitWriteEvent(existed, p);
      scheduleTreeRefresh();
    },

    writeBinary: async (path: string, data: Uint8Array | ArrayBuffer): Promise<void> => {
      needWrite();
      const p = cleanPath(path);
      const a = adapter();
      const existed = await a.exists(p);
      await a.writeBinaryFile(p, data instanceof Uint8Array ? data : new Uint8Array(data));
      emitWriteEvent(existed, p);
      scheduleTreeRefresh();
    },

    mkdir: async (path: string): Promise<void> => {
      needWrite();
      const p = cleanPath(path);
      if (!p) return;
      const a = adapter();
      if (await a.exists(p)) return;
      await a.createDirectory(p);
      eventBus.emit('file:created', { path: p, kind: 'directory' });
      scheduleTreeRefresh();
    },

    remove: async (path: string): Promise<void> => {
      needWrite();
      const p = cleanPath(path);
      if (!p) throw new Error('Refusing to delete the Vault root.');
      const a = adapter();
      if (!(await a.exists(p))) return;
      await a.deleteEntry(p);
      eventBus.emit('file:deleted', { path: p });
      scheduleTreeRefresh();
    },

    rename: async (oldPath: string, newPath: string): Promise<void> => {
      needWrite();
      const from = cleanPath(oldPath);
      const to = cleanPath(newPath);
      await movePath(adapter(), from, to);
      eventBus.emit('file:renamed', { oldPath: from, newPath: to });
      scheduleTreeRefresh();
    },
  };
}
