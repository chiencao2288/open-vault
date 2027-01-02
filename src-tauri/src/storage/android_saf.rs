//! Android Storage Access Framework (`content://` URI) backend skeleton.
//!
//! This module implements [`VaultStorageBackend`] as a forward-compatible placeholder
//! for Android SAF document-tree URIs (`ACTION_OPEN_DOCUMENT_TREE`). Once the Kotlin
//! JNI / Tauri mobile plugin bridge is wired, each method will delegate to
//! `DocumentFile` / `ContentResolver` calls instead of direct POSIX paths.

#![allow(dead_code)]

use super::{DirEntryItem, FileMeta, VaultNode, VaultStorageBackend};
use std::path::Path;

/// Placeholder [`VaultStorageBackend`] targeting Android Storage Access Framework (`content://`) trees.
#[derive(Debug, Default, Clone)]
pub struct AndroidSafVaultBackend {
    /// Persisted Android document-tree URI (e.g., `content://com.android.externalstorage.documents/tree/...`).
    pub tree_uri: String,
}

impl AndroidSafVaultBackend {
    /// Constructs a new [`AndroidSafVaultBackend`] bound to an Android SAF `content://` tree URI.
    ///
    /// # Arguments
    /// * `tree_uri` - Persisted SAF document tree URI returned by `ACTION_OPEN_DOCUMENT_TREE`.
    ///
    /// # Returns
    /// `Ok(AndroidSafVaultBackend)` if `tree_uri` begins with `content://`.
    ///
    /// # Errors
    /// Returns `Err` if `tree_uri` does not use the `content://` scheme.
    pub fn new(tree_uri: String) -> Result<Self, String> {
        if !tree_uri.starts_with("content://") {
            return Err("Android SAF backend requires a 'content://' document tree URI.".into());
        }
        Ok(Self { tree_uri })
    }

    /// Standard error message returned by unimplemented SAF bridge methods.
    fn unimplemented_err(&self, op: &str) -> String {
        format!(
            "Android SAF operation '{op}' for '{}' is not yet wired to the Kotlin ContentResolver plugin.",
            self.tree_uri
        )
    }
}

impl VaultStorageBackend for AndroidSafVaultBackend {
    fn init_vault_shell_dir(&self, _vault_root: &Path) -> Result<(), String> {
        Err(self.unimplemented_err("init_vault_shell_dir"))
    }

    fn list_tree(&self, _vault_root: &Path, _show_hidden: bool) -> Result<Vec<VaultNode>, String> {
        Err(self.unimplemented_err("list_tree"))
    }

    fn read_text(&self, _vault_root: &Path, _rel_path: &str) -> Result<String, String> {
        Err(self.unimplemented_err("read_text"))
    }

    fn read_binary(&self, _vault_root: &Path, _rel_path: &str) -> Result<Vec<u8>, String> {
        Err(self.unimplemented_err("read_binary"))
    }

    fn stat(&self, _vault_root: &Path, _rel_path: &str) -> Result<FileMeta, String> {
        Err(self.unimplemented_err("stat"))
    }

    fn write_text(&self, _vault_root: &Path, _rel_path: &str, _content: &str) -> Result<(), String> {
        Err(self.unimplemented_err("write_text"))
    }

    fn write_binary(&self, _vault_root: &Path, _rel_path: &str, _bytes: &[u8]) -> Result<(), String> {
        Err(self.unimplemented_err("write_binary"))
    }

    fn ensure_dir(&self, _vault_root: &Path, _rel_path: &str) -> Result<(), String> {
        Err(self.unimplemented_err("ensure_dir"))
    }

    fn create_entry(
        &self,
        _vault_root: &Path,
        _rel_path: &str,
        _is_dir: bool,
        _initial_content: &str,
    ) -> Result<(), String> {
        Err(self.unimplemented_err("create_entry"))
    }

    fn rename_entry(
        &self,
        _vault_root: &Path,
        _old_path: &str,
        _new_name: &str,
    ) -> Result<String, String> {
        Err(self.unimplemented_err("rename_entry"))
    }

    fn move_entry(
        &self,
        _vault_root: &Path,
        _src_path: &str,
        _dest_dir: &str,
    ) -> Result<String, String> {
        Err(self.unimplemented_err("move_entry"))
    }

    fn delete_entry(&self, _vault_root: &Path, _rel_path: &str) -> Result<(), String> {
        Err(self.unimplemented_err("delete_entry"))
    }

    fn exists(&self, _vault_root: &Path, _rel_path: &str) -> Result<bool, String> {
        Err(self.unimplemented_err("exists"))
    }

    fn list_dir_entries(
        &self,
        _vault_root: &Path,
        _rel_path: &str,
    ) -> Result<Vec<DirEntryItem>, String> {
        Err(self.unimplemented_err("list_dir_entries"))
    }
}
