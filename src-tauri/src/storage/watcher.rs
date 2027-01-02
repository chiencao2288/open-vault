//! Filesystem change watcher for authorized Open Vault directories.
//!
//! On desktop targets (`#[cfg(not(any(target_os = "android", target_os = "ios")))]`),
//! monitors each authorized vault root recursively using the `notify` crate and emits
//! Tauri `"vault:fs-change"` events with `{ vaultRoot, kind, paths }` payloads while
//! filtering out noisy `.git/` internal traffic and read-only access events.
//!
//! On mobile targets (`android`, `ios`), compiles as a zero-overhead no-op stub.

use serde::Serialize;
use std::path::PathBuf;
use tauri::AppHandle;

/// Payload emitted on the `"vault:fs-change"` Tauri event channel when files change on disk.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultFsChangeEvent {
    /// Canonicalized vault root path where the change occurred.
    pub vault_root: String,
    /// Normalized event kind: `"create"`, `"modify"`, `"remove"`, `"rename"`, or `"other"`.
    pub kind: String,
    /// Vault-relative forward-slash paths affected by this event.
    pub paths: Vec<String>,
}

/// Returns `true` if a path lies inside a `.git` directory and should be ignored.
///
/// # Arguments
/// * `path` - Absolute or vault-relative filesystem path.
///
/// # Returns
/// `true` if any path component equals `.git`.
#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
pub(crate) fn is_ignored_watch_path(path: &std::path::Path) -> bool {
    path.components()
        .any(|c| matches!(c, std::path::Component::Normal(seg) if seg == ".git"))
}

/// Converts a list of absolute filesystem event paths into deduplicated vault-relative strings,
/// filtering out `.git/` internals and paths outside `canonical_root`.
///
/// # Arguments
/// * `canonical_root` - Canonical root path of the watched vault.
/// * `raw_paths` - Event paths reported by the OS watcher.
///
/// # Returns
/// Normalized vault-relative forward-slash paths to include in [`VaultFsChangeEvent`].
#[cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]
pub(crate) fn filter_relative_paths(
    canonical_root: &std::path::Path,
    raw_paths: &[PathBuf],
) -> Vec<String> {
    let mut out = Vec::new();
    for p in raw_paths {
        let rel = match p.strip_prefix(canonical_root) {
            Ok(r) => r,
            Err(_) => continue,
        };
        if rel.as_os_str().is_empty() || is_ignored_watch_path(rel) {
            continue;
        }
        let normalized = rel
            .components()
            .filter_map(|c| match c {
                std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("/");
        if !normalized.is_empty() && !out.contains(&normalized) {
            out.push(normalized);
        }
    }
    out
}

/// Owns a live OS filesystem watcher for a single authorized vault root.
///
/// Dropping this handle stops the underlying watcher cleanly.
pub struct VaultWatcherHandle {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    _watcher: notify::RecommendedWatcher,
}

/// Starts a recursive filesystem watcher on `canonical_root` that emits `"vault:fs-change"` events.
///
/// # Arguments
/// * `app` - Tauri application handle used to emit `"vault:fs-change"` events to the frontend.
/// * `canonical_root` - Canonicalized directory path of the authorized vault.
///
/// # Returns
/// `Ok(VaultWatcherHandle)` keeping the watcher active until dropped.
///
/// # Errors
/// Returns `Err` if initializing or attaching the OS watcher fails on desktop.
pub fn start_vault_watcher(
    app: AppHandle,
    canonical_root: PathBuf,
) -> Result<VaultWatcherHandle, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        use notify::event::ModifyKind;
        use notify::{Config, Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
        use tauri::Emitter;

        let root_for_cb = canonical_root.clone();
        let vault_root_str = canonical_root.to_string_lossy().to_string();

        let mut watcher = RecommendedWatcher::new(
            move |res: notify::Result<Event>| {
                let Ok(event) = res else {
                    return;
                };
                let kind = match event.kind {
                    EventKind::Access(_) => return,
                    EventKind::Create(_) => "create",
                    EventKind::Remove(_) => "remove",
                    EventKind::Modify(ModifyKind::Name(_)) => "rename",
                    EventKind::Modify(_) => "modify",
                    EventKind::Any | EventKind::Other => "other",
                };
                let paths = filter_relative_paths(&root_for_cb, &event.paths);
                if paths.is_empty() {
                    return;
                }
                let payload = VaultFsChangeEvent {
                    vault_root: vault_root_str.clone(),
                    kind: kind.to_string(),
                    paths,
                };
                let _ = app.emit("vault:fs-change", payload);
            },
            Config::default(),
        )
        .map_err(|e| format!("Failed creating filesystem watcher: {e}"))?;

        watcher
            .watch(&canonical_root, RecursiveMode::Recursive)
            .map_err(|e| {
                format!(
                    "Failed watching vault directory '{}': {e}",
                    canonical_root.display()
                )
            })?;

        Ok(VaultWatcherHandle { _watcher: watcher })
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, canonical_root);
        Ok(VaultWatcherHandle {})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn filters_git_internals_and_normalizes_paths() {
        let root = Path::new("/tmp/test-vault");
        let inputs = vec![
            PathBuf::from("/tmp/test-vault/.git/index.lock"),
            PathBuf::from("/tmp/test-vault/.git/objects/ab/1234"),
            PathBuf::from("/tmp/test-vault/notes/daily.md"),
            PathBuf::from("/tmp/test-vault/notes/daily.md"),
            PathBuf::from("/etc/passwd"),
        ];
        let filtered = filter_relative_paths(root, &inputs);
        assert_eq!(filtered, vec!["notes/daily.md"]);
    }
}
