//! Application-level Encrypted Keystore (`keystore.vault`) with per-plugin AEAD isolation.
//!
//! Secrets are stored outside any note Vault inside the OS user configuration directory
//! (`~/.config/openvault/keystore.vault`, `0600` permissions on Unix).
//!
//! Supports two transparent wrapping modes:
//! - **Automatic Device Mode (default)**: Auto-unlocks on startup using a `0600` local device
//!   key so users are never prompted for a password until they opt in.
//! - **Master Password Mode**: Wraps the 256-bit `MasterKey` using Argon2id + AES-256-GCM;
//!   when locked, the `MasterKey` is zeroized from Rust RAM until [`keystore_unlock`] is called.

pub mod crypto;
pub mod device_key;

use crypto::{
    decrypt_secret, encrypt_secret, unwrap_master_key_with_device,
    unwrap_master_key_with_password, wrap_master_key_with_device, wrap_master_key_with_password,
    EncryptedEntry, MasterKey, WrapMode, WrappedKeyEnvelope,
};
use device_key::{load_or_create_device_key, write_private_atomic};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;
use zeroize::Zeroizing;

/// Maximum permitted plaintext size for a single keystore secret value (1 MiB).
const MAX_SECRET_VALUE_BYTES: usize = 1024 * 1024;
/// Number of consecutive wrong Master Password attempts allowed before backoff begins.
const UNLOCK_BACKOFF_THRESHOLD: u32 = 3;
/// Maximum exponential backoff window in seconds after repeated failed unlocks.
const UNLOCK_BACKOFF_MAX_SECS: u64 = 60;

/// Serialized on-disk layout of `keystore.vault`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeystoreFile {
    version: u32,
    wrap: WrappedKeyEnvelope,
    #[serde(default)]
    entries: BTreeMap<String, BTreeMap<String, EncryptedEntry>>,
}

/// Public keystore status snapshot exposed to the frontend over Tauri IPC.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeystoreStatus {
    /// Whether `keystore.vault` has been initialized on disk.
    pub initialized: bool,
    /// Whether the 256-bit `MasterKey` is currently unlocked in Rust RAM.
    pub unlocked: bool,
    /// Whether the keystore requires a user Master Password (`true`) or uses Device Mode (`false`).
    pub has_master_password: bool,
    /// Absolute filesystem path to `keystore.vault`.
    pub storage_path: String,
}

/// Internal mutable keystore state guarded by a mutex.
struct KeystoreInner {
    storage_path: PathBuf,
    file: Option<KeystoreFile>,
    master_key: Option<MasterKey>,
    failed_unlock_attempts: u32,
    locked_until: Option<Instant>,
}

/// Managed Tauri state encapsulating the encrypted application keystore.
pub struct KeystoreState {
    inner: Arc<Mutex<KeystoreInner>>,
}

impl Default for KeystoreState {
    fn default() -> Self {
        Self::new()
    }
}

/// Resolves the OS user configuration directory for Open Vault's `keystore.vault`.
///
/// Always located outside any note Vault so synced note repositories never contain
/// encrypted credentials. Automatically migrates legacy `open-vault/` directories
/// to `openvault/` when present.
///
/// # Arguments
/// None.
///
/// # Returns
/// Absolute [`PathBuf`] pointing to `keystore.vault`.
pub fn keystore_file_path() -> PathBuf {
    if let Ok(custom) = std::env::var("OPEN_VAULT_KEYSTORE_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom).join("keystore.vault");
        }
    }

    let resolve_in = |base: PathBuf| -> PathBuf {
        let target_dir = base.join("openvault");
        let legacy_dir = base.join("open-vault");
        if !target_dir.exists() {
            if let Ok(meta) = fs::symlink_metadata(&legacy_dir) {
                if meta.file_type().is_dir() && !meta.file_type().is_symlink() {
                    let _ = fs::rename(&legacy_dir, &target_dir);
                }
            }
        }
        let target_file = target_dir.join("keystore.vault");
        let legacy_file = legacy_dir.join("keystore.vault");
        if !target_file.exists() {
            if let Ok(meta) = fs::symlink_metadata(&legacy_file) {
                if meta.file_type().is_file() && !meta.file_type().is_symlink() {
                    let _ = fs::create_dir_all(&target_dir);
                    let _ = fs::rename(&legacy_file, &target_file);
                }
            }
        }
        target_file
    };

    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            return resolve_in(PathBuf::from(appdata));
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return resolve_in(
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support"),
            );
        }
    }

    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return resolve_in(PathBuf::from(xdg));
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        return resolve_in(PathBuf::from(home).join(".config"));
    }

    std::env::temp_dir()
        .join("openvault-config")
        .join("keystore.vault")
}

