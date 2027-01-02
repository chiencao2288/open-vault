//! Vault storage abstraction, authorization registry, and async Tauri IPC commands.
//!
//! # Security Model
//! Every filesystem operation requires `vault_root` to be registered in [`AuthorizedVaults`]
//! Tauri managed state. A vault root becomes authorized only when:
//! 1. Picked interactively via [`pick_vault_folder`],
//! 2. Created via [`create_vault_folder`], or
//! 3. Explicitly mounted via [`authorize_vault_root`].
//!
//! All blocking disk I/O runs on Tokio's blocking thread pool (`spawn_blocking`) so large
//! vault directory walks and file reads never block the UI thread.

pub mod android_saf;
pub mod posix;
pub mod watcher;

use base64::Engine;
use posix::{validate_single_name, PosixVaultBackend};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, State};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use watcher::{start_vault_watcher, VaultWatcherHandle};

/// Recursive file or directory entry returned by [`list_vault_tree`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultNode {
    /// Entry file or directory name.
    pub name: String,
    /// Vault-relative forward-slash path.
    pub path: String,
    /// Either `"file"` or `"directory"`.
    pub kind: String,
    /// File size in bytes (`None` for directories).
    pub size: Option<u64>,
    /// Last-modified timestamp in milliseconds since Unix epoch (`None` for directories).
    pub last_modified: Option<u128>,
    /// Nested child entries for directories (`None` for files).
    pub children: Option<Vec<VaultNode>>,
}

/// File metadata returned by [`stat_vault_file`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    /// File size in bytes.
    pub size: u64,
    /// Last-modified timestamp in milliseconds since Unix epoch.
    pub last_modified: u128,
}

/// Shallow directory entry returned by [`list_vault_dir_entries`].
#[derive(Debug, Clone, Serialize)]
pub struct DirEntryItem {
    /// Direct child file or directory name.
    pub name: String,
    /// Either `"file"` or `"directory"`.
    pub kind: String,
}

/// Platform-agnostic vault filesystem abstraction implemented by [`PosixVaultBackend`]
/// and the future [`android_saf::AndroidSafVaultBackend`].
pub trait VaultStorageBackend: Send + Sync {
    /// Bootstraps `.openvault/{themes,snippets,plugins,builtins}` (migrating legacy `.vaultshell/`) and writes modular config files if missing.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    ///
    /// # Returns
    /// `Ok(())` when initialization completes.
    ///
    /// # Errors
    /// Returns `Err` if creating directories or writing default config fails.
    fn init_vault_shell_dir(&self, vault_root: &Path) -> Result<(), String>;

    /// Recursively lists files and folders inside `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `show_hidden` - Whether dotfiles and hidden folders are included.
    ///
    /// # Returns
    /// Sorted tree of [`VaultNode`] entries.
    ///
    /// # Errors
    /// Returns `Err` if reading directories fails.
    fn list_tree(&self, vault_root: &Path, show_hidden: bool) -> Result<Vec<VaultNode>, String>;

    /// Reads a UTF-8 text file relative to `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative path.
    ///
    /// # Returns
    /// `Ok(String)` containing file text.
    ///
    /// # Errors
    /// Returns `Err` if path validation or reading fails.
    fn read_text(&self, vault_root: &Path, rel_path: &str) -> Result<String, String>;

    /// Reads raw binary bytes from a file relative to `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative path.
    ///
    /// # Returns
    /// `Ok(Vec<u8>)` containing file bytes.
    ///
    /// # Errors
    /// Returns `Err` if path validation or reading fails.
    fn read_binary(&self, vault_root: &Path, rel_path: &str) -> Result<Vec<u8>, String>;

    /// Retrieves size and modification time for an entry inside `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative path.
    ///
    /// # Returns
    /// `Ok(FileMeta)` on success.
    ///
    /// # Errors
    /// Returns `Err` if the path is invalid or cannot be stat'd.
    fn stat(&self, vault_root: &Path, rel_path: &str) -> Result<FileMeta, String>;

