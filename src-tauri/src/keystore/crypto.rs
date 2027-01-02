//! Cryptographic primitives for Open Vault's 2-layer envelope-encrypted keystore.
//!
//! # Envelope Design
//! - **Layer 1 (Secret Data)**: Every plugin secret is encrypted with a random 256-bit
//!   [`MasterKey`] using **AES-256-GCM**, a fresh 96-bit CSPRNG nonce, and AEAD
//!   Associated Data (`AAD = format!("{plugin_id}\0{secret_key}")`). This binds every
//!   ciphertext cryptographically to its owning plugin and key name.
//! - **Layer 2 (MasterKey Wrapping)**: The [`MasterKey`] is never stored in plaintext.
//!   - **Device Mode**: Wrapped with a local 256-bit OS-protected device key via AES-256-GCM.
//!   - **Master Password Mode**: Wrapped with a 256-bit KEK derived via **Argon2id**
//!     (`m = 19456 KiB`, `t = 2`, `p = 1`, 16-byte random salt) + AES-256-GCM.
//! - All sensitive key material in RAM is wrapped in [`zeroize::Zeroizing`] so it is
//!   wiped deterministically on drop.

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

/// Mobile-friendly OWASP Argon2id memory parameter: 19 MiB (`19_456` KiB).
pub const ARGON2_M_COST_KIB: u32 = 19_456;
/// OWASP Argon2id iteration count (`t = 2`).
pub const ARGON2_T_COST: u32 = 2;
/// OWASP Argon2id parallelism (`p = 1`).
pub const ARGON2_P_COST: u32 = 1;
/// Random Argon2id salt length in bytes (128 bits).
pub const ARGON2_SALT_LEN: usize = 16;
/// AES-256-GCM nonce length in bytes (96 bits).
const NONCE_LEN: usize = 12;
/// Minimum permitted Argon2id memory cost loaded from disk (8 MiB).
const MIN_ARGON2_M_COST_KIB: u32 = 8_192;
/// Maximum permitted Argon2id memory cost loaded from disk (256 MiB, anti-DoS).
const MAX_ARGON2_M_COST_KIB: u32 = 262_144;
/// Maximum permitted Argon2id iteration count loaded from disk (anti-DoS).
const MAX_ARGON2_T_COST: u32 = 20;
/// Maximum permitted Argon2id parallelism loaded from disk.
const MAX_ARGON2_P_COST: u32 = 8;
/// Maximum permitted plugin ID length for keystore operations.
const MAX_PLUGIN_ID_LEN: usize = 128;
/// Maximum permitted secret key name length for keystore operations.
const MAX_SECRET_KEY_LEN: usize = 256;

/// Domain-separation AAD for device-key wrapping of the MasterKey.
const AAD_WRAP_DEVICE: &[u8] = b"open-vault:master-key:device:v1";
/// Domain-separation AAD for master-password wrapping of the MasterKey.
const AAD_WRAP_PASSWORD: &[u8] = b"open-vault:master-key:password:v1";

/// 256-bit Data Encryption Key held exclusively in Rust RAM and automatically zeroized on drop.
pub struct MasterKey(Zeroizing<[u8; 32]>);

impl MasterKey {
    /// Generates a fresh cryptographically random 256-bit [`MasterKey`] from OS entropy.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A newly generated [`MasterKey`].
    pub fn generate() -> Self {
        let mut raw = Zeroizing::new([0u8; 32]);
        OsRng.fill_bytes(raw.as_mut());
        Self(raw)
    }

    /// Constructs a [`MasterKey`] from a 32-byte key buffer, taking ownership inside [`Zeroizing`].
    ///
    /// # Arguments
    /// * `bytes` - Raw 32-byte AES-256 key material.
    ///
    /// # Returns
    /// A [`MasterKey`] wrapping `bytes`.
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        Self(Zeroizing::new(bytes))
    }

    /// Borrows the raw 32-byte key slice.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Reference to the underlying 32-byte key array.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    /// Duplicates the [`MasterKey`] into a new zeroizing container (for off-thread KDF re-wrapping).
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A cloned [`MasterKey`] that also zeroizes on drop.
    pub fn clone_key(&self) -> Self {
        Self(Zeroizing::new(*self.0))
    }
}

