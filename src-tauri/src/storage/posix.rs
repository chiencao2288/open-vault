//! POSIX / Desktop filesystem implementation of [`VaultStorageBackend`].
//!
//! Enforces strict vault-boundary containment on every operation via symlink-safe
//! canonicalization (`resolve_safe_path`), prevents vault-root deletion/renaming,
//! supports case-only renames across both case-sensitive and case-insensitive
//! filesystems, automatically migrates legacy `.vaultshell/` directories to `.openvault/`,
//! and initializes modular configuration files (`app.json`, `appearance.json`,
//! `plugins.json`, `shortcuts.json`) inside `.openvault/`.

use super::{DirEntryItem, FileMeta, VaultNode, VaultStorageBackend};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

/// Maximum directory recursion depth permitted when walking a vault tree.
const MAX_WALK_DEPTH: usize = 64;

/// Default `.openvault/app.json` written when bootstrapping a new Vault.
const DEFAULT_APP_CONFIG: &str = r#"{
  "language": "vi",
  "autoSave": true,
  "autoSaveDelayMs": 900,
  "confirmBeforeDelete": true,
  "toastDurationMs": 3600,
  "enableOsNotifications": false,
  "showHiddenFiles": false
}"#;

/// Default `.openvault/appearance.json` written when bootstrapping a new Vault.
const DEFAULT_APPEARANCE_CONFIG: &str = r#"{
  "baseMode": "dark",
  "activeThemeId": "default",
  "enabledSnippets": []
}"#;

/// Default `.openvault/plugins.json` written when bootstrapping a new Vault.
const DEFAULT_PLUGINS_CONFIG: &str = r#"{
  "builtins": {},
  "plugins": {}
}"#;

/// Default `.openvault/shortcuts.json` written when bootstrapping a new Vault.
const DEFAULT_SHORTCUTS_CONFIG: &str = "{}";

/// POSIX / local filesystem storage backend for desktop operating systems.
#[derive(Debug, Default, Clone, Copy)]
pub struct PosixVaultBackend;

/// Extracts a file's last-modified timestamp in milliseconds since the Unix epoch.
fn modified_ms(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Validates a single filename segment (used for renames and new vault names).
///
/// # Arguments
/// * `name` - Candidate single entry name (no path separators allowed).
///
/// # Returns
/// `Ok(trimmed)` if valid.
///
/// # Errors
/// Returns `Err` if `name` is empty, `.`, `..`, or contains path separators or NUL bytes.
pub(crate) fn validate_single_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.chars().any(|c| c.is_control())
    {
        return Err(format!("Invalid entry name: '{name}'"));
    }
    Ok(trimmed)
}

/// Checks whether a path segment targets the reserved `.openvault` or legacy `.vaultshell`
/// directory (case-insensitively and ignoring Windows trailing dots/spaces).
fn is_reserved_root_component(seg: &str) -> bool {
    let normalized = seg.trim().trim_end_matches(|c| c == '.' || c == ' ');
    normalized.eq_ignore_ascii_case(".openvault")
        || normalized.eq_ignore_ascii_case(".vaultshell")
}

/// Checks whether a resolved path inside `canonical_root` enters `.openvault` or `.vaultshell`.
fn enters_reserved_dir(canonical_root: &Path, resolved: &Path) -> bool {
    let Ok(rel) = resolved.strip_prefix(canonical_root) else {
        return false;
    };
    match rel.components().next() {
        Some(Component::Normal(first)) => is_reserved_root_component(&first.to_string_lossy()),
        _ => false,
    }
}

/// Checks whether a single segment looks like a Windows drive-letter prefix (e.g. `C:`).
fn is_windows_drive_prefix(seg: &str) -> bool {
    let bytes = seg.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

/// Normalizes a relative path and returns its clean forward-slash string components.
///
/// Rejects `..`, root prefixes, Windows drive prefixes, NUL bytes, and ASCII control characters.
fn parse_rel_components(rel_path: &str) -> Result<Vec<String>, String> {
    if rel_path.contains('\0') || rel_path.chars().any(|c| c.is_control()) {
        return Err("Path contains illegal control or NUL characters.".into());
    }
    let normalized = rel_path.replace('\\', "/");
    let mut parts = Vec::new();
    for comp in Path::new(&normalized).components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy().into_owned();
                if parts.is_empty() && is_windows_drive_prefix(&s) {
                    return Err(format!("Invalid relative vault path: '{rel_path}'"));
                }
                parts.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Invalid relative vault path: '{rel_path}'"));
            }
        }
    }
    Ok(parts)
}