    /// Writes UTF-8 text to `rel_path`, creating parent directories as needed.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative destination path.
    /// * `content` - UTF-8 text content.
    ///
    /// # Returns
    /// `Ok(())` when written.
    ///
    /// # Errors
    /// Returns `Err` if path validation or writing fails.
    fn write_text(&self, vault_root: &Path, rel_path: &str, content: &str) -> Result<(), String>;

    /// Writes raw bytes to `rel_path`, creating parent directories as needed.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative destination path.
    /// * `bytes` - Binary content slice.
    ///
    /// # Returns
    /// `Ok(())` when written.
    ///
    /// # Errors
    /// Returns `Err` if path validation or writing fails.
    fn write_binary(&self, vault_root: &Path, rel_path: &str, bytes: &[u8]) -> Result<(), String>;

    /// Idempotently creates a directory (and any missing ancestors) inside `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative directory path.
    ///
    /// # Returns
    /// `Ok(())` if the directory exists or was created.
    ///
    /// # Errors
    /// Returns `Err` if path validation fails or a non-directory already occupies `rel_path`.
    fn ensure_dir(&self, vault_root: &Path, rel_path: &str) -> Result<(), String>;

    /// Creates a new file or directory inside `vault_root`, failing if it already exists.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative path.
    /// * `is_dir` - `true` to create a directory, `false` to create a file.
    /// * `initial_content` - Initial UTF-8 content when creating a file.
    ///
    /// # Returns
    /// `Ok(())` on creation.
    ///
    /// # Errors
    /// Returns `Err` if the entry already exists or I/O fails.
    fn create_entry(
        &self,
        vault_root: &Path,
        rel_path: &str,
        is_dir: bool,
        initial_content: &str,
    ) -> Result<(), String>;

    /// Renames a file or folder in place (supporting case-only renames).
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `old_path` - Existing vault-relative path.
    /// * `new_name` - New entry filename (single path segment).
    ///
    /// # Returns
    /// `Ok(new_rel_path)` containing the renamed vault-relative path.
    ///
    /// # Errors
    /// Returns `Err` if source is missing, destination conflicts, or rename fails.
    fn rename_entry(
        &self,
        vault_root: &Path,
        old_path: &str,
        new_name: &str,
    ) -> Result<String, String>;

    /// Moves a file or folder into `dest_dir` within the same vault.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `src_path` - Existing vault-relative source path.
    /// * `dest_dir` - Vault-relative target directory (`""` for vault root).
    ///
    /// # Returns
    /// `Ok(new_rel_path)` containing the moved vault-relative path.
    ///
    /// # Errors
    /// Returns `Err` if source is missing, moving a directory into itself, or target exists.
    fn move_entry(
        &self,
        vault_root: &Path,
        src_path: &str,
        dest_dir: &str,
    ) -> Result<String, String>;

    /// Deletes a file or directory strictly inside `vault_root` (never the root itself).
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Non-empty vault-relative entry path.
    ///
    /// # Returns
    /// `Ok(())` on deletion.
    ///
    /// # Errors
    /// Returns `Err` if `rel_path` targets the vault root or deletion fails.
    fn delete_entry(&self, vault_root: &Path, rel_path: &str) -> Result<(), String>;

    /// Checks whether a vault-relative entry exists.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative path.
    ///
    /// # Returns
    /// `Ok(true)` if the entry exists, `Ok(false)` otherwise.
    ///
    /// # Errors
    /// Returns `Err` if path validation fails.
    fn exists(&self, vault_root: &Path, rel_path: &str) -> Result<bool, String>;

    /// Lists direct children of a directory inside `vault_root`.
    ///
    /// # Arguments
    /// * `vault_root` - Canonical authorized vault root path.
    /// * `rel_path` - Vault-relative directory path.
    ///
    /// # Returns
    /// `Ok(Vec<DirEntryItem>)` (empty if directory does not exist).
    ///
    /// # Errors
    /// Returns `Err` if path validation or reading fails.
    fn list_dir_entries(
        &self,
        vault_root: &Path,
        rel_path: &str,
    ) -> Result<Vec<DirEntryItem>, String>;
}