/// Key-wrapping mode active for the keystore's [`MasterKey`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WrapMode {
    /// Automatic unlock using a local `0600` device wrapping key.
    Device,
    /// User-supplied Master Password via Argon2id KDF.
    Password,
}

/// Serialized Argon2id key-derivation parameters stored alongside a password-wrapped [`MasterKey`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Argon2Params {
    /// Memory cost in KiB.
    pub m_cost: u32,
    /// Time cost (iterations).
    pub t_cost: u32,
    /// Parallelism lanes.
    pub p_cost: u32,
    /// Base64-encoded random salt.
    pub salt_b64: String,
}

/// Serialized Layer-2 envelope wrapping the 256-bit [`MasterKey`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrappedKeyEnvelope {
    /// Whether the [`MasterKey`] is wrapped with a device key or a Master Password.
    pub mode: WrapMode,
    /// Argon2id parameters when `mode == WrapMode::Password`; `None` in Device Mode.
    pub kdf: Option<Argon2Params>,
    /// Base64-encoded 96-bit AES-256-GCM nonce.
    pub nonce_b64: String,
    /// Base64-encoded AES-256-GCM ciphertext + 128-bit authentication tag.
    pub ciphertext_b64: String,
}

/// Serialized Layer-1 encrypted secret record stored inside `keystore.vault`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedEntry {
    /// Base64-encoded 96-bit AES-256-GCM nonce.
    pub nonce_b64: String,
    /// Base64-encoded AES-256-GCM ciphertext + authentication tag.
    pub ciphertext_b64: String,
}

/// Validates and constructs the AEAD Associated Data binding a secret to `(plugin_id, secret_key)`.
///
/// Rejects empty identifiers and embedded NUL bytes (`\0`) to prevent AAD framing ambiguity.
///
/// # Arguments
/// * `plugin_id` - Host-verified plugin identifier.
/// * `secret_key` - Logical secret name within the plugin's private scope.
///
/// # Returns
/// `Ok(aad)` formatted as `"{plugin_id}\0{secret_key}"`.
///
/// # Errors
/// Returns `Err` if either argument is empty or contains a NUL byte.
pub fn build_secret_aad(plugin_id: &str, secret_key: &str) -> Result<String, String> {
    if plugin_id.trim().is_empty()
        || plugin_id.len() > MAX_PLUGIN_ID_LEN
        || plugin_id.contains('\0')
        || plugin_id.chars().any(|c| c.is_control())
    {
        return Err("Invalid plugin_id for keystore operation.".into());
    }
    if secret_key.trim().is_empty()
        || secret_key.len() > MAX_SECRET_KEY_LEN
        || secret_key.contains('\0')
        || secret_key.chars().any(|c| c.is_control())
    {
        return Err("Invalid secret key name for keystore operation.".into());
    }
    Ok(format!("{plugin_id}\0{secret_key}"))
}

/// Encrypts a plaintext plugin secret with AES-256-GCM bound to `(plugin_id, secret_key)`.
///
/// # Arguments
/// * `master_key` - Unlocked 256-bit [`MasterKey`].
/// * `plugin_id` - Host-verified identifier of the owning plugin.
/// * `secret_key` - Logical name of the secret within the plugin's private scope.
/// * `plaintext` - Secret UTF-8 string value to encrypt.
///
/// # Returns
/// `Ok(EncryptedEntry)` containing a fresh random 96-bit nonce and authenticated ciphertext.
///
/// # Errors
/// Returns `Err` if `plugin_id`/`secret_key` are invalid or AES-256-GCM encryption fails.
pub fn encrypt_secret(
    master_key: &MasterKey,
    plugin_id: &str,
    secret_key: &str,
    plaintext: &str,
) -> Result<EncryptedEntry, String> {
    let aad = build_secret_aad(plugin_id, secret_key)?;
    let cipher = Aes256Gcm::new_from_slice(master_key.as_bytes())
        .map_err(|_| "Failed initializing AES-256-GCM cipher.".to_string())?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext.as_bytes(),
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| "Failed encrypting keystore secret.".to_string())?;

    let b64 = base64::engine::general_purpose::STANDARD;
    Ok(EncryptedEntry {
        nonce_b64: b64.encode(nonce_bytes),
        ciphertext_b64: b64.encode(ciphertext),
    })
}

