//! Local device wrapping key management for Automatic Device Mode.
//!
//! Stores a random 256-bit wrapping key in a separate user-private data directory
//! (`~/.local/share/openvault/.device.key` on Linux, `0600` file permissions and `0700`
//! directory permissions on Unix), kept physically separated from `keystore.vault`
//! (`~/.config/openvault/keystore.vault`).

use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use zeroize::Zeroizing;

/// 256-bit local device wrapping key zeroized automatically when dropped.
pub struct DeviceKey(Zeroizing<[u8; 32]>);

impl DeviceKey {
    /// Borrows the raw 32-byte device key.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Reference to the 32-byte key array.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }
}

/// Resolves the OS-appropriate path for the local `.device.key` file.
///
/// Stored in a separate user-private directory from `keystore.vault` so backing up
/// the config file alone does not expose the device wrapping key. Automatically
/// migrates legacy `open-vault/` data directories to `openvault/` when present.
///
/// # Arguments
/// None.
///
/// # Returns
/// Absolute [`PathBuf`] pointing to `.device.key`.
pub fn device_key_path() -> PathBuf {
    if let Ok(custom) = std::env::var("OPEN_VAULT_DEVICE_KEY_PATH") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }

    let resolve_in = |base: PathBuf, new_dir_name: &str, legacy_dir_name: &str| -> PathBuf {
        let target_dir = base.join(new_dir_name);
        let legacy_dir = base.join(legacy_dir_name);
        if !target_dir.exists() {
            if let Ok(meta) = fs::symlink_metadata(&legacy_dir) {
                if meta.file_type().is_dir() && !meta.file_type().is_symlink() {
                    let _ = fs::rename(&legacy_dir, &target_dir);
                }
            }
        }
        let target_file = target_dir.join(".device.key");
        let legacy_file = legacy_dir.join(".device.key");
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
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return resolve_in(PathBuf::from(local), "openvault", "open-vault");
        }
    }

    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            return resolve_in(
                PathBuf::from(home)
                    .join("Library")
                    .join("Application Support"),
                "openvault-device",
                "open-vault-device",
            );
        }
    }

    if let Ok(xdg_data) = std::env::var("XDG_DATA_HOME") {
        if !xdg_data.trim().is_empty() {
            return resolve_in(PathBuf::from(xdg_data), "openvault", "open-vault");
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        return resolve_in(
            PathBuf::from(home).join(".local").join("share"),
            "openvault",
            "open-vault",
        );
    }

    std::env::temp_dir()
        .join("openvault-device")
        .join(".device.key")
}

/// Writes sensitive bytes atomically to `path` with `0700` parent directory and `0600` file permissions on Unix.
///
/// # Arguments
/// * `path` - Destination file path.
/// * `content` - Sensitive bytes to persist.
///
/// # Returns
/// `Ok(())` once the file is flushed and atomically moved into place.
///
/// # Errors
/// Returns `Err` if creating directories, writing the temporary file, or renaming fails.
pub(crate) fn write_private_atomic(path: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating private directory '{}': {e}", parent.display()))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }
    }

    let mut rand_suffix = [0u8; 8];
    OsRng.fill_bytes(&mut rand_suffix);
    let hex_suffix: String = rand_suffix.iter().map(|b| format!("{b:02x}")).collect();
    let tmp_name = format!(
        ".{}.tmp.{}.{hex_suffix}",
        path.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("secret"),
        std::process::id()
    );
    let tmp_path = path.with_file_name(tmp_name);

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp_path)
            .map_err(|e| format!("Failed creating temp private file: {e}"))?;
        file.write_all(content)
            .map_err(|e| format!("Failed writing temp private file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed syncing temp private file: {e}"))?;
    }

    #[cfg(not(unix))]
    {
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp_path)
            .map_err(|e| format!("Failed creating temp private file: {e}"))?;
        file.write_all(content)
            .map_err(|e| format!("Failed writing temp private file: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Failed syncing temp private file: {e}"))?;
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Failed committing private file '{}': {e}", path.display())
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }

    Ok(())
}

/// Loads the existing 256-bit local [`DeviceKey`] from disk or generates and persists a new one.
///
/// # Arguments
/// None.
///
/// # Returns
/// `Ok(DeviceKey)` ready to wrap or unwrap the keystore's [`MasterKey`](crate::keystore::crypto::MasterKey).
///
/// # Errors
/// Returns `Err` if reading, decoding, or persisting `.device.key` fails.
pub fn load_or_create_device_key() -> Result<DeviceKey, String> {
    load_or_create_device_key_at(&device_key_path())
}

/// Loads or creates a 256-bit [`DeviceKey`] at an explicit file path.
///
/// # Arguments
/// * `path` - Absolute path to the `.device.key` file.
///
/// # Returns
/// `Ok(DeviceKey)` loaded from or newly generated at `path`.
///
/// # Errors
/// Returns `Err` if the existing key file is corrupted or filesystem I/O fails.
pub(crate) fn load_or_create_device_key_at(path: &Path) -> Result<DeviceKey, String> {
    let b64 = base64::engine::general_purpose::STANDARD;
    if let Ok(sym_meta) = fs::symlink_metadata(path) {
        if sym_meta.file_type().is_symlink() {
            return Err("Refusing to load device key through a symbolic link.".into());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = sym_meta.permissions().mode() & 0o777;
            if mode & 0o077 != 0 {
                let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
            }
        }
        let raw_text = Zeroizing::new(
            fs::read_to_string(path)
                .map_err(|e| format!("Failed reading device key '{}': {e}", path.display()))?,
        );
        let decoded = Zeroizing::new(
            b64.decode(raw_text.trim())
                .map_err(|_| "Corrupted device key encoding.".to_string())?,
        );
        if decoded.len() != 32 {
            return Err("Invalid device key length (expected 32 bytes).".into());
        }
        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(&decoded);
        return Ok(DeviceKey(key));
    }

    let mut key = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(key.as_mut());
    let encoded = Zeroizing::new(b64.encode(key.as_ref()));
    write_private_atomic(path, encoded.as_bytes())?;
    Ok(DeviceKey(key))
}