impl KeystoreInner {
    /// Checks whether password unlock attempts are currently throttled due to consecutive failures.
    fn check_unlock_backoff(&self) -> Result<(), String> {
        if let Some(until) = self.locked_until {
            let now = Instant::now();
            if now < until {
                let wait_secs = until.duration_since(now).as_secs().max(1);
                return Err(format!(
                    "Too many failed master password attempts. Retry in {wait_secs}s."
                ));
            }
        }
        Ok(())
    }

    /// Records a failed Master Password attempt and applies exponential backoff after threshold.
    fn record_unlock_failure(&mut self) {
        self.failed_unlock_attempts = self.failed_unlock_attempts.saturating_add(1);
        if self.failed_unlock_attempts >= UNLOCK_BACKOFF_THRESHOLD {
            let exp = (self.failed_unlock_attempts - UNLOCK_BACKOFF_THRESHOLD).min(6);
            let secs = (1u64 << exp).min(UNLOCK_BACKOFF_MAX_SECS);
            self.locked_until = Some(Instant::now() + Duration::from_secs(secs));
        }
    }

    /// Clears failed-attempt throttling state after a successful authentication.
    fn reset_unlock_failures(&mut self) {
        self.failed_unlock_attempts = 0;
        self.locked_until = None;
    }

    /// Produces a [`KeystoreStatus`] snapshot from the current in-memory state.
    fn status(&self) -> KeystoreStatus {
        let initialized = self.file.is_some();
        let has_master_password = self
            .file
            .as_ref()
            .map(|f| f.wrap.mode == WrapMode::Password)
            .unwrap_or(false);
        KeystoreStatus {
            initialized,
            unlocked: self.master_key.is_some(),
            has_master_password,
            storage_path: self.storage_path.to_string_lossy().to_string(),
        }
    }

    /// Persists the current [`KeystoreFile`] atomically with `0600` permissions.
    fn save(&self) -> Result<(), String> {
        let file = self
            .file
            .as_ref()
            .ok_or_else(|| "Keystore is not initialized.".to_string())?;
        let serialized = serde_json::to_vec_pretty(file)
            .map_err(|e| format!("Failed serializing keystore.vault: {e}"))?;
        write_private_atomic(&self.storage_path, &serialized)
    }

    /// Ensures the keystore is initialized in Device Mode if no file exists yet.
    fn ensure_initialized(&mut self) -> Result<(), String> {
        if self.file.is_some() {
            return Ok(());
        }
        let dev_key = load_or_create_device_key()?;
        let mk = MasterKey::generate();
        let wrap = wrap_master_key_with_device(&mk, dev_key.as_bytes())?;
        let ks = KeystoreFile {
            version: 1,
            wrap,
            entries: BTreeMap::new(),
        };
        self.file = Some(ks);
        self.master_key = Some(mk);
        self.save()
    }
}

impl KeystoreState {
    /// Loads `keystore.vault` if present (auto-unlocking in Device Mode), or initializes a
    /// fresh Device Mode keystore seamlessly on first launch.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// An initialized [`KeystoreState`] managed by Tauri.
    pub fn new() -> Self {
        let storage_path = keystore_file_path();
        let mut inner = KeystoreInner {
            storage_path: storage_path.clone(),
            file: None,
            master_key: None,
            failed_unlock_attempts: 0,
            locked_until: None,
        };

        if let Ok(sym_meta) = fs::symlink_metadata(&storage_path) {
            if sym_meta.file_type().is_symlink() {
                eprintln!(
                    "[open-vault-keystore] warning: refusing to load symlinked keystore at {}",
                    storage_path.display()
                );
            } else {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if (sym_meta.permissions().mode() & 0o077) != 0 {
                        let _ = fs::set_permissions(&storage_path, fs::Permissions::from_mode(0o600));
                    }
                }
                match fs::read_to_string(&storage_path)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<KeystoreFile>(&raw).ok())
                {
                    Some(file) => {
                        if file.wrap.mode == WrapMode::Device {
                            if let Ok(dev_key) = load_or_create_device_key() {
                                if let Ok(mk) =
                                    unwrap_master_key_with_device(&file.wrap, dev_key.as_bytes())
                                {
                                    inner.master_key = Some(mk);
                                }
                            }
                        }
                        inner.file = Some(file);
                    }
                    None => {
                        eprintln!(
                            "[open-vault-keystore] warning: failed parsing existing {}",
                            storage_path.display()
                        );
                    }
                }
            }
        } else if let Err(err) = inner.ensure_initialized() {
            eprintln!("[open-vault-keystore] warning: initial device-mode setup deferred: {err}");
        }

        Self {
            inner: Arc::new(Mutex::new(inner)),
        }
    }
}