/// Decrypts an [`EncryptedEntry`] and verifies its AEAD tag against `(plugin_id, secret_key)`.
///
/// # Arguments
/// * `master_key` - Unlocked 256-bit [`MasterKey`].
/// * `plugin_id` - Host-verified identifier of the calling plugin.
/// * `secret_key` - Logical name of the secret within the plugin's private scope.
/// * `entry` - Stored [`EncryptedEntry`] to decrypt.
///
/// # Returns
/// `Ok(plaintext)` if AEAD authentication and UTF-8 decoding succeed.
///
/// # Errors
/// Returns `Err` if `plugin_id`/`secret_key` are invalid, base64/nonce decoding fails,
/// or AEAD tag verification fails (including cross-plugin tampering).
pub fn decrypt_secret(
    master_key: &MasterKey,
    plugin_id: &str,
    secret_key: &str,
    entry: &EncryptedEntry,
) -> Result<String, String> {
    let aad = build_secret_aad(plugin_id, secret_key)?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let nonce_vec = b64
        .decode(&entry.nonce_b64)
        .map_err(|_| "Corrupted secret nonce encoding.".to_string())?;
    if nonce_vec.len() != NONCE_LEN {
        return Err("Invalid secret nonce length.".into());
    }
    let ciphertext = b64
        .decode(&entry.ciphertext_b64)
        .map_err(|_| "Corrupted secret ciphertext encoding.".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(master_key.as_bytes())
        .map_err(|_| "Failed initializing AES-256-GCM cipher.".to_string())?;
    let plaintext_bytes = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(&nonce_vec),
                Payload {
                    msg: &ciphertext,
                    aad: aad.as_bytes(),
                },
            )
            .map_err(|_| "Keystore secret authentication failed (invalid key or AAD mismatch).".to_string())?,
    );

    String::from_utf8(plaintext_bytes.to_vec()).map_err(|err| {
        let mut raw_bytes = err.into_bytes();
        raw_bytes.zeroize();
        "Decrypted keystore secret is not valid UTF-8.".to_string()
    })
}

/// Derives a 256-bit Key Encryption Key (KEK) from a password and [`Argon2Params`] using Argon2id.
///
/// Enforces sane KDF cost bounds to prevent DoS or parameter downgrade attacks from tampered files.
///
/// # Arguments
/// * `password` - User-supplied Master Password.
/// * `params` - Argon2id cost parameters and base64-encoded salt.
///
/// # Returns
/// `Ok(Zeroizing<[u8; 32]>)` containing the derived 256-bit KEK.
///
/// # Errors
/// Returns `Err` if the salt or parameters are invalid/out-of-bounds, or Argon2id derivation fails.
fn derive_password_kek(
    password: &str,
    params: &Argon2Params,
) -> Result<Zeroizing<[u8; 32]>, String> {
    if params.m_cost < MIN_ARGON2_M_COST_KIB || params.m_cost > MAX_ARGON2_M_COST_KIB {
        return Err("Argon2id memory cost is outside permitted security bounds.".into());
    }
    if params.t_cost == 0 || params.t_cost > MAX_ARGON2_T_COST {
        return Err("Argon2id iteration count is outside permitted security bounds.".into());
    }
    if params.p_cost == 0 || params.p_cost > MAX_ARGON2_P_COST {
        return Err("Argon2id parallelism is outside permitted security bounds.".into());
    }

    let salt = base64::engine::general_purpose::STANDARD
        .decode(&params.salt_b64)
        .map_err(|_| "Corrupted Argon2id salt encoding.".to_string())?;
    if salt.len() < 8 || salt.len() > 64 {
        return Err("Argon2id salt length is outside permitted bounds.".into());
    }

    let argon_params = Params::new(params.m_cost, params.t_cost, params.p_cost, Some(32))
        .map_err(|e| format!("Invalid Argon2id parameters: {e}"))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon_params);

    let mut kek = Zeroizing::new([0u8; 32]);
    argon2
        .hash_password_into(password.as_bytes(), &salt, kek.as_mut())
        .map_err(|e| format!("Argon2id key derivation failed: {e}"))?;
    Ok(kek)
}

