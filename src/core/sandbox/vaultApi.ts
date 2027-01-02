import { eventBus } from '../kernel/eventBus';
import type { PluginPermission, VaultNode } from '../types';
import {
  getBasename,
  getParentPath,
  isReservedVaultShellPath,
  sanitizeRelPath,
} from '../vault/paths';
import type { VaultFileSystemAdapter } from '../vault/types';
import { assertPluginPermission } from './permissions';

/**
 * Plain file metadata record returned by `ctx.vault.stat`.
 */
export interface PluginFileStat {
  size: number;
  mtime: number;
  kind: 'file' | 'directory';
}

/**
 * Minimal host adapter callbacks required by {@link buildPluginVaultApi}.
 */
export interface PluginVaultHostDeps {
  getAdapter: () => VaultFileSystemAdapter | null;
  getTree: () => VaultNode[];
  listAllFiles: () => Promise<VaultNode[]>;
  refreshTree: () => Promise<void>;
  onEntryRenamed?: (oldPath: string, newPath: string) => void;
  onEntryDeleted?: (deletedPath: string) => void;
}

function assertSafeUserVaultPath(raw: string): string {
  const clean = sanitizeRelPath(raw);
  if (clean && isReservedVaultShellPath(clean)) {
    throw new Error('Access to the reserved ".openvault" directory is forbidden for plugins.');
  }
  return clean;
}

function stripReservedNodes(nodes: VaultNode[]): VaultNode[] {
  const out: VaultNode[] = [];
  for (const node of nodes) {
    if (isReservedVaultShellPath(node.path)) continue;
    if (node.kind === 'directory' && Array.isArray(node.children)) {
      out.push({ ...node, children: stripReservedNodes(node.children) });
    } else {
      out.push(node);
    }
  }
  return out;
}

let treeRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Cancels any pending debounced Vault tree refresh scheduled by an External plugin
 * (used when switching or closing a Vault to prevent stale cross-vault refreshes).
 */
export function clearPluginVaultRefreshTimer(): void {
  if (treeRefreshTimer !== null) {
    globalThis.clearTimeout(treeRefreshTimer);
    treeRefreshTimer = null;
  }
}

function emitWriteEvent(existed: boolean, path: string): void {
  if (existed) eventBus.emit('file:modified', { path });
  else eventBus.emit('file:created', { path, kind: 'file' });
}

/**
 * Builds the capability-gated, `.openvault`-protected `ctx.vault` API exposed to
 * External sandboxed plugins.
 *
 * Every path is normalized and checked against {@link isReservedVaultShellPath} so
 * External plugins can never read or tamper with `.openvault/` config files, other
 * plugins' code, or themes.
 *
 * @param  host
 *         Host adapter dependencies.
 * @param  pluginId
 *         Authenticated plugin identifier.
 * @param  granted
 *         Permission set approved by the user for this plugin.
 * @returns Sandboxed `ctx.vault` API object.
 */
export function buildPluginVaultApi(
  host: PluginVaultHostDeps,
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
    if (treeRefreshTimer !== null) globalThis.clearTimeout(treeRefreshTimer);
    treeRefreshTimer = globalThis.setTimeout(() => {
      treeRefreshTimer = null;
      void host.refreshTree();
    }, 350);
  };

  return {
    /** Visible Vault tree (with `.vaultshell` always stripped). */
    listFiles: (): VaultNode[] => {
      needRead();
      return stripReservedNodes(host.getTree());
    },

    /** Full Vault tree including user dotfiles (with `.vaultshell` always stripped). */
    listAllFiles: async (): Promise<VaultNode[]> => {
      needRead();
      return stripReservedNodes(await host.listAllFiles());
    },

    readFile: async (path: string): Promise<string> => {
      needRead();
      const p = assertSafeUserVaultPath(path);
      return adapter().readTextFile(p);
    },

    readBinary: async (path: string): Promise<Uint8Array> => {
      needRead();
      const p = assertSafeUserVaultPath(path);
      return adapter().readBinaryBytes(p);
    },

    exists: async (path: string): Promise<boolean> => {
      needRead();
      const p = assertSafeUserVaultPath(path);
      if (!p) return true;
      return adapter().exists(p);
    },

    stat: async (path: string): Promise<PluginFileStat | null> => {
      needRead();
      const p = assertSafeUserVaultPath(path);
      if (!p) return { size: 0, mtime: 0, kind: 'directory' };
      const a = adapter();
      if (!(await a.exists(p))) return null;
      const siblings = await a.listDirectoryEntries(getParentPath(p));
      const entry = siblings.find((e) => e.name === getBasename(p));
      if (entry?.kind === 'directory') return { size: 0, mtime: 0, kind: 'directory' };
      const meta = await a.readFileMeta(p);
      return { size: meta.size, mtime: meta.lastModified, kind: 'file' };
    },

    list: async (dir = ''): Promise<Array<{ name: string; kind: 'file' | 'directory' }>> => {
      needRead();
      const p = assertSafeUserVaultPath(dir);
      const entries = await adapter().listDirectoryEntries(p);
      return entries.filter((entry) => {
        const childPath = p ? `${p}/${entry.name}` : entry.name;
        return !isReservedVaultShellPath(childPath);
      });
    },

    writeFile: async (path: string, content: string): Promise<void> => {
      needWrite();
      const p = assertSafeUserVaultPath(path);
      if (!p) throw new Error('File path cannot be empty.');
      const a = adapter();
      const existed = await a.exists(p);
      await a.writeTextFile(p, content);
      emitWriteEvent(existed, p);
      scheduleTreeRefresh();
    },

    writeBinary: async (path: string, data: Uint8Array | ArrayBuffer): Promise<void> => {
      needWrite();
      const p = assertSafeUserVaultPath(path);
      if (!p) throw new Error('File path cannot be empty.');
      const a = adapter();
      const existed = await a.exists(p);
      await a.writeBinaryFile(p, data instanceof Uint8Array ? data : new Uint8Array(data));
      emitWriteEvent(existed, p);
      scheduleTreeRefresh();
    },

    mkdir: async (path: string): Promise<void> => {
      needWrite();
      const p = assertSafeUserVaultPath(path);
      if (!p) return;
      const a = adapter();
      if (await a.exists(p)) return;
      await a.createDirectory(p);
      eventBus.emit('file:created', { path: p, kind: 'directory' });
      scheduleTreeRefresh();
    },

    remove: async (path: string): Promise<void> => {
      needWrite();
      const p = assertSafeUserVaultPath(path);
      if (!p) throw new Error('Refusing to delete the Vault root.');
      const a = adapter();
      if (!(await a.exists(p))) return;
      await a.deleteEntry(p);
      host.onEntryDeleted?.(p);
      eventBus.emit('file:deleted', { path: p });
      scheduleTreeRefresh();
    },

    rename: async (oldPath: string, newPath: string): Promise<void> => {
      needWrite();
      const from = assertSafeUserVaultPath(oldPath);
      const to = assertSafeUserVaultPath(newPath);
      if (!from || !to) throw new Error('Source and target paths cannot be empty.');
      const a = adapter();
      if (from === to) return;

      const fromParent = getParentPath(from);
      const toParent = getParentPath(to);
      if (fromParent === toParent) {
        await a.renameEntry(from, getBasename(to));
      } else {
        const moved = await a.moveEntry(from, toParent);
        if (getBasename(moved) !== getBasename(to)) {
          await a.renameEntry(moved, getBasename(to));
        }
      }
      host.onEntryRenamed?.(from, to);
      eventBus.emit('file:renamed', { oldPath: from, newPath: to });
      scheduleTreeRefresh();
    },
  };
}