/// Returns the current initialization, lock, and wrapping-mode status of the keystore.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
///
/// # Returns
/// `Ok(KeystoreStatus)` describing the keystore's current state.
///
/// # Errors
/// Returns `Err` only if initial device-mode bootstrap fails.
#[tauri::command]
pub fn keystore_status(state: State<'_, KeystoreState>) -> Result<KeystoreStatus, String> {
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if guard.file.is_none() && !guard.storage_path.exists() {
        let _ = guard.ensure_initialized();
    }
    Ok(guard.status())
}

/// Unlocks the keystore in RAM using the user's Master Password (or local device key in Device Mode).
///
/// Runs Argon2id key derivation on a blocking worker thread so the UI thread stays responsive.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `master_password` - User-supplied Master Password (ignored in Device Mode).
///
/// # Returns
/// `Ok(KeystoreStatus)` with `unlocked = true` once unlocked.
///
/// # Errors
/// Returns `Err` if the keystore is corrupted, the password is wrong, or device-key unwrapping fails.
#[tauri::command]
pub async fn keystore_unlock(
    state: State<'_, KeystoreState>,
    master_password: String,
) -> Result<KeystoreStatus, String> {
    let inner = state.inner.clone();
    let password = Zeroizing::new(master_password);
    tauri::async_runtime::spawn_blocking(move || {
        let envelope = {
            let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
            if guard.file.is_none() {
                if guard.storage_path.exists() {
                    return Err("Keystore file exists on disk but could not be parsed.".into());
                }
                guard.ensure_initialized()?;
                return Ok(guard.status());
            }
            if guard.master_key.is_some() {
                return Ok(guard.status());
            }
            guard.check_unlock_backoff()?;
            guard.file.as_ref().unwrap().wrap.clone()
        };

        let unwrapped = match envelope.mode {
            WrapMode::Device => {
                let dev_key = load_or_create_device_key()?;
                unwrap_master_key_with_device(&envelope, dev_key.as_bytes())?
            }
            WrapMode::Password => match unwrap_master_key_with_password(&envelope, &password) {
                Ok(mk) => mk,
                Err(err) => {
                    let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
                    guard.record_unlock_failure();
                    return Err(err);
                }
            },
        };

        let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.reset_unlock_failures();
        guard.master_key = Some(unwrapped);
        Ok(guard.status())
    })
    .await
    .map_err(|e| format!("Keystore unlock task failed: {e}"))?
}

/// Locks the keystore by dropping and zeroizing the 256-bit `MasterKey` from Rust RAM.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
///
/// # Returns
/// `Ok(KeystoreStatus)` with `unlocked = false`.
///
/// # Errors
/// Never returns an error under normal operation.
#[tauri::command]
pub fn keystore_lock(state: State<'_, KeystoreState>) -> Result<KeystoreStatus, String> {
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    // Dropping `MasterKey` triggers `Zeroizing` to wipe the 32-byte key from memory.
    guard.master_key = None;
    Ok(guard.status())
}