/// Wraps a [`MasterKey`] with a 256-bit local device key using AES-256-GCM (Automatic Device Mode).
///
/// # Arguments
/// * `master_key` - Data Encryption Key to wrap.
/// * `device_key` - 256-bit local device wrapping key.
///
/// # Returns
/// `Ok(WrappedKeyEnvelope)` with `mode = WrapMode::Device`.
///
/// # Errors
/// Returns `Err` if AES-256-GCM encryption fails.
pub fn wrap_master_key_with_device(
    master_key: &MasterKey,
    device_key: &[u8; 32],
) -> Result<WrappedKeyEnvelope, String> {
    let cipher = Aes256Gcm::new_from_slice(device_key)
        .map_err(|_| "Failed initializing device wrapping cipher.".to_string())?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload {
                msg: master_key.as_bytes(),
                aad: AAD_WRAP_DEVICE,
            },
        )
        .map_err(|_| "Failed wrapping MasterKey with device key.".to_string())?;

    let b64 = base64::engine::general_purpose::STANDARD;
    Ok(WrappedKeyEnvelope {
        mode: WrapMode::Device,
        kdf: None,
        nonce_b64: b64.encode(nonce_bytes),
        ciphertext_b64: b64.encode(ciphertext),
    })
}

/// Unwraps a device-mode [`WrappedKeyEnvelope`] back into an unlocked [`MasterKey`].
///
/// # Arguments
/// * `envelope` - Serialized [`WrappedKeyEnvelope`] from `keystore.vault`.
/// * `device_key` - 256-bit local device wrapping key.
///
/// # Returns
/// `Ok(MasterKey)` if authentication succeeds.
///
/// # Errors
/// Returns `Err` if the envelope is not in Device Mode or AEAD verification fails.
pub fn unwrap_master_key_with_device(
    envelope: &WrappedKeyEnvelope,
    device_key: &[u8; 32],
) -> Result<MasterKey, String> {
    if envelope.mode != WrapMode::Device {
        return Err("Keystore envelope is not in Device Mode.".into());
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let nonce_vec = b64
        .decode(&envelope.nonce_b64)
        .map_err(|_| "Corrupted device wrap nonce.".to_string())?;
    if nonce_vec.len() != NONCE_LEN {
        return Err("Invalid device wrap nonce length.".into());
    }
    let ciphertext = b64
        .decode(&envelope.ciphertext_b64)
        .map_err(|_| "Corrupted device wrap ciphertext.".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(device_key)
        .map_err(|_| "Failed initializing device unwrapping cipher.".to_string())?;
    let raw = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(&nonce_vec),
                Payload {
                    msg: &ciphertext,
                    aad: AAD_WRAP_DEVICE,
                },
            )
            .map_err(|_| "Failed unlocking keystore with local device key.".to_string())?,
    );

    if raw.len() != 32 {
        return Err("Unwrapped MasterKey has unexpected length.".into());
    }
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw);
    Ok(MasterKey(key))
}

