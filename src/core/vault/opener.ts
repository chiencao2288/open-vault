import type { RecentVaultEntry, VaultSession } from '../types';
import { DirectoryHandleVaultAdapter } from './directoryHandleAdapter';
import { loadDirectoryHandle, saveDirectoryHandle } from './handleRegistry';
import { validateEntryName } from './paths';
import { recordRecentVault } from './recentVaults';
import {
  authorizeTauriVaultRoot,
  getTauriInternals,
  isTauriRuntime,
  TauriRustVaultAdapter,
} from './tauriAdapter';
import { DirectoryPickerBlockedError, type VaultFileSystemAdapter } from './types';

type ShowDirectoryPickerFn = (options?: {
  id?: string;
  mode?: 'read' | 'readwrite';
}) => Promise<FileSystemDirectoryHandle>;

function getShowDirectoryPicker(): ShowDirectoryPickerFn | null {
  if (typeof window === 'undefined') return null;
  const fn = (window as unknown as { showDirectoryPicker?: ShowDirectoryPickerFn })
    .showDirectoryPicker;
  return typeof fn === 'function' ? fn : null;
}

async function ensureReadWritePermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  const h = handle as unknown as {
    queryPermission?: (opts: { mode: string }) => Promise<string>;
    requestPermission?: (opts: { mode: string }) => Promise<string>;
  };
  if (typeof h.queryPermission === 'function') {
    const state = await h.queryPermission({ mode: 'readwrite' });
    if (state === 'granted') return true;
  }
  if (typeof h.requestPermission === 'function') {
    const state = await h.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return true;
}

async function getOpfsVaultsRoot(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
    throw new Error('Origin Private File System (OPFS) is not supported.');
  }
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle('openvault_vaults', { create: true });
}

/**
 * Prompts the user to pick an existing folder on disk and mounts it as a Vault.
 *
 * Inside Tauri, always invokes `authorize_vault_root` so the Rust backend whitelists
 * the directory and attaches its filesystem watcher before any file IPC executes.
 *
 * @returns Mounted {@link VaultFileSystemAdapter}, or `null` if cancelled by the user.
 * @throws {DirectoryPickerBlockedError}
 *         If the browser blocks direct directory picking.
 */