/// Managed Tauri state maintaining the allowlist of user-authorized vault roots
/// and their active desktop filesystem watchers.
pub struct AuthorizedVaults {
    roots: Mutex<HashSet<PathBuf>>,
    watchers: Mutex<HashMap<PathBuf, VaultWatcherHandle>>,
}

impl Default for AuthorizedVaults {
    fn default() -> Self {
        Self::new()
    }
}

impl AuthorizedVaults {
    /// Creates an empty [`AuthorizedVaults`] registry with no initially authorized folders.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A new [`AuthorizedVaults`] instance.
    pub fn new() -> Self {
        Self {
            roots: Mutex::new(HashSet::new()),
            watchers: Mutex::new(HashMap::new()),
        }
    }

    /// Verifies `raw_path` is an existing directory, canonicalizes it, adds it to the
    /// authorized allowlist, and starts a desktop filesystem watcher if not already running.
    ///
    /// # Arguments
    /// * `app` - Tauri application handle used by the filesystem watcher to emit events.
    /// * `raw_path` - Candidate vault root directory path.
    ///
    /// # Returns
    /// `Ok(canonical_path)` of the newly authorized vault root.
    ///
    /// # Errors
    /// Returns `Err` if `raw_path` does not exist, is not a directory, or cannot be canonicalized.
    pub fn authorize(&self, app: &AppHandle, raw_path: &str) -> Result<PathBuf, String> {
        let trimmed = raw_path.trim();
        if trimmed.is_empty() {
            return Err("Vault root path cannot be empty.".into());
        }
        let candidate = PathBuf::from(trimmed);
        if !candidate.exists() {
            return Err(format!("Vault directory does not exist: '{trimmed}'"));
        }
        if !candidate.is_dir() {
            return Err(format!("Vault path is not a directory: '{trimmed}'"));
        }
        let canonical = fs::canonicalize(&candidate)
            .map_err(|e| format!("Failed canonicalizing vault root '{trimmed}': {e}"))?;

        {
            let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
            roots.insert(canonical.clone());
        }

        let needs_watcher = {
            let watchers = self.watchers.lock().unwrap_or_else(|e| e.into_inner());
            !watchers.contains_key(&canonical)
        };
        if needs_watcher {
            match start_vault_watcher(app.clone(), canonical.clone()) {
                Ok(handle) => {
                    let mut watchers = self.watchers.lock().unwrap_or_else(|e| e.into_inner());
                    watchers.entry(canonical.clone()).or_insert(handle);
                }
                Err(err) => {
                    eprintln!("[open-vault-fs] warning: could not start watcher for {}: {err}", canonical.display());
                }
            }
        }

        Ok(canonical)
    }

    /// Confirms that `raw_path` resolves to a directory previously authorized in this session.
    ///
    /// # Arguments
    /// * `raw_path` - Caller-supplied vault root path.
    ///
    /// # Returns
    /// `Ok(canonical_root)` if authorized.
    ///
    /// # Errors
    /// Returns `Err` if the directory does not exist or has not been authorized.
    pub fn verify_authorized(&self, raw_path: &str) -> Result<PathBuf, String> {
        let candidate = PathBuf::from(raw_path.trim());
        let canonical = fs::canonicalize(&candidate)
            .map_err(|_| "Vault directory does not exist or is inaccessible.".to_string())?;
        let roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        if !roots.contains(&canonical) {
            return Err(format!(
                "Unauthorized vault root '{}'. Call authorize_vault_root or pick_vault_folder first.",
                raw_path
            ));
        }
        Ok(canonical)
    }

    /// Stops and drops all active filesystem watchers (called during app shutdown).
    ///
    /// # Arguments
    /// None.
    pub fn stop_all_watchers(&self) {
        let mut watchers = self.watchers.lock().unwrap_or_else(|e| e.into_inner());
        watchers.clear();
    }
}