/// Wraps a [`MasterKey`] with a user Master Password using Argon2id + AES-256-GCM.
///
/// Uses OWASP mobile-friendly Argon2id parameters (`m = 19456 KiB`, `t = 2`, `p = 1`)
/// with a fresh 16-byte random salt.
///
/// # Arguments
/// * `master_key` - Data Encryption Key to wrap.
/// * `password` - Non-empty Master Password supplied by the user.
///
/// # Returns
/// `Ok(WrappedKeyEnvelope)` with `mode = WrapMode::Password`.
///
/// # Errors
/// Returns `Err` if `password` is empty, Argon2id fails, or AES-256-GCM wrapping fails.
pub fn wrap_master_key_with_password(
    master_key: &MasterKey,
    password: &str,
) -> Result<WrappedKeyEnvelope, String> {
    if password.is_empty() {
        return Err("Master password cannot be empty.".into());
    }

    let b64 = base64::engine::general_purpose::STANDARD;
    let mut salt = [0u8; ARGON2_SALT_LEN];
    OsRng.fill_bytes(&mut salt);

    let kdf = Argon2Params {
        m_cost: ARGON2_M_COST_KIB,
        t_cost: ARGON2_T_COST,
        p_cost: ARGON2_P_COST,
        salt_b64: b64.encode(salt),
    };
    let kek = derive_password_kek(password, &kdf)?;

    let cipher = Aes256Gcm::new_from_slice(kek.as_ref())
        .map_err(|_| "Failed initializing password wrapping cipher.".to_string())?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);

    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce_bytes),
            Payload {
                msg: master_key.as_bytes(),
                aad: AAD_WRAP_PASSWORD,
            },
        )
        .map_err(|_| "Failed wrapping MasterKey with master password.".to_string())?;

    Ok(WrappedKeyEnvelope {
        mode: WrapMode::Password,
        kdf: Some(kdf),
        nonce_b64: b64.encode(nonce_bytes),
        ciphertext_b64: b64.encode(ciphertext),
    })
}