export async function openExistingLocalVault(): Promise<VaultFileSystemAdapter | null> {
  const tauri = getTauriInternals();
  if (tauri) {
    const pickedPath = await tauri.invoke<string | null>('pick_vault_folder');
    if (!pickedPath) return null;
    const authorized = await authorizeTauriVaultRoot(pickedPath);
    const rootPath = authorized.rootPath || pickedPath;
    const name =
      authorized.name || rootPath.split(/[\\/]/).filter(Boolean).pop() || 'Vault';
    const adapter = new TauriRustVaultAdapter(rootPath, name);
    await adapter.ensureVaultShellStructure();
    recordRecentVault({
      id: adapter.session.id,
      name,
      adapterKind: 'tauri-rust',
      locationLabel: rootPath,
      lastOpenedAt: Date.now(),
    });
    return adapter;
  }

  const picker = getShowDirectoryPicker();
  if (!picker) {
    throw new DirectoryPickerBlockedError(
      'File System Access API (showDirectoryPicker) is not supported in this browser.'
    );
  }

  let dirHandle: FileSystemDirectoryHandle;
  try {
    dirHandle = await picker({ mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    if (err instanceof DOMException && err.name === 'SecurityError') {
      throw new DirectoryPickerBlockedError(
        'Direct folder picking is restricted inside an embedded frame.'
      );
    }
    throw err;
  }

  if (!(await ensureReadWritePermission(dirHandle))) {
    throw new Error('Read/write permission was not granted for the selected folder.');
  }

  const id = `fs:${dirHandle.name}:${Date.now()}`;
  await saveDirectoryHandle(id, dirHandle);
  const session: VaultSession = {
    id,
    name: dirHandle.name,
    adapterKind: 'fs-access',
    locationLabel: dirHandle.name,
  };
  const adapter = new DirectoryHandleVaultAdapter(dirHandle, session);
  await adapter.ensureVaultShellStructure();
  recordRecentVault({
    id,
    name: dirHandle.name,
    adapterKind: 'fs-access',
    locationLabel: session.locationLabel,
    lastOpenedAt: Date.now(),
  });
  return adapter;
}

/**
 * Prompts the user to select a parent directory and creates a fresh empty Vault subfolder.
 *
 * @param  vaultNameInput
 *         Desired folder name for the new Vault.
 * @returns Mounted {@link VaultFileSystemAdapter}, or `null` if cancelled by the user.
 * @throws {DirectoryPickerBlockedError}
 *         If the browser blocks direct directory picking.
 */
export async function createNewLocalVault(
  vaultNameInput: string
): Promise<VaultFileSystemAdapter | null> {
  const vaultName = validateEntryName(vaultNameInput);
  const tauri = getTauriInternals();
  if (tauri) {
    const parentPath = await tauri.invoke<string | null>('pick_vault_folder');
    if (!parentPath) return null;
    const createdPath = await tauri.invoke<string>('create_vault_folder', {
      parentPath,
      vaultName,
    });
    const authorized = await authorizeTauriVaultRoot(createdPath);
    const rootPath = authorized.rootPath || createdPath;
    const name = authorized.name || vaultName;
    const adapter = new TauriRustVaultAdapter(rootPath, name);
    await adapter.ensureVaultShellStructure();
    recordRecentVault({
      id: adapter.session.id,
      name,
      adapterKind: 'tauri-rust',
      locationLabel: rootPath,
      lastOpenedAt: Date.now(),
    });
    return adapter;
  }

  const picker = getShowDirectoryPicker();
  if (!picker) {
    throw new DirectoryPickerBlockedError(
      'File System Access API is not supported to create folders directly.'
    );
  }

  let parentHandle: FileSystemDirectoryHandle;
  try {
    parentHandle = await picker({ mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    if (err instanceof DOMException && err.name === 'SecurityError') {
      throw new DirectoryPickerBlockedError(
        'Direct folder picking is restricted inside an embedded frame.'
      );
    }
    throw err;
  }

  if (!(await ensureReadWritePermission(parentHandle))) {
    throw new Error('Write permission was not granted for the parent directory.');
  }

  const vaultHandle = await parentHandle.getDirectoryHandle(vaultName, { create: true });
  const id = `fs:${vaultName}:${Date.now()}`;
  await saveDirectoryHandle(id, vaultHandle);
  const session: VaultSession = {
    id,
    name: vaultName,
    adapterKind: 'fs-access',
    locationLabel: `${parentHandle.name} / ${vaultName}`,
  };
  const adapter = new DirectoryHandleVaultAdapter(vaultHandle, session);
  await adapter.ensureVaultShellStructure();
  recordRecentVault({
    id,
    name: vaultName,
    adapterKind: 'fs-access',
    locationLabel: session.locationLabel,
    lastOpenedAt: Date.now(),
  });
  return adapter;
}

/**
 * Fallback importer used when the browser blocks `showDirectoryPicker`: copies files from
 * a `webkitdirectory` file input into a local device OPFS folder and mounts it.
 *
 * @param  files
 *         `FileList` returned by `<input type="file" webkitdirectory />`.
 * @returns Mounted {@link VaultFileSystemAdapter}.
 */
export async function importFolderFilesToOpfsVault(
  files: FileList
): Promise<VaultFileSystemAdapter> {
  if (!files || files.length === 0) {
    throw new Error('Selected folder does not contain any files.');
  }
  const firstRel = files[0].webkitRelativePath || files[0].name;
  const topFolder = firstRel.split('/')[0] || `Vault-${Date.now()}`;
  const vaultName = validateEntryName(topFolder);
  const root = await getOpfsVaultsRoot();
  const vaultHandle = await root.getDirectoryHandle(vaultName, { create: true });

  const session: VaultSession = {
    id: `opfs:${vaultName}`,
    name: vaultName,
    adapterKind: 'opfs',
    locationLabel: vaultName,
  };
  const adapter = new DirectoryHandleVaultAdapter(vaultHandle, session);
  await adapter.ensureVaultShellStructure();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fullRel = file.webkitRelativePath || file.name;
    const parts = fullRel.split('/');
    const relInsideVault = parts.length > 1 ? parts.slice(1).join('/') : parts[0];
    if (!relInsideVault) continue;
    await adapter.writeBinaryFile(relInsideVault, await file.arrayBuffer());
  }
  await adapter.ensureVaultShellStructure();
  return adapter;
}

/**
 * Reopens a previously opened Vault from the recent Vaults list.
 *
 * @param  entry
 *         Recent Vault descriptor selected by the user.
 * @returns Mounted {@link VaultFileSystemAdapter}.
 */
export async function reopenRecentVault(
  entry: RecentVaultEntry
): Promise<VaultFileSystemAdapter> {
  if (entry.adapterKind === 'tauri-rust') {
    if (!isTauriRuntime()) {
      throw new Error('Tauri vaults can only be reopened inside the native Open Vault app.');
    }
    const authorized = await authorizeTauriVaultRoot(entry.locationLabel);
    const rootPath = authorized.rootPath || entry.locationLabel;
    const name = authorized.name || entry.name;
    const adapter = new TauriRustVaultAdapter(rootPath, name);
    await adapter.ensureVaultShellStructure();
    recordRecentVault({
      ...entry,
      id: adapter.session.id,
      name,
      locationLabel: rootPath,
      lastOpenedAt: Date.now(),
    });
    return adapter;
  }

  if (entry.adapterKind === 'opfs') {
    const root = await getOpfsVaultsRoot();
    const vaultHandle = await root.getDirectoryHandle(entry.name, { create: true });
    const adapter = new DirectoryHandleVaultAdapter(vaultHandle, {
      id: entry.id,
      name: entry.name,
      adapterKind: 'opfs',
      locationLabel: entry.locationLabel,
    });
    await adapter.ensureVaultShellStructure();
    recordRecentVault({ ...entry, lastOpenedAt: Date.now() });
    return adapter;
  }

  const handle = await loadDirectoryHandle(entry.id);
  if (!handle) {
    throw new Error('Saved folder reference expired. Please open the folder again.');
  }
  if (!(await ensureReadWritePermission(handle))) {
    throw new Error('Folder access permission was denied.');
  }
  const adapter = new DirectoryHandleVaultAdapter(handle, {
    id: entry.id,
    name: entry.name,
    adapterKind: 'fs-access',
    locationLabel: entry.locationLabel,
  });
  await adapter.ensureVaultShellStructure();
  recordRecentVault({ ...entry, lastOpenedAt: Date.now() });
  return adapter;
}