/// Opens the native folder picker dialog and authorizes the selected directory as a Vault root.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`AuthorizedVaults`] registry.
///
/// # Returns
/// `Ok(Some(canonical_path))` if a folder was chosen, or `Ok(None)` if cancelled.
///
/// # Errors
/// Returns `Err` if authorizing the selected folder fails.
#[tauri::command]
pub async fn pick_vault_folder(
    app: AppHandle,
    state: State<'_, AuthorizedVaults>,
) -> Result<Option<String>, String> {
    #[cfg(desktop)]
    {
        let app_for_dialog = app.clone();
        let picked = tauri::async_runtime::spawn_blocking(move || {
            app_for_dialog.dialog().file().blocking_pick_folder()
        })
        .await
        .map_err(|e| format!("Folder picker task failed: {e}"))?;

        match picked {
            Some(path) => {
                let raw = path.to_string();
                let canonical = state.authorize(&app, &raw)?;
                Ok(Some(canonical.to_string_lossy().to_string()))
            }
            None => Ok(None),
        }
    }

    #[cfg(not(desktop))]
    {
        use tauri::Manager;

        let base_dir = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed resolving mobile app data directory: {e}"))?;
        let vaults_dir = base_dir.join("vaults");
        let vaults_for_io = vaults_dir.clone();
        tauri::async_runtime::spawn_blocking(move || fs::create_dir_all(&vaults_for_io))
            .await
            .map_err(|e| format!("Failed preparing mobile vault directory: {e}"))?
            .map_err(|e| format!("Failed creating mobile vault directory: {e}"))?;

        let raw = vaults_dir.to_string_lossy().to_string();
        let canonical = state.authorize(&app, &raw)?;
        Ok(Some(canonical.to_string_lossy().to_string()))
    }
}

/// Creates a new vault directory under `parent_path` and authorizes it immediately.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `parent_path` - Existing parent directory path.
/// * `vault_name` - Name of the new vault subdirectory (single path segment).
///
/// # Returns
/// `Ok(canonical_path)` of the newly created and authorized vault.
///
/// # Errors
/// Returns `Err` if `vault_name` is invalid, `parent_path` is not a directory, or creation fails.
#[tauri::command]
pub async fn create_vault_folder(
    app: AppHandle,
    state: State<'_, AuthorizedVaults>,
    parent_path: String,
    vault_name: String,
) -> Result<String, String> {
    let clean_name = validate_single_name(&vault_name)?.to_string();
    let parent = PathBuf::from(parent_path.trim());
    let created = tauri::async_runtime::spawn_blocking(move || -> Result<PathBuf, String> {
        if !parent.is_dir() {
            return Err(format!(
                "Parent directory does not exist: '{}'",
                parent.display()
            ));
        }
        let canonical_parent = fs::canonicalize(&parent)
            .map_err(|e| format!("Failed canonicalizing parent directory: {e}"))?;
        let vault_path = canonical_parent.join(&clean_name);
        if let Ok(meta) = fs::symlink_metadata(&vault_path) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Refusing to create vault over symbolic link '{}'",
                    vault_path.display()
                ));
            }
        }
        fs::create_dir_all(&vault_path).map_err(|e| e.to_string())?;
        Ok(vault_path)
    })
    .await
    .map_err(|e| format!("Create vault task failed: {e}"))??;

    let canonical = state.authorize(&app, &created.to_string_lossy())?;
    Ok(canonical.to_string_lossy().to_string())
}

/// Explicitly authorizes an existing vault directory (e.g., from recent vaults history)
/// and starts the desktop filesystem watcher on that root.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Filesystem path to an existing vault directory.
///
/// # Returns
/// `Ok(canonical_path)` of the authorized vault root.
///
/// # Errors
/// Returns `Err` if `vault_root` does not exist, is not a directory, or cannot be canonicalized.
#[tauri::command]
pub async fn authorize_vault_root(
    app: AppHandle,
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
) -> Result<String, String> {
    let canonical = state.authorize(&app, &vault_root)?;
    Ok(canonical.to_string_lossy().to_string())
}

/// Initializes `.openvault/{themes,snippets,plugins,builtins}` (migrating legacy `.vaultshell/`) and modular config files inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
///
/// # Returns
/// `Ok(())` on success.
///
/// # Errors
/// Returns `Err` if `vault_root` is unauthorized or filesystem I/O fails.
#[tauri::command]
pub async fn init_vault_shell_dir(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.init_vault_shell_dir(&root))
        .await
        .map_err(|e| format!("init_vault_shell_dir task failed: {e}"))?
}