/// Resolves `rel_path` strictly inside `canonical_root`, blocking path traversal, symlink escapes,
/// and cross-boundary symlink access into reserved `.openvault` / `.vaultshell` directories.
///
/// Security invariants:
/// 1. Rejects `..`, absolute roots, Windows drive prefixes, NUL bytes, and control characters.
/// 2. If `target` or any ancestor is a symlink (including dangling symlinks), verifies its canonical
///    destination lies inside `canonical_root` and rejects dangling symlinks.
/// 3. If `rel_path` does not explicitly target `.openvault` or `.vaultshell`, rejects any symlink
///    whose canonical destination enters `.openvault` or `.vaultshell`.
/// 4. For paths not yet created on disk, canonicalizes the deepest existing ancestor directory
///    and verifies `canonical_ancestor.starts_with(canonical_root)` before re-attaching the
///    remaining non-existent segments.
///
/// # Arguments
/// * `canonical_root` - Already-canonicalized root directory of an authorized vault.
/// * `rel_path` - Vault-relative path to resolve.
///
/// # Returns
/// `Ok(PathBuf)` guaranteed to remain within `canonical_root`.
///
/// # Errors
/// Returns `Err` if `rel_path` is malformed, escapes `canonical_root` via symlinks,
/// attempts to cross into `.openvault`/`.vaultshell` via symlinks, or canonicalization fails.
pub fn resolve_safe_path(canonical_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    if !canonical_root.is_dir() {
        return Err("Authorized vault directory no longer exists.".into());
    }
    let parts = parse_rel_components(rel_path)?;
    if parts.is_empty() {
        return Ok(canonical_root.to_path_buf());
    }
    let explicitly_reserved = is_reserved_root_component(&parts[0]);

    let mut current = canonical_root.to_path_buf();
    for (idx, seg) in parts.iter().enumerate() {
        current.push(seg);
        if let Ok(sym_meta) = fs::symlink_metadata(&current) {
            if sym_meta.file_type().is_symlink() {
                let resolved = fs::canonicalize(&current).map_err(|_| {
                    format!("Dangling or unreadable symlink rejected inside vault: '{rel_path}'")
                })?;
                if !resolved.starts_with(canonical_root) {
                    return Err(format!(
                        "Symlink escapes authorized vault boundary: '{rel_path}'"
                    ));
                }
                if !explicitly_reserved && enters_reserved_dir(canonical_root, &resolved) {
                    return Err(format!(
                        "Symlink cannot cross into reserved '.openvault' directory: '{rel_path}'"
                    ));
                }
                current = resolved;
            } else if idx + 1 == parts.len() {
                // Final existing entry: canonicalize and confirm containment.
                let resolved = fs::canonicalize(&current).map_err(|e| e.to_string())?;
                if !resolved.starts_with(canonical_root) {
                    return Err(format!(
                        "Path resolves outside authorized vault boundary: '{rel_path}'"
                    ));
                }
                if !explicitly_reserved && enters_reserved_dir(canonical_root, &resolved) {
                    return Err(format!(
                        "Path cannot cross into reserved '.openvault' directory: '{rel_path}'"
                    ));
                }
                return Ok(resolved);
            }
        } else {
            // `current` does not exist yet: canonicalize its existing parent ancestor and append tail.
            let existing_ancestor = current
                .parent()
                .ok_or_else(|| "Invalid path ancestor.".to_string())?;
            let canonical_ancestor = fs::canonicalize(existing_ancestor).map_err(|e| {
                format!("Failed canonicalizing parent directory for '{rel_path}': {e}")
            })?;
            if !canonical_ancestor.starts_with(canonical_root) {
                return Err(format!(
                    "Ancestor directory escapes authorized vault boundary: '{rel_path}'"
                ));
            }
            if !explicitly_reserved && enters_reserved_dir(canonical_root, &canonical_ancestor) {
                return Err(format!(
                    "Ancestor directory cannot cross into reserved '.openvault' directory: '{rel_path}'"
                ));
            }
            let mut result = canonical_ancestor;
            for tail_seg in &parts[idx..] {
                result.push(tail_seg);
            }
            return Ok(result);
        }
    }

    let resolved = fs::canonicalize(&current).map_err(|e| e.to_string())?;
    if !resolved.starts_with(canonical_root) {
        return Err(format!(
            "Path resolves outside authorized vault boundary: '{rel_path}'"
        ));
    }
    if !explicitly_reserved && enters_reserved_dir(canonical_root, &resolved) {
        return Err(format!(
            "Path cannot cross into reserved '.openvault' directory: '{rel_path}'"
        ));
    }
    Ok(resolved)
}

