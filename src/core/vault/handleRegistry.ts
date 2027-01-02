const IDB_NAME = 'openvault_registry_db';
const IDB_STORE = 'vault_handles';

function openRegistryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Persists a browser `FileSystemDirectoryHandle` in IndexedDB so a recent Vault
 * can be reopened across page reloads.
 *
 * @param  id
 *         Unique recent vault identifier.
 * @param  handle
 *         Native directory handle returned by `showDirectoryPicker`.
 */
export async function saveDirectoryHandle(
  id: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  try {
    const db = await openRegistryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(handle, id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('[HandleRegistry] Failed saving directory handle:', err);
  }
}

/**
 * Retrieves a previously persisted `FileSystemDirectoryHandle` by Vault ID.
 *
 * @param  id
 *         Unique recent vault identifier.
 * @returns Directory handle if found, otherwise `null`.
 */
export async function loadDirectoryHandle(
  id: string
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openRegistryDb();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

/**
 * Removes a saved directory handle from IndexedDB.
 *
 * @param  id
 *         Unique recent vault identifier.
 */
export async function deleteDirectoryHandle(id: string): Promise<void> {
  try {
    const db = await openRegistryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB deletion errors
  }
}