/// Recursively lists files and folders in an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `show_hidden` - Whether hidden dotfiles/folders should be included.
///
/// # Returns
/// `Ok(Vec<VaultNode>)` representing the sorted directory tree.
///
/// # Errors
/// Returns `Err` if `vault_root` is unauthorized or traversal fails.
#[tauri::command]
pub async fn list_vault_tree(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    show_hidden: bool,
) -> Result<Vec<VaultNode>, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.list_tree(&root, show_hidden))
        .await
        .map_err(|e| format!("list_vault_tree task failed: {e}"))?
}

/// Reads a UTF-8 text file inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative path to the file.
///
/// # Returns
/// `Ok(String)` containing the file contents.
///
/// # Errors
/// Returns `Err` if unauthorized, path escapes the vault, or reading fails.
#[tauri::command]
pub async fn read_vault_file(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<String, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.read_text(&root, &rel_path))
        .await
        .map_err(|e| format!("read_vault_file task failed: {e}"))?
}

/// Reads a binary file inside an authorized vault and returns raw bytes via zero-copy `tauri::ipc::Response`.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative path to the binary file.
///
/// # Returns
/// `Ok(tauri::ipc::Response)` carrying raw binary bytes without JSON array inflation.
///
/// # Errors
/// Returns `Err` if unauthorized, path escapes the vault, or reading fails.
#[tauri::command]
pub async fn read_vault_binary(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<tauri::ipc::Response, String> {
    let root = state.verify_authorized(&vault_root)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.read_binary(&root, &rel_path)
    })
    .await
    .map_err(|e| format!("read_vault_binary task failed: {e}"))??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Returns size and last-modified metadata for a file inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative file path.
///
/// # Returns
/// `Ok(FileMeta)` on success.
///
/// # Errors
/// Returns `Err` if unauthorized, path is invalid, or metadata query fails.
#[tauri::command]
pub async fn stat_vault_file(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<FileMeta, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.stat(&root, &rel_path))
        .await
        .map_err(|e| format!("stat_vault_file task failed: {e}"))?
}

/// Writes UTF-8 text content to a file inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative destination file path.
/// * `content` - UTF-8 text content to write.
///
/// # Returns
/// `Ok(())` on success.
///
/// # Errors
/// Returns `Err` if unauthorized, path escapes the vault, or writing fails.
#[tauri::command]
pub async fn write_vault_file(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
    content: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.write_text(&root, &rel_path, &content)
    })
    .await
    .map_err(|e| format!("write_vault_file task failed: {e}"))?
}

/// Writes raw binary bytes to a file inside an authorized vault (legacy `Vec<u8>` IPC signature).
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative destination path.
/// * `bytes` - Binary file contents.
///
/// # Returns
/// `Ok(())` on success.
///
/// # Errors
/// Returns `Err` if unauthorized, path is invalid, or writing fails.
#[tauri::command]
pub async fn write_vault_binary(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
    bytes: Vec<u8>,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.write_binary(&root, &rel_path, &bytes)
    })
    .await
    .map_err(|e| format!("write_vault_binary task failed: {e}"))?
}

/// Decodes a standard base64 payload and writes the binary file inside an authorized vault.
///
/// Avoids JSON numeric-array serialization overhead for large binary writes from JS.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative destination path.
/// * `base64_data` - Standard base64-encoded binary content.
///
/// # Returns
/// `Ok(())` on success.
///
/// # Errors
/// Returns `Err` if unauthorized, base64 decoding fails, path is invalid, or writing fails.
#[tauri::command]
pub async fn write_vault_binary_b64(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
    base64_data: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(base64_data.trim())
            .map_err(|e| format!("Invalid base64 binary payload: {e}"))?;
        PosixVaultBackend.write_binary(&root, &rel_path, &bytes)
    })
    .await
    .map_err(|e| format!("write_vault_binary_b64 task failed: {e}"))?
}

/// Idempotently creates a directory (and any missing parents) inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative directory path.
///
/// # Returns
/// `Ok(())` once the directory exists.
///
/// # Errors
/// Returns `Err` if unauthorized, path is invalid, or a file already occupies `rel_path`.
#[tauri::command]
pub async fn ensure_vault_dir(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.ensure_dir(&root, &rel_path))
        .await
        .map_err(|e| format!("ensure_vault_dir task failed: {e}"))?
}