/// Recursively walks a vault directory while skipping symlinks that escape `canonical_root`,
/// symlinks targeting reserved directories from outside, and cyclic directory symlinks.
fn walk_tree(
    canonical_root: &Path,
    dir: &Path,
    prefix: &str,
    show_hidden: bool,
    visited_dirs: &mut HashSet<PathBuf>,
    depth: usize,
) -> Result<Vec<VaultNode>, String> {
    if depth >= MAX_WALK_DEPTH {
        return Ok(Vec::new());
    }
    let in_reserved_dir = enters_reserved_dir(canonical_root, dir);
    let mut nodes = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !show_hidden && name.starts_with('.') {
            continue;
        }
        let entry_path = entry.path();
        let mut is_symlink = false;
        let mut canonical_target: Option<PathBuf> = None;
        if let Ok(sym_meta) = fs::symlink_metadata(&entry_path) {
            if sym_meta.file_type().is_symlink() {
                is_symlink = true;
                match fs::canonicalize(&entry_path) {
                    Ok(target) if target.starts_with(canonical_root) => {
                        if !in_reserved_dir && enters_reserved_dir(canonical_root, &target) {
                            continue;
                        }
                        canonical_target = Some(target);
                    }
                    _ => continue, // Never expose symlinks pointing outside the vault.
                }
            }
        }
        let path_rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.is_dir() {
            let canonical_dir = match canonical_target.or_else(|| fs::canonicalize(&entry_path).ok())
            {
                Some(c) if c.starts_with(canonical_root) => c,
                _ => continue,
            };
            if is_symlink && visited_dirs.contains(&canonical_dir) {
                continue;
            }
            if !visited_dirs.insert(canonical_dir.clone()) {
                continue;
            }
            let children = walk_tree(
                canonical_root,
                &entry_path,
                &path_rel,
                show_hidden,
                visited_dirs,
                depth + 1,
            )?;
            visited_dirs.remove(&canonical_dir);
            nodes.push(VaultNode {
                name,
                path: path_rel,
                kind: "directory".into(),
                size: None,
                last_modified: None,
                children: Some(children),
            });
        } else {
            nodes.push(VaultNode {
                name,
                path: path_rel,
                kind: "file".into(),
                size: Some(meta.len()),
                last_modified: Some(modified_ms(&meta)),
                children: None,
            });
        }
    }
    nodes.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
        ("directory", "file") => std::cmp::Ordering::Less,
        ("file", "directory") => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    Ok(nodes)
}