/// Unwraps a password-mode [`WrappedKeyEnvelope`] using the supplied Master Password.
///
/// # Arguments
/// * `envelope` - Serialized [`WrappedKeyEnvelope`] from `keystore.vault`.
/// * `password` - Candidate Master Password supplied by the user.
///
/// # Returns
/// `Ok(MasterKey)` if password derivation and AEAD authentication succeed.
///
/// # Errors
/// Returns `Err` if the envelope is not in Password Mode, KDF metadata is missing,
/// or the password is incorrect.
pub fn unwrap_master_key_with_password(
    envelope: &WrappedKeyEnvelope,
    password: &str,
) -> Result<MasterKey, String> {
    if envelope.mode != WrapMode::Password {
        return Err("Keystore envelope is not protected by a master password.".into());
    }
    let kdf = envelope
        .kdf
        .as_ref()
        .ok_or_else(|| "Missing Argon2id KDF parameters in keystore envelope.".to_string())?;
    let kek = derive_password_kek(password, kdf)?;

    let b64 = base64::engine::general_purpose::STANDARD;
    let nonce_vec = b64
        .decode(&envelope.nonce_b64)
        .map_err(|_| "Corrupted password wrap nonce.".to_string())?;
    if nonce_vec.len() != NONCE_LEN {
        return Err("Invalid password wrap nonce length.".into());
    }
    let ciphertext = b64
        .decode(&envelope.ciphertext_b64)
        .map_err(|_| "Corrupted password wrap ciphertext.".to_string())?;

    let cipher = Aes256Gcm::new_from_slice(kek.as_ref())
        .map_err(|_| "Failed initializing password unwrapping cipher.".to_string())?;
    let raw = Zeroizing::new(
        cipher
            .decrypt(
                Nonce::from_slice(&nonce_vec),
                Payload {
                    msg: &ciphertext,
                    aad: AAD_WRAP_PASSWORD,
                },
            )
            .map_err(|_| "Incorrect master password.".to_string())?,
    );

    if raw.len() != 32 {
        return Err("Unwrapped MasterKey has unexpected length.".into());
    }
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&raw);
    Ok(MasterKey(key))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_encrypt_decrypt_round_trip() {
        let mk = MasterKey::generate();
        let entry = encrypt_secret(&mk, "ai-assistant", "openai_api_key", "sk-test-secret-123")
            .expect("encryption must succeed");
        let plaintext = decrypt_secret(&mk, "ai-assistant", "openai_api_key", &entry)
            .expect("decryption must succeed");
        assert_eq!(plaintext, "sk-test-secret-123");
    }

    #[test]
    fn aad_enforces_strict_plugin_isolation() {
        let mk = MasterKey::generate();
        let entry = encrypt_secret(&mk, "plugin-a", "token", "super-secret-value")
            .expect("encryption must succeed");

        // Attempting to decrypt Plugin A's ciphertext under Plugin B's identity MUST fail!
        let cross_plugin = decrypt_secret(&mk, "plugin-b", "token", &entry);
        assert!(
            cross_plugin.is_err(),
            "Cross-plugin decryption must be rejected by AEAD AAD verification"
        );

        // Attempting to decrypt under a different key name in the same plugin MUST also fail!
        let cross_key = decrypt_secret(&mk, "plugin-a", "other_token", &entry);
        assert!(
            cross_key.is_err(),
            "Cross-key decryption must be rejected by AEAD AAD verification"
        );
    }

    #[test]
    fn master_password_argon2id_wrap_and_unwrap() {
        let mk = MasterKey::generate();
        let envelope = wrap_master_key_with_password(&mk, "correct-horse-battery-staple")
            .expect("password wrap must succeed");
        assert_eq!(envelope.mode, WrapMode::Password);
        assert!(envelope.kdf.is_some());

        let unwrapped = unwrap_master_key_with_password(&envelope, "correct-horse-battery-staple")
            .expect("correct password must unwrap");
        assert_eq!(unwrapped.as_bytes(), mk.as_bytes());

        let wrong = unwrap_master_key_with_password(&envelope, "wrong-password");
        assert!(wrong.is_err(), "wrong password must fail AEAD authentication");
    }

    #[test]
    fn device_key_wrap_and_unwrap() {
        let mk = MasterKey::generate();
        let mut dev_key = [0u8; 32];
        OsRng.fill_bytes(&mut dev_key);

        let envelope =
            wrap_master_key_with_device(&mk, &dev_key).expect("device wrap must succeed");
        assert_eq!(envelope.mode, WrapMode::Device);

        let unwrapped = unwrap_master_key_with_device(&envelope, &dev_key)
            .expect("matching device key must unwrap");
        assert_eq!(unwrapped.as_bytes(), mk.as_bytes());

        let mut other_dev_key = dev_key;
        other_dev_key[0] ^= 0xff;
        assert!(unwrap_master_key_with_device(&envelope, &other_dev_key).is_err());
    }

    #[test]
    fn encryption_uses_unique_random_nonces() {
        let mk = MasterKey::generate();
        let e1 = encrypt_secret(&mk, "plugin-a", "api_key", "same-value").unwrap();
        let e2 = encrypt_secret(&mk, "plugin-a", "api_key", "same-value").unwrap();
        assert_ne!(e1.nonce_b64, e2.nonce_b64);
        assert_ne!(e1.ciphertext_b64, e2.ciphertext_b64);
    }

    #[test]
    fn rejects_out_of_bounds_argon2_params_and_control_char_aad() {
        let mk = MasterKey::generate();
        let mut envelope = wrap_master_key_with_password(&mk, "strong-passphrase").unwrap();

        // Excessive memory cost DoS
        envelope.kdf.as_mut().unwrap().m_cost = 4_000_000;
        assert!(unwrap_master_key_with_password(&envelope, "strong-passphrase").is_err());

        // Downgraded weak memory cost
        envelope.kdf.as_mut().unwrap().m_cost = 64;
        assert!(unwrap_master_key_with_password(&envelope, "strong-passphrase").is_err());

        // Excessive iteration count DoS
        envelope.kdf.as_mut().unwrap().m_cost = ARGON2_M_COST_KIB;
        envelope.kdf.as_mut().unwrap().t_cost = 1000;
        assert!(unwrap_master_key_with_password(&envelope, "strong-passphrase").is_err());

        // Control chars and oversized IDs in AAD
        assert!(build_secret_aad("bad\nid", "key").is_err());
        assert!(build_secret_aad("plugin", "bad\rkey").is_err());
        assert!(build_secret_aad(&"a".repeat(200), "key").is_err());
    }
}