/// Sets, rotates, or removes the keystore's Master Password by re-wrapping the `MasterKey`.
///
/// - If a Master Password is currently active, `current_password` MUST be supplied and verified.
/// - If `new_password` is `Some(pw)` with non-empty content, switches to (or rotates) Argon2id
///   Master Password Mode.
/// - If `new_password` is `None` or empty, switches back to Automatic Device Mode without
///   modifying or re-encrypting any stored plugin secrets.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `current_password` - Current Master Password when password mode is already active.
/// * `new_password` - New Master Password, or `None`/empty to return to Automatic Device Mode.
///
/// # Returns
/// `Ok(KeystoreStatus)` reflecting the updated wrapping mode and unlocked state.
///
/// # Errors
/// Returns `Err` if `current_password` verification fails, KDF/wrapping fails, or disk persistence fails.
#[tauri::command]
pub async fn keystore_set_master_password(
    state: State<'_, KeystoreState>,
    current_password: Option<String>,
    new_password: Option<String>,
) -> Result<KeystoreStatus, String> {
    let inner = state.inner.clone();
    let current_password = current_password.map(Zeroizing::new);
    let new_password = new_password.map(Zeroizing::new);
    tauri::async_runtime::spawn_blocking(move || {
        // Snapshot current envelope (and optional unlocked key in Device Mode) without holding lock across Argon2id.
        let (current_envelope, existing_device_mk) = {
            let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
            if guard.file.is_none() {
                if guard.storage_path.exists() {
                    return Err("Keystore file exists on disk but could not be parsed.".into());
                }
                guard.ensure_initialized()?;
            }
            guard.check_unlock_backoff()?;
            let env = guard.file.as_ref().unwrap().wrap.clone();
            let mk = if env.mode == WrapMode::Device {
                guard.master_key.as_ref().map(MasterKey::clone_key)
            } else {
                None
            };
            (env, mk)
        };

        // Always verify `current_password` cryptographically when currently in Password Mode.
        let master_key = match current_envelope.mode {
            WrapMode::Password => {
                let curr = current_password
                    .as_deref()
                    .map(String::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "Current master password is required.".to_string())?;
                match unwrap_master_key_with_password(&current_envelope, curr) {
                    Ok(mk) => mk,
                    Err(_) => {
                        let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
                        guard.record_unlock_failure();
                        return Err("Current master password is incorrect.".to_string());
                    }
                }
            }
            WrapMode::Device => {
                if let Some(mk) = existing_device_mk {
                    mk
                } else {
                    let dev_key = load_or_create_device_key()?;
                    unwrap_master_key_with_device(&current_envelope, dev_key.as_bytes())?
                }
            }
        };

        let normalized_new = new_password.filter(|s| !s.is_empty());
        let new_envelope = match normalized_new {
            Some(pw) => wrap_master_key_with_password(&master_key, &pw)?,
            None => {
                let dev_key = load_or_create_device_key()?;
                wrap_master_key_with_device(&master_key, dev_key.as_bytes())?
            }
        };

        let mut guard = inner.lock().unwrap_or_else(|e| e.into_inner());
        let file = guard
            .file
            .as_mut()
            .ok_or_else(|| "Keystore state disappeared unexpectedly.".to_string())?;
        file.wrap = new_envelope;
        guard.reset_unlock_failures();
        guard.master_key = Some(master_key);
        guard.save()?;
        Ok(guard.status())
    })
    .await
    .map_err(|e| format!("Keystore password update task failed: {e}"))?
}

/// Decrypts and returns a secret entry isolated to the specified `plugin_id`.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `plugin_id` - Host-verified identifier of the calling plugin.
/// * `key` - Logical name of the secret within the plugin's private scope.
///
/// # Returns
/// `Ok(Some(plaintext))` if the entry exists, or `Ok(None)` if not found.
///
/// # Errors
/// Returns `Err` if the keystore is locked, arguments are invalid, or AEAD tag verification fails.
#[tauri::command]
pub fn keystore_secret_get(
    state: State<'_, KeystoreState>,
    plugin_id: String,
    key: String,
) -> Result<Option<String>, String> {
    crypto::build_secret_aad(&plugin_id, &key)?;
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    let mk = guard
        .master_key
        .as_ref()
        .ok_or_else(|| "Keystore is locked. Unlock it before accessing secrets.".to_string())?;
    let Some(file) = guard.file.as_ref() else {
        return Ok(None);
    };
    let Some(entry) = file.entries.get(&plugin_id).and_then(|ns| ns.get(&key)) else {
        return Ok(None);
    };
    decrypt_secret(mk, &plugin_id, &key, entry).map(Some)
}

/// Encrypts and persists a secret value scoped exclusively to `plugin_id`.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `plugin_id` - Host-verified identifier of the calling plugin.
/// * `key` - Logical name of the secret within the plugin's private scope.
/// * `value` - Plaintext secret string to encrypt and store.
///
/// # Returns
/// `Ok(())` once the encrypted entry is atomically saved to `keystore.vault`.
///
/// # Errors
/// Returns `Err` if the keystore is locked, arguments are invalid, encryption fails, or disk write fails.
#[tauri::command]
pub fn keystore_secret_set(
    state: State<'_, KeystoreState>,
    plugin_id: String,
    key: String,
    value: String,
) -> Result<(), String> {
    let value = Zeroizing::new(value);
    if value.len() > MAX_SECRET_VALUE_BYTES {
        return Err(format!(
            "Secret value exceeds maximum permitted size ({MAX_SECRET_VALUE_BYTES} bytes)."
        ));
    }
    crypto::build_secret_aad(&plugin_id, &key)?;
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if guard.file.is_none() && !guard.storage_path.exists() {
        guard.ensure_initialized()?;
    }
    let encrypted = {
        let mk = guard
            .master_key
            .as_ref()
            .ok_or_else(|| "Keystore is locked. Unlock it before storing secrets.".to_string())?;
        encrypt_secret(mk, &plugin_id, &key, &value)?
    };
    let file = guard
        .file
        .as_mut()
        .ok_or_else(|| "Keystore is not initialized.".to_string())?;
    file.entries
        .entry(plugin_id)
        .or_default()
        .insert(key, encrypted);
    guard.save()
}