impl VaultStorageBackend for PosixVaultBackend {
    fn init_vault_shell_dir(&self, vault_root: &Path) -> Result<(), String> {
        let shell_dir = resolve_safe_path(vault_root, ".openvault")?;
        let legacy_dir = resolve_safe_path(vault_root, ".vaultshell")?;
        if !shell_dir.exists() && legacy_dir.is_dir() {
            fs::rename(&legacy_dir, &shell_dir).map_err(|e| {
                format!("Failed migrating legacy .vaultshell directory to .openvault: {e}")
            })?;
        }

        for sub in ["themes", "snippets", "plugins", "builtins"] {
            let sub_path = resolve_safe_path(vault_root, &format!(".openvault/{sub}"))?;
            fs::create_dir_all(sub_path).map_err(|e| e.to_string())?;
        }

        // When legacy monolithic `config.json` is present, let the frontend storage service
        // migrate its real settings into the 4 modular files instead of writing defaults first.
        let legacy_config = resolve_safe_path(vault_root, ".openvault/config.json")?;
        if !legacy_config.exists() {
            for (name, content) in [
                ("app.json", DEFAULT_APP_CONFIG),
                ("appearance.json", DEFAULT_APPEARANCE_CONFIG),
                ("plugins.json", DEFAULT_PLUGINS_CONFIG),
                ("shortcuts.json", DEFAULT_SHORTCUTS_CONFIG),
            ] {
                let path = resolve_safe_path(vault_root, &format!(".openvault/{name}"))?;
                if !path.exists() {
                    fs::write(path, content).map_err(|e| e.to_string())?;
                }
            }
        }
        Ok(())
    }

    fn list_tree(&self, vault_root: &Path, show_hidden: bool) -> Result<Vec<VaultNode>, String> {
        let root = resolve_safe_path(vault_root, "")?;
        let mut visited = HashSet::new();
        visited.insert(root.clone());
        walk_tree(vault_root, &root, "", show_hidden, &mut visited, 0)
    }