/// Creates a new file or directory inside an authorized vault, failing if it already exists.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative path.
/// * `is_dir` - `true` to create a folder, `false` to create a file.
/// * `initial_content` - Initial UTF-8 content for newly created files.
///
/// # Returns
/// `Ok(())` on creation.
///
/// # Errors
/// Returns `Err` if unauthorized, the entry already exists, or creation fails.
#[tauri::command]
pub async fn create_vault_entry(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
    is_dir: bool,
    initial_content: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.create_entry(&root, &rel_path, is_dir, &initial_content)
    })
    .await
    .map_err(|e| format!("create_vault_entry task failed: {e}"))?
}

/// Renames a file or folder inside an authorized vault, including case-only renames.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `old_path` - Current vault-relative path.
/// * `new_name` - New entry filename (single path segment).
///
/// # Returns
/// `Ok(new_rel_path)` with the renamed vault-relative path.
///
/// # Errors
/// Returns `Err` if unauthorized, names are invalid, destination conflicts, or rename fails.
#[tauri::command]
pub async fn rename_vault_entry(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    old_path: String,
    new_name: String,
) -> Result<String, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.rename_entry(&root, &old_path, &new_name)
    })
    .await
    .map_err(|e| format!("rename_vault_entry task failed: {e}"))?
}

/// Moves a file or folder into `dest_dir` inside the same authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `src_path` - Existing vault-relative source path.
/// * `dest_dir` - Target vault-relative directory (`""` for vault root).
///
/// # Returns
/// `Ok(new_rel_path)` with the moved vault-relative path.
///
/// # Errors
/// Returns `Err` if unauthorized, paths are invalid, moving a directory into itself, or destination exists.
#[tauri::command]
pub async fn move_vault_entry(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    src_path: String,
    dest_dir: String,
) -> Result<String, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.move_entry(&root, &src_path, &dest_dir)
    })
    .await
    .map_err(|e| format!("move_vault_entry task failed: {e}"))?
}

/// Permanently deletes a file or folder inside an authorized vault (never allows deleting the vault root).
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Non-empty vault-relative path to delete.
///
/// # Returns
/// `Ok(())` once deleted.
///
/// # Errors
/// Returns `Err` if unauthorized, `rel_path` is empty/`.` (vault root), or deletion fails.
#[tauri::command]
pub async fn delete_vault_entry(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<(), String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.delete_entry(&root, &rel_path))
        .await
        .map_err(|e| format!("delete_vault_entry task failed: {e}"))?
}

/// Checks whether a vault-relative file or directory exists inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative path.
///
/// # Returns
/// `Ok(true)` if present, `Ok(false)` otherwise.
///
/// # Errors
/// Returns `Err` if unauthorized or path escapes the vault.
#[tauri::command]
pub async fn vault_entry_exists(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<bool, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || PosixVaultBackend.exists(&root, &rel_path))
        .await
        .map_err(|e| format!("vault_entry_exists task failed: {e}"))?
}

/// Lists direct children of a directory inside an authorized vault.
///
/// # Arguments
/// * `state` - Managed [`AuthorizedVaults`] registry.
/// * `vault_root` - Authorized vault root path.
/// * `rel_path` - Vault-relative directory path.
///
/// # Returns
/// `Ok(Vec<DirEntryItem>)` containing direct child names and kinds.
///
/// # Errors
/// Returns `Err` if unauthorized, path escapes the vault, or reading fails.
#[tauri::command]
pub async fn list_vault_dir_entries(
    state: State<'_, AuthorizedVaults>,
    vault_root: String,
    rel_path: String,
) -> Result<Vec<DirEntryItem>, String> {
    let root = state.verify_authorized(&vault_root)?;
    tauri::async_runtime::spawn_blocking(move || {
        PosixVaultBackend.list_dir_entries(&root, &rel_path)
    })
    .await
    .map_err(|e| format!("list_vault_dir_entries task failed: {e}"))?
}