/// Deletes a secret entry from the specified `plugin_id`'s namespace.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `plugin_id` - Host-verified identifier of the calling plugin.
/// * `key` - Logical name of the secret to remove.
///
/// # Returns
/// `Ok(true)` if an existing entry was deleted, or `Ok(false)` if it did not exist.
///
/// # Errors
/// Returns `Err` if the keystore is locked, arguments are invalid, or persisting changes fails.
#[tauri::command]
pub fn keystore_secret_delete(
    state: State<'_, KeystoreState>,
    plugin_id: String,
    key: String,
) -> Result<bool, String> {
    crypto::build_secret_aad(&plugin_id, &key)?;
    let mut guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if guard.master_key.is_none() {
        return Err("Keystore is locked. Unlock it before deleting secrets.".into());
    }
    let removed = if let Some(file) = guard.file.as_mut() {
        let was_present = file
            .entries
            .get_mut(&plugin_id)
            .and_then(|ns| ns.remove(&key))
            .is_some();
        if file
            .entries
            .get(&plugin_id)
            .map(|ns| ns.is_empty())
            .unwrap_or(false)
        {
            file.entries.remove(&plugin_id);
        }
        was_present
    } else {
        false
    };

    if removed {
        guard.save()?;
    }
    Ok(removed)
}

/// Lists all secret key names stored under the specified `plugin_id`.
///
/// # Arguments
/// * `state` - Managed [`KeystoreState`].
/// * `plugin_id` - Host-verified identifier of the calling plugin.
///
/// # Returns
/// `Ok(keys)` containing a sorted list of secret key names (never returning secret values).
///
/// # Errors
/// Returns `Err` if the keystore is locked or `plugin_id` is invalid.
#[tauri::command]
pub fn keystore_secret_list(
    state: State<'_, KeystoreState>,
    plugin_id: String,
) -> Result<Vec<String>, String> {
    if plugin_id.trim().is_empty() || plugin_id.contains('\0') {
        return Err("Invalid plugin_id for keystore listing.".into());
    }
    let guard = state.inner.lock().unwrap_or_else(|e| e.into_inner());
    if guard.master_key.is_none() {
        return Err("Keystore is locked. Unlock it before listing secrets.".into());
    }
    let keys = guard
        .file
        .as_ref()
        .and_then(|f| f.entries.get(&plugin_id))
        .map(|ns| ns.keys().cloned().collect())
        .unwrap_or_default();
    Ok(keys)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    fn temp_ks_dir(label: &str) -> PathBuf {
        let n = TEST_SEQ.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "open-vault-ks-{label}-{}-{n}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn unlock_backoff_triggers_after_consecutive_failures_and_resets() {
        let mut inner = KeystoreInner {
            storage_path: PathBuf::from("/tmp/nonexistent-keystore.vault"),
            file: None,
            master_key: None,
            failed_unlock_attempts: 0,
            locked_until: None,
        };
        assert!(inner.check_unlock_backoff().is_ok());
        inner.record_unlock_failure();
        inner.record_unlock_failure();
        assert!(inner.check_unlock_backoff().is_ok());

        // 3rd consecutive failure triggers backoff
        inner.record_unlock_failure();
        assert!(inner.check_unlock_backoff().is_err());

        // Successful auth resets throttle
        inner.reset_unlock_failures();
        assert!(inner.check_unlock_backoff().is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn private_device_key_enforces_0600_and_rejects_symlinks() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let dir = temp_ks_dir("perms");
        let key_path = dir.join("sub").join(".device.key");
        let key1 = device_key::load_or_create_device_key_at(&key_path).unwrap();
        let key2 = device_key::load_or_create_device_key_at(&key_path).unwrap();
        assert_eq!(key1.as_bytes(), key2.as_bytes());

        let file_mode = fs::metadata(&key_path).unwrap().permissions().mode() & 0o777;
        let dir_mode = fs::metadata(key_path.parent().unwrap())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(file_mode, 0o600);
        assert_eq!(dir_mode, 0o700);

        let sym_path = dir.join("link.key");
        symlink(&key_path, &sym_path).unwrap();
        assert!(device_key::load_or_create_device_key_at(&sym_path).is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