    fn read_text(&self, vault_root: &Path, rel_path: &str) -> Result<String, String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        fs::read_to_string(target).map_err(|e| e.to_string())
    }

    fn read_binary(&self, vault_root: &Path, rel_path: &str) -> Result<Vec<u8>, String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        fs::read(target).map_err(|e| e.to_string())
    }

    fn stat(&self, vault_root: &Path, rel_path: &str) -> Result<FileMeta, String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        let meta = fs::metadata(target).map_err(|e| e.to_string())?;
        Ok(FileMeta {
            size: meta.len(),
            last_modified: modified_ms(&meta),
        })
    }

    fn write_text(&self, vault_root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        if target == vault_root {
            return Err("Cannot write text directly to the vault root directory.".into());
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        // Re-validate after creating parent directories to minimize TOCTOU symlink windows.
        let verified = resolve_safe_path(vault_root, rel_path)?;
        fs::write(verified, content).map_err(|e| e.to_string())
    }

    fn write_binary(&self, vault_root: &Path, rel_path: &str, bytes: &[u8]) -> Result<(), String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        if target == vault_root {
            return Err("Cannot write binary data directly to the vault root directory.".into());
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        // Re-validate after creating parent directories to minimize TOCTOU symlink windows.
        let verified = resolve_safe_path(vault_root, rel_path)?;
        fs::write(verified, bytes).map_err(|e| e.to_string())
    }

    fn ensure_dir(&self, vault_root: &Path, rel_path: &str) -> Result<(), String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        if target.exists() && !target.is_dir() {
            return Err(format!(
                "Path '{rel_path}' already exists and is not a directory."
            ));
        }
        fs::create_dir_all(target).map_err(|e| e.to_string())
    }

    fn create_entry(
        &self,
        vault_root: &Path,
        rel_path: &str,
        is_dir: bool,
        initial_content: &str,
    ) -> Result<(), String> {
        let parts = parse_rel_components(rel_path)?;
        if parts.is_empty() {
            return Err("Cannot create an entry at the vault root path.".into());
        }
        let target = resolve_safe_path(vault_root, rel_path)?;
        if target.exists() {
            return Err(format!("Entry '{rel_path}' already exists."));
        }
        if is_dir {
            fs::create_dir_all(target).map_err(|e| e.to_string())
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::write(target, initial_content).map_err(|e| e.to_string())
        }
    }

    fn rename_entry(
        &self,
        vault_root: &Path,
        old_path: &str,
        new_name: &str,
    ) -> Result<String, String> {
        let old_parts = parse_rel_components(old_path)?;
        if old_parts.is_empty() {
            return Err("Cannot rename the vault root directory.".into());
        }
        let clean_new_name = validate_single_name(new_name)?;
        let old_name = old_parts.last().unwrap();

        let parent_rel = if old_parts.len() > 1 {
            old_parts[..old_parts.len() - 1].join("/")
        } else {
            String::new()
        };
        let new_rel = if parent_rel.is_empty() {
            clean_new_name.to_string()
        } else {
            format!("{parent_rel}/{clean_new_name}")
        };

        if old_name == clean_new_name {
            return Ok(new_rel);
        }

        let src = resolve_safe_path(vault_root, old_path)?;
        if !src.exists() {
            return Err(format!("Source entry '{old_path}' does not exist."));
        }
        let dst = resolve_safe_path(vault_root, &new_rel)?;

        let case_only = old_name.eq_ignore_ascii_case(clean_new_name);
        if dst.exists() {
            // Allow case-only rename on case-insensitive filesystems (macOS APFS, Windows NTFS)
            // when `src` and `dst` resolve to the same canonical filesystem entry.
            let same_entry = case_only
                && fs::canonicalize(&src).ok() == fs::canonicalize(&dst).ok();
            if !same_entry {
                return Err(format!("Target '{new_rel}' already exists."));
            }
            // Perform a two-step rename through a temporary sibling name for case-insensitive FS reliability.
            let parent_dir = src
                .parent()
                .ok_or_else(|| "Invalid source parent directory.".to_string())?;
            let tmp_name = format!(
                ".ov-case-rename-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0)
            );
            let tmp_path = parent_dir.join(tmp_name);
            fs::rename(&src, &tmp_path).map_err(|e| e.to_string())?;
            if let Err(err) = fs::rename(&tmp_path, &dst) {
                let _ = fs::rename(&tmp_path, &src);
                return Err(err.to_string());
            }
            return Ok(new_rel);
        }

        fs::rename(src, dst).map_err(|e| e.to_string())?;
        Ok(new_rel)
    }

    fn move_entry(
        &self,
        vault_root: &Path,
        src_path: &str,
        dest_dir: &str,
    ) -> Result<String, String> {
        let src_parts = parse_rel_components(src_path)?;
        if src_parts.is_empty() {
            return Err("Cannot move the vault root directory.".into());
        }
        let dest_parts = parse_rel_components(dest_dir)?;

        let file_name = src_parts.last().unwrap().clone();
        let dest_rel = if dest_parts.is_empty() {
            file_name
        } else {
            format!("{}/{file_name}", dest_parts.join("/"))
        };

        let src = resolve_safe_path(vault_root, src_path)?;
        if !src.exists() {
            return Err(format!("Source entry '{src_path}' does not exist."));
        }
        let dest_parent = resolve_safe_path(vault_root, dest_dir)?;
        if dest_parent.exists() && !dest_parent.is_dir() {
            return Err(format!("Destination '{dest_dir}' is not a directory."));
        }
        let dst = resolve_safe_path(vault_root, &dest_rel)?;

        if src == dst {
            return Ok(dest_rel);
        }
        if src.is_dir() && (dest_parent == src || dest_parent.starts_with(&src)) {
            return Err("Cannot move a directory into itself or one of its subdirectories.".into());
        }
        if dst.exists() {
            return Err(format!("Destination '{dest_rel}' already exists."));
        }

        fs::create_dir_all(&dest_parent).map_err(|e| e.to_string())?;
        fs::rename(&src, &dst).map_err(|e| e.to_string())?;
        Ok(dest_rel)
    }

    fn delete_entry(&self, vault_root: &Path, rel_path: &str) -> Result<(), String> {
        let parts = parse_rel_components(rel_path)?;
        if parts.is_empty() {
            return Err("Refusing to delete the vault root directory.".into());
        }
        let parent_rel = if parts.len() > 1 {
            parts[..parts.len() - 1].join("/")
        } else {
            String::new()
        };
        let parent_dir = resolve_safe_path(vault_root, &parent_rel)?;
        let leaf_path = parent_dir.join(parts.last().unwrap());
        if let Ok(sym_meta) = fs::symlink_metadata(&leaf_path) {
            if sym_meta.file_type().is_symlink() {
                // Remove the symlink itself rather than following it and deleting its target.
                return fs::remove_file(&leaf_path).map_err(|e| e.to_string());
            }
        }

        let target = resolve_safe_path(vault_root, rel_path)?;
        if target == vault_root {
            return Err("Refusing to delete the vault root directory.".into());
        }
        if !target.exists() {
            return Err(format!("Entry '{rel_path}' does not exist."));
        }
        if target.is_dir() {
            fs::remove_dir_all(target).map_err(|e| e.to_string())
        } else {
            fs::remove_file(target).map_err(|e| e.to_string())
        }
    }

    fn exists(&self, vault_root: &Path, rel_path: &str) -> Result<bool, String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        Ok(target.exists())
    }

    fn list_dir_entries(
        &self,
        vault_root: &Path,
        rel_path: &str,
    ) -> Result<Vec<DirEntryItem>, String> {
        let target = resolve_safe_path(vault_root, rel_path)?;
        if !target.exists() {
            return Ok(Vec::new());
        }
        let in_reserved_dir = enters_reserved_dir(vault_root, &target);
        let mut items = Vec::new();
        for entry in fs::read_dir(target).map_err(|e| e.to_string())?.flatten() {
            let entry_path = entry.path();
            if let Ok(sym_meta) = fs::symlink_metadata(&entry_path) {
                if sym_meta.file_type().is_symlink() {
                    match fs::canonicalize(&entry_path) {
                        Ok(t) if t.starts_with(vault_root) => {
                            if !in_reserved_dir && enters_reserved_dir(vault_root, &t) {
                                continue;
                            }
                        }
                        _ => continue,
                    }
                }
            }
            let kind = if entry_path.is_dir() {
                "directory"
            } else {
                "file"
            };
            items.push(DirEntryItem {
                name: entry.file_name().to_string_lossy().to_string(),
                kind: kind.into(),
            });
        }
        items.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(items)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(1);

    fn temp_vault_dir(label: &str) -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "open-vault-test-{label}-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp vault dir");
        fs::canonicalize(&dir).expect("canonicalize temp vault dir")
    }

    #[test]
    fn blocks_path_traversal_and_root_deletion() {
        let root = temp_vault_dir("traversal");
        let backend = PosixVaultBackend;

        assert!(resolve_safe_path(&root, "../escape.md").is_err());
        assert!(resolve_safe_path(&root, "/etc/passwd").is_err());
        assert!(resolve_safe_path(&root, "C:\\Windows\\win.ini").is_err());
        assert!(resolve_safe_path(&root, "C:/Windows/win.ini").is_err());
        assert!(resolve_safe_path(&root, "notes/bad\0name.md").is_err());
        assert!(resolve_safe_path(&root, "notes/bad\nname.md").is_err());
        assert!(validate_single_name("bad\nname").is_err());
        assert!(backend.delete_entry(&root, "").is_err());
        assert!(backend.delete_entry(&root, ".").is_err());
        assert!(backend.delete_entry(&root, "./").is_err());
        assert!(root.exists(), "vault root must remain intact");

        let _ = fs::remove_dir_all(&root);
    }

    #[cfg(unix)]
    #[test]
    fn blocks_in_vault_symlink_into_reserved_openvault_and_symlink_cycles() {
        use std::os::unix::fs::symlink;

        let root = temp_vault_dir("symlink-reserved-cycle");
        let backend = PosixVaultBackend;
        backend.init_vault_shell_dir(&root).unwrap();

        fs::create_dir_all(root.join("notes")).unwrap();
        // Symlink inside notes/ pointing to .openvault/app.json
        symlink(root.join(".openvault/app.json"), root.join("notes/leak.md")).unwrap();
        // Symlink inside notes/ pointing to .openvault directory itself
        symlink(root.join(".openvault"), root.join("notes/cfg-dir")).unwrap();
        // Cyclic symlink pointing back to vault root
        symlink(&root, root.join("notes/loop")).unwrap();

        assert!(
            resolve_safe_path(&root, "notes/leak.md").is_err(),
            "non-reserved path symlink into .openvault must be rejected"
        );
        assert!(
            resolve_safe_path(&root, "notes/cfg-dir/plugins.json").is_err(),
            "non-reserved directory symlink into .openvault must be rejected"
        );
        assert!(
            resolve_safe_path(&root, ".openvault/app.json").is_ok(),
            "direct host access to .openvault/app.json must remain permitted"
        );

        // Cyclic symlink must not infinite-loop or crash list_tree
        let tree = backend.list_tree(&root, true).unwrap();
        assert!(!tree.is_empty());

        // Deleting a symlink to a legitimate file removes only the symlink, preserving target
        fs::write(root.join("notes/real.md"), "keep me").unwrap();
        symlink(root.join("notes/real.md"), root.join("notes/alias.md")).unwrap();
        backend.delete_entry(&root, "notes/alias.md").unwrap();
        assert!(!root.join("notes/alias.md").exists());
        assert_eq!(
            fs::read_to_string(root.join("notes/real.md")).unwrap(),
            "keep me"
        );

        // Escaping symlink at .openvault/themes must be rejected by init_vault_shell_dir
        let outside = temp_vault_dir("symlink-init-outside");
        let poison_root = temp_vault_dir("symlink-init-vault");
        fs::create_dir_all(poison_root.join(".openvault")).unwrap();
        symlink(&outside, poison_root.join(".openvault/themes")).unwrap();
        assert!(backend.init_vault_shell_dir(&poison_root).is_err());

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&poison_root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_outside_vault() {
        use std::os::unix::fs::symlink;

        let root = temp_vault_dir("symlink-vault");
        let outside = temp_vault_dir("symlink-outside");
        fs::write(outside.join("secret.txt"), "top-secret").unwrap();

        let escape_link = root.join("escape");
        symlink(&outside, &escape_link).unwrap();

        assert!(
            resolve_safe_path(&root, "escape/secret.txt").is_err(),
            "reading through symlink escaping vault must be rejected"
        );
        assert!(
            resolve_safe_path(&root, "escape/new-file.md").is_err(),
            "creating file through symlink escaping vault must be rejected"
        );

        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn supports_modular_openvault_init_migration_case_rename_move_and_ensure_dir() {
        let root = temp_vault_dir("ops");
        let backend = PosixVaultBackend;

        backend.init_vault_shell_dir(&root).unwrap();
        let app_cfg: serde_json::Value =
            serde_json::from_str(&backend.read_text(&root, ".openvault/app.json").unwrap())
                .unwrap();
        assert_eq!(app_cfg["autoSave"], true);
        let appearance_cfg: serde_json::Value =
            serde_json::from_str(&backend.read_text(&root, ".openvault/appearance.json").unwrap())
                .unwrap();
        assert_eq!(appearance_cfg["activeThemeId"], "default");
        assert!(root.join(".openvault/plugins.json").exists());
        assert!(root.join(".openvault/shortcuts.json").exists());
        assert!(root.join(".openvault/builtins").is_dir());

        // Legacy `.vaultshell/` directory migrates automatically to `.openvault/`
        let legacy_root = temp_vault_dir("legacy-migrate");
        fs::create_dir_all(legacy_root.join(".vaultshell/plugins")).unwrap();
        fs::write(
            legacy_root.join(".vaultshell/config.json"),
            r#"{"version":3,"appearance":{"baseMode":"light"}}"#,
        )
        .unwrap();
        backend.init_vault_shell_dir(&legacy_root).unwrap();
        assert!(!legacy_root.join(".vaultshell").exists());
        assert!(legacy_root.join(".openvault/config.json").exists());
        assert!(!legacy_root.join(".openvault/app.json").exists());
        let _ = fs::remove_dir_all(&legacy_root);

        backend.ensure_dir(&root, "projects/2026").unwrap();
        backend.ensure_dir(&root, "projects/2026").unwrap(); // idempotent

        backend
            .create_entry(&root, "readme.md", false, "# Hello")
            .unwrap();
        let renamed = backend
            .rename_entry(&root, "readme.md", "README.md")
            .unwrap();
        assert_eq!(renamed, "README.md");
        assert_eq!(backend.read_text(&root, "README.md").unwrap(), "# Hello");

        let moved = backend
            .move_entry(&root, "README.md", "projects/2026")
            .unwrap();
        assert_eq!(moved, "projects/2026/README.md");
        assert_eq!(
            backend.read_text(&root, "projects/2026/README.md").unwrap(),
            "# Hello"
        );

        // Moving a directory into itself must fail.
        assert!(backend
            .move_entry(&root, "projects", "projects/2026")
            .is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
