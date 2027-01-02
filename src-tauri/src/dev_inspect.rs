//! Opt-in Developer CLI Bridge & WebView Screenshot Engine for Plugin/Theme Development.
//!
//! Security model:
//! - **Disabled by default** in user installations (`persisted_enabled = false`), persisted only
//!   in the OS user config directory (`~/.config/openvault/dev-settings.json`, never inside
//!   untrusted `.openvault/` files inside a Vault).
//! - Can be toggled ON/OFF live at runtime in **Settings → Developer** (immediately opening or
//!   closing the `127.0.0.1` TCP listener) or enabled for the current session via `--dev`.
//! - Binds strictly to `127.0.0.1`, rejects any HTTP request carrying a browser `Origin` header
//!   or non-loopback `Host` header, and requires a per-session 128-bit random token written with
//!   `0600` permissions to `~/.config/openvault/dev-server.json`.

use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State, Webview, Window};

/// Metadata returned after capturing a native PNG screenshot of a Tauri WebView.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevScreenshotResult {
    /// Absolute path where the timestamped or requested PNG was written.
    pub path: String,
    /// Absolute path to the `latest-<window>.png` mirror file.
    pub latest_path: String,
    /// Tauri window label that was captured.
    pub window: String,
    /// Window title at capture time.
    pub title: String,
    /// Image width in pixels.
    pub width: u32,
    /// Image height in pixels.
    pub height: u32,
    /// Size of the encoded PNG payload in bytes.
    pub bytes: usize,
    /// Capture timestamp in milliseconds since Unix epoch.
    pub timestamp_ms: u128,
}

/// Runtime metadata describing an open Tauri WebView window.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevWindowInfo {
    /// Unique Tauri window label.
    pub label: String,
    /// Window title string.
    pub title: String,
    /// Whether the window is currently visible.
    pub visible: bool,
    /// Whether the window currently holds OS input focus.
    pub focused: bool,
    /// Whether the window is minimized.
    pub minimized: bool,
    /// Whether the window is maximized.
    pub maximized: bool,
    /// Inner viewport width in physical pixels.
    pub width: u32,
    /// Inner viewport height in physical pixels.
    pub height: u32,
    /// Display DPI scale factor.
    pub scale_factor: f64,
    /// Current URL loaded in the WebView.
    pub url: String,
}

/// Live status snapshot of Open Vault's opt-in localhost Developer CLI Bridge.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevCliStatus {
    /// Effective enabled state (running, persisted, or forced for the session).
    pub enabled: bool,
    /// Persisted toggle stored in `dev-settings.json`.
    pub persisted_enabled: bool,
    /// Whether `--dev` or `VAULTSHELL_DEV_CLI=1` forced the bridge on for this session.
    pub session_forced: bool,
    /// Whether the `127.0.0.1` HTTP server is actively accepting connections.
    pub running: bool,
    /// Loopback bind host (`"127.0.0.1"`).
    pub host: String,
    /// Bound TCP port when running, or `None` when stopped.
    pub port: Option<u16>,
    /// Full base URL (`http://127.0.0.1:<port>`) when running.
    pub url: Option<String>,
    /// Current Open Vault process ID.
    pub pid: u32,
    /// Directory where captured screenshots are saved.
    pub screenshot_dir: String,
    /// Path to persisted `dev-settings.json`.
    pub config_path: String,
    /// Path to active session `dev-server.json` (contains ephemeral auth token).
    pub server_info_path: String,
    /// Full path to the running executable.
    pub exe_path: String,
    /// Short executable command name for CLI usage hints.
    pub cli_command: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PersistedDevSettings {
    #[serde(default)]
    enabled: bool,
    preferred_port: Option<u16>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScreenshotHttpReq {
    window: Option<String>,
    full_document: Option<bool>,
    tag: Option<String>,
    out_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcHttpReq {
    window: Option<String>,
    action: String,
    #[serde(default)]
    args: serde_json::Value,
}

type RpcSender = mpsc::Sender<Result<serde_json::Value, String>>;
type PendingRpcMap = Arc<Mutex<HashMap<u64, RpcSender>>>;

struct ActiveServerHandle {
    port: u16,
    running: Arc<AtomicBool>,
    server_files: Vec<PathBuf>,
}

struct DevServerInner {
    persisted_enabled: bool,
    preferred_port: u16,
    session_forced: bool,
    active: Option<ActiveServerHandle>,
}

/// Managed Tauri state coordinating the localhost Developer CLI HTTP bridge and frontend RPC replies.
pub struct DevServerState {
    inner: Mutex<DevServerInner>,
    pending_rpcs: PendingRpcMap,
    next_rpc_id: Arc<AtomicU64>,
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Resolves the OS user configuration directory storing Open Vault developer bridge files.
///
/// # Arguments
/// Migrates a legacy OS app directory (`open-vault`) to the new hyphenless path (`openvault`)
/// when the legacy directory exists as a real (non-symlink) directory and the target does not.
fn migrate_legacy_os_dir(legacy: &Path, target: &Path) {
    if target.exists() {
        return;
    }
    if let Ok(meta) = fs::symlink_metadata(legacy) {
        if meta.file_type().is_dir() && !meta.file_type().is_symlink() {
            let _ = fs::rename(legacy, target);
        }
    }
}

/// Resolves the OS user configuration directory for Open Vault (`~/.config/openvault` on Linux).
///
/// # Arguments
/// None.
///
/// # Returns
/// Absolute [`PathBuf`] to Open Vault's config directory (never inside a user Vault).
pub fn app_dev_config_dir() -> PathBuf {
    if let Ok(custom) = std::env::var("VAULTSHELL_DEV_CONFIG_DIR") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let base = PathBuf::from(appdata);
            let target = base.join("openvault");
            migrate_legacy_os_dir(&base.join("open-vault"), &target);
            return target;
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            let base = PathBuf::from(home)
                .join("Library")
                .join("Application Support");
            let target = base.join("openvault");
            migrate_legacy_os_dir(&base.join("open-vault"), &target);
            return target;
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            let base = PathBuf::from(xdg);
            let target = base.join("openvault");
            migrate_legacy_os_dir(&base.join("open-vault"), &target);
            return target;
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        let base = PathBuf::from(home).join(".config");
        let target = base.join("openvault");
        migrate_legacy_os_dir(&base.join("open-vault"), &target);
        return target;
    }
    std::env::temp_dir().join("openvault-dev")
}

/// Returns the absolute path to `dev-settings.json`.
///
/// # Arguments
/// None.
///
/// # Returns
/// [`PathBuf`] pointing to `dev-settings.json`.
pub fn dev_settings_file_path() -> PathBuf {
    app_dev_config_dir().join("dev-settings.json")
}

/// Returns the absolute path to `dev-server.json` holding the active port and ephemeral token.
///
/// # Arguments
/// None.
///
/// # Returns
/// [`PathBuf`] pointing to `dev-server.json`.
pub fn dev_server_info_path() -> PathBuf {
    app_dev_config_dir().join("dev-server.json")
}

fn repo_dev_screenshots_dir() -> Option<PathBuf> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let candidate = Path::new(env!("CARGO_MANIFEST_DIR")).parent()?;
    if candidate.join("package.json").exists() {
        Some(candidate.join(".dev-screenshots"))
    } else {
        None
    }
}

/// Resolves and ensures the directory where Developer CLI screenshots are written.
///
/// # Arguments
/// None.
///
/// # Returns
/// `Ok(PathBuf)` pointing to an existing writable screenshot directory.
///
/// # Errors
/// Returns `Err` if creating the directory fails.
pub fn screenshot_dir() -> Result<PathBuf, String> {
    let dir = if let Ok(custom) = std::env::var("VAULTSHELL_SCREENSHOT_DIR") {
        PathBuf::from(custom)
    } else if let Some(repo_dir) = repo_dev_screenshots_dir() {
        repo_dir
    } else {
        #[cfg(target_os = "windows")]
        {
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                let base = PathBuf::from(local);
                let app_dir = base.join("openvault");
                migrate_legacy_os_dir(&base.join("open-vault"), &app_dir);
                app_dir.join("screenshots")
            } else {
                app_dev_config_dir().join("screenshots")
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            if let Ok(xdg_data) = std::env::var("XDG_DATA_HOME") {
                if !xdg_data.trim().is_empty() {
                    let base = PathBuf::from(xdg_data);
                    let app_dir = base.join("openvault");
                    migrate_legacy_os_dir(&base.join("open-vault"), &app_dir);
                    app_dir.join("screenshots")
                } else if let Ok(home) = std::env::var("HOME") {
                    let base = PathBuf::from(home).join(".local").join("share");
                    let app_dir = base.join("openvault");
                    migrate_legacy_os_dir(&base.join("open-vault"), &app_dir);
                    app_dir.join("screenshots")
                } else {
                    app_dev_config_dir().join("screenshots")
                }
            } else if let Ok(home) = std::env::var("HOME") {
                let base = PathBuf::from(home).join(".local").join("share");
                let app_dir = base.join("openvault");
                migrate_legacy_os_dir(&base.join("open-vault"), &app_dir);
                app_dir.join("screenshots")
            } else {
                app_dev_config_dir().join("screenshots")
            }
        }
    };
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating screenshot dir: {e}"))?;
    Ok(dir)
}

fn write_private_file(path: &Path, content: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(parent, fs::Permissions::from_mode(0o700));
        }
    }
    let mut rand_suffix = [0u8; 8];
    OsRng.fill_bytes(&mut rand_suffix);
    let hex_suffix: String = rand_suffix.iter().map(|b| format!("{b:02x}")).collect();
    let tmp_path = path.with_file_name(format!(
        ".{}.tmp.{}.{hex_suffix}",
        path.file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("dev"),
        std::process::id()
    ));

    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut f = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&tmp_path)
            .map_err(|e| e.to_string())?;
        f.write_all(content).map_err(|e| e.to_string())?;
        let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    {
        let mut f = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&tmp_path)
            .map_err(|e| e.to_string())?;
        f.write_all(content).map_err(|e| e.to_string())?;
    }

    fs::rename(&tmp_path, path).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        e.to_string()
    })?;
    Ok(())
}

fn load_persisted_settings() -> PersistedDevSettings {
    let path = dev_settings_file_path();
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<PersistedDevSettings>(&raw).ok())
        .unwrap_or_default()
}

fn save_persisted_settings(settings: &PersistedDevSettings) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    write_private_file(&dev_settings_file_path(), serialized.as_bytes())
}

fn current_exe_strings() -> (String, String) {
    let exe = std::env::current_exe().ok();
    let full = exe
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "vaultshell".to_string());
    let cmd = exe
        .as_ref()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "vaultshell".to_string());
    (full, cmd)
}

impl DevServerState {
    /// Constructs a new [`DevServerState`] by loading persisted user settings and env overrides.
    ///
    /// # Arguments
    /// * `session_forced` - Whether `--dev` was passed on the command line for this session.
    ///
    /// # Returns
    /// Initialized [`DevServerState`] ready to be managed by Tauri.
    pub fn new(session_forced: bool) -> Self {
        let saved = load_persisted_settings();
        let preferred_port = std::env::var("VAULTSHELL_DEV_PORT")
            .ok()
            .and_then(|s| s.parse::<u16>().ok())
            .or(saved.preferred_port)
            .unwrap_or(3031);

        let env_forced = std::env::var("VAULTSHELL_DEV_CLI")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);

        Self {
            inner: Mutex::new(DevServerInner {
                persisted_enabled: saved.enabled,
                preferred_port,
                session_forced: session_forced || env_forced,
                active: None,
            }),
            pending_rpcs: Arc::new(Mutex::new(HashMap::new())),
            next_rpc_id: Arc::new(AtomicU64::new(1)),
        }
    }

    /// Reports whether the Developer CLI HTTP bridge should auto-start during application setup.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// `true` if persisted settings or session flags enable the bridge and it is not disabled by env.
    pub fn should_autostart(&self) -> bool {
        if std::env::var("VAULTSHELL_DISABLE_DEV_SERVER").as_deref() == Ok("1") {
            return false;
        }
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.persisted_enabled || guard.session_forced
    }

    /// Reports whether the `127.0.0.1` Developer CLI listener is currently running.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// `true` when the listener thread is active.
    pub fn is_running(&self) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard
            .active
            .as_ref()
            .map(|a| a.running.load(Ordering::SeqCst))
            .unwrap_or(false)
    }

    /// Returns a complete [`DevCliStatus`] snapshot of the Developer CLI bridge.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Current [`DevCliStatus`].
    pub fn status(&self) -> DevCliStatus {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let running_port = guard
            .active
            .as_ref()
            .filter(|a| a.running.load(Ordering::SeqCst))
            .map(|a| a.port);
        let running = running_port.is_some();
        let enabled = running || guard.persisted_enabled || guard.session_forced;
        let shot_dir = screenshot_dir()
            .unwrap_or_else(|_| app_dev_config_dir().join("screenshots"))
            .to_string_lossy()
            .to_string();
        let (exe_path, cli_command) = current_exe_strings();

        DevCliStatus {
            enabled,
            persisted_enabled: guard.persisted_enabled,
            session_forced: guard.session_forced,
            running,
            host: "127.0.0.1".to_string(),
            port: running_port,
            url: running_port.map(|p| format!("http://127.0.0.1:{p}")),
            pid: std::process::id(),
            screenshot_dir: shot_dir,
            config_path: dev_settings_file_path().to_string_lossy().to_string(),
            server_info_path: dev_server_info_path().to_string_lossy().to_string(),
            exe_path,
            cli_command,
        }
    }

    /// Starts the authenticated `127.0.0.1` Developer CLI HTTP server if not already running.
    ///
    /// # Arguments
    /// * `app` - Tauri application handle used to inspect windows and dispatch RPC events.
    ///
    /// # Returns
    /// `Ok(DevCliStatus)` reflecting the running listener details.
    ///
    /// # Errors
    /// Returns `Err` if binding the loopback socket, writing `dev-server.json`, or spawning the thread fails.
    pub fn start(&self, app: AppHandle) -> Result<DevCliStatus, String> {
        {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(active) = &guard.active {
                if active.running.load(Ordering::SeqCst) {
                    drop(guard);
                    return Ok(self.status());
                }
            }

            let preferred = guard.preferred_port;
            let listener = TcpListener::bind(("127.0.0.1", preferred))
                .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
                .map_err(|e| format!("Could not bind localhost Developer CLI server: {e}"))?;

            let bound_port = listener
                .local_addr()
                .map_err(|e| format!("Failed reading bound port: {e}"))?
                .port();

            let shot_dir = screenshot_dir()?;
            let token = generate_random_token();
            let (exe_path, cli_command) = current_exe_strings();

            let metadata = serde_json::json!({
                "host": "127.0.0.1",
                "port": bound_port,
                "url": format!("http://127.0.0.1:{bound_port}"),
                "token": token,
                "pid": std::process::id(),
                "exePath": exe_path,
                "cliCommand": cli_command,
                "screenshotDir": shot_dir.to_string_lossy(),
            });
            let serialized =
                serde_json::to_string_pretty(&metadata).map_err(|e| e.to_string())?;

            let primary_info = dev_server_info_path();
            write_private_file(&primary_info, serialized.as_bytes())?;
            let mut server_files = vec![primary_info.clone()];

            // Mirror to `<repo>/.dev-screenshots/dev-server.json` during core debug builds
            if let Some(repo_shots) = repo_dev_screenshots_dir() {
                let mirror = repo_shots.join("dev-server.json");
                if mirror != primary_info && write_private_file(&mirror, serialized.as_bytes()).is_ok()
                {
                    server_files.push(mirror);
                }
            }

            let running = Arc::new(AtomicBool::new(true));
            let thread_running = running.clone();
            let pending_rpcs = self.pending_rpcs.clone();
            let next_rpc_id = self.next_rpc_id.clone();

            eprintln!(
                "[open-vault-dev] Developer CLI server listening on http://127.0.0.1:{bound_port} ({})",
                primary_info.display()
            );

            std::thread::Builder::new()
                .name("open-vault-dev-cli".into())
                .spawn(move || {
                    for incoming in listener.incoming() {
                        if !thread_running.load(Ordering::SeqCst) {
                            break;
                        }
                        if let Ok(stream) = incoming {
                            if !thread_running.load(Ordering::SeqCst) {
                                break;
                            }
                            handle_dev_client(
                                stream,
                                &app,
                                &token,
                                &pending_rpcs,
                                &next_rpc_id,
                            );
                        }
                    }
                })
                .map_err(|e| format!("Failed spawning Developer CLI thread: {e}"))?;

            guard.active = Some(ActiveServerHandle {
                port: bound_port,
                running,
                server_files,
            });
        }
        Ok(self.status())
    }

    /// Stops the running Developer CLI HTTP listener and deletes ephemeral `dev-server.json` files.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// Updated [`DevCliStatus`] with `running = false`.
    pub fn stop(&self) -> DevCliStatus {
        let old = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.session_forced = false;
            guard.active.take()
        };
        if let Some(active) = old {
            active.running.store(false, Ordering::SeqCst);
            for f in &active.server_files {
                let _ = fs::remove_file(f);
            }
            // Wake blocking `listener.incoming()` so the socket closes immediately.
            let _ = TcpStream::connect_timeout(
                &std::net::SocketAddr::from(([127, 0, 0, 1], active.port)),
                Duration::from_millis(80),
            );
            eprintln!("[open-vault-dev] Developer CLI server stopped.");
        }
        self.pending_rpcs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
        self.status()
    }

    /// Persists the user's Developer CLI Mode toggle and starts or stops the loopback server immediately.
    ///
    /// # Arguments
    /// * `app` - Tauri application handle.
    /// * `enabled` - Desired enabled state.
    ///
    /// # Returns
    /// `Ok(DevCliStatus)` reflecting the new state.
    ///
    /// # Errors
    /// Returns `Err` if persisting settings or starting the server fails.
    pub fn set_enabled(&self, app: AppHandle, enabled: bool) -> Result<DevCliStatus, String> {
        let preferred_port = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            guard.persisted_enabled = enabled;
            if !enabled {
                guard.session_forced = false;
            }
            guard.preferred_port
        };
        save_persisted_settings(&PersistedDevSettings {
            enabled,
            preferred_port: Some(preferred_port),
        })?;

        if enabled {
            self.start(app)
        } else {
            Ok(self.stop())
        }
    }

    /// Resolves an awaiting Developer CLI RPC call with the frontend's response payload.
    ///
    /// # Arguments
    /// * `req_id` - Correlation ID originally dispatched to the WebView.
    /// * `result` - Success JSON value or error message from the frontend handler.
    ///
    /// # Returns
    /// `true` if a pending waiter matched `req_id`, or `false` if already timed out/unknown.
    pub fn complete_rpc(
        &self,
        req_id: u64,
        result: Result<serde_json::Value, String>,
    ) -> bool {
        if let Some(tx) = self
            .pending_rpcs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&req_id)
        {
            let _ = tx.send(result);
            true
        } else {
            false
        }
    }
}

fn sanitize_slug(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() || ch == '/' || ch == '.' {
            out.push('-');
        }
        if out.len() >= 48 {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn parse_png_dimensions(png: &[u8]) -> Option<(u32, u32)> {
    const PNG_SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if png.len() < 24 || &png[0..8] != PNG_SIG || &png[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let h = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    Some((w, h))
}

fn collect_windows(app: &AppHandle) -> Vec<DevWindowInfo> {
    let mut list: Vec<DevWindowInfo> = app
        .windows()
        .into_iter()
        .map(|(label, win)| {
            let size = win.inner_size().unwrap_or_default();
            let url = app
                .get_webview(&label)
                .and_then(|wv| wv.url().ok())
                .map(|u| u.to_string())
                .unwrap_or_default();
            DevWindowInfo {
                label,
                title: win.title().unwrap_or_default(),
                visible: win.is_visible().unwrap_or(false),
                focused: win.is_focused().unwrap_or(false),
                minimized: win.is_minimized().unwrap_or(false),
                maximized: win.is_maximized().unwrap_or(false),
                width: size.width,
                height: size.height,
                scale_factor: win.scale_factor().unwrap_or(1.0),
                url,
            }
        })
        .collect();
    list.sort_by(|a, b| a.label.cmp(&b.label));
    list
}

fn resolve_target_webview(app: &AppHandle, requested: Option<&str>) -> Result<(Window, Webview), String> {
    if let Some(label) = requested.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(wv) = app.get_webview(label) {
            return Ok((wv.window(), wv));
        }
        if let Some(win) = app.get_window(label) {
            if let Some(wv) = app
                .get_webview(label)
                .or_else(|| win.webviews().into_iter().next())
            {
                return Ok((win, wv));
            }
        }
        return Err(format!("Window '{label}' is not open."));
    }

    let windows = app.windows();
    for (label, win) in &windows {
        if win.is_focused().unwrap_or(false) {
            if let Some(wv) = app.get_webview(label) {
                return Ok((win.clone(), wv));
            }
        }
    }
    if let Some((win, wv)) = app.get_window("main").zip(app.get_webview("main")) {
        return Ok((win, wv));
    }
    for (label, win) in windows {
        if let Some(wv) = app
            .get_webview(&label)
            .or_else(|| win.webviews().into_iter().next())
        {
            return Ok((win, wv));
        }
    }
    Err("No Tauri webview windows are open.".to_string())
}

#[cfg(target_os = "linux")]
fn capture_single_webview_png(
    wv: &Webview,
    full_document: bool,
    fallback_w: i32,
    fallback_h: i32,
    timeout: Duration,
) -> Result<Vec<u8>, String> {
    use webkit2gtk::{gio, SnapshotOptions, SnapshotRegion, WebViewExt};

    let (tx, rx) = mpsc::channel::<Result<Vec<u8>, String>>();
    wv.with_webview(move |platform_wv| {
        let inner_wv = platform_wv.inner();
        let region = if full_document {
            SnapshotRegion::FullDocument
        } else {
            SnapshotRegion::Visible
        };
        inner_wv.snapshot(
            region,
            SnapshotOptions::NONE,
            gio::Cancellable::NONE,
            move |res| {
                let encoded = match res {
                    Ok(surface) => {
                        let mut buf = Vec::new();
                        match surface.write_to_png(&mut buf) {
                            Ok(()) => Ok(buf),
                            Err(_) => (|| -> Result<Vec<u8>, String> {
                                let img = cairo::ImageSurface::create(
                                    cairo::Format::ARgb32,
                                    fallback_w,
                                    fallback_h,
                                )
                                .map_err(|e| format!("Cairo ImageSurface error: {e}"))?;
                                let ctx = cairo::Context::new(&img)
                                    .map_err(|e| format!("Cairo Context error: {e}"))?;
                                ctx.set_source_surface(&surface, 0.0, 0.0)
                                    .map_err(|e| format!("Cairo set_source_surface error: {e}"))?;
                                ctx.paint().map_err(|e| format!("Cairo paint error: {e}"))?;
                                let mut out = Vec::new();
                                img.write_to_png(&mut out)
                                    .map_err(|e| format!("Cairo PNG write error: {e}"))?;
                                Ok(out)
                            })(),
                        }
                    }
                    Err(err) => Err(format!("WebKit snapshot failed: {err}")),
                };
                let _ = tx.send(encoded);
            },
        );
    })
    .map_err(|e| format!("Failed dispatching snapshot to WebView: {e}"))?;

    rx.recv_timeout(timeout).map_err(|_| {
        "Timed out waiting for WebView snapshot (window may be unresponsive).".to_string()
    })?
}

#[cfg(target_os = "linux")]
fn snapshot_webview_png(
    app: &AppHandle,
    win: &Window,
    wv: &Webview,
    full_document: bool,
) -> Result<Vec<u8>, String> {
    let fallback_size = win.inner_size().unwrap_or_default();
    let fallback_w = fallback_size.width.max(1) as i32;
    let fallback_h = fallback_size.height.max(1) as i32;

    let main_png = capture_single_webview_png(
        wv,
        full_document,
        fallback_w,
        fallback_h,
        Duration::from_secs(6),
    )?;

    if full_document || wv.label() != "main" {
        return Ok(main_png);
    }

    let visible_children = app
        .state::<crate::browser::BrowserManager>()
        .visible_children();
    if visible_children.is_empty() {
        return Ok(main_png);
    }

    let main_img = match cairo::ImageSurface::create_from_png(&mut std::io::Cursor::new(&main_png))
    {
        Ok(img) => img,
        Err(err) => {
            eprintln!("[open-vault-dev] failed decoding main snapshot PNG for compositing: {err}");
            return Ok(main_png);
        }
    };

    let scale_factor = win.scale_factor().unwrap_or(1.0).max(0.1);
    let logical_win_w = (fallback_size.width.max(1) as f64) / scale_factor;
    let logical_win_h = (fallback_size.height.max(1) as f64) / scale_factor;
    let sx = (main_img.width().max(1) as f64) / logical_win_w;
    let sy = (main_img.height().max(1) as f64) / logical_win_h;

    let ctx = match cairo::Context::new(&main_img) {
        Ok(c) => c,
        Err(err) => {
            eprintln!("[open-vault-dev] failed creating Cairo compositing context: {err}");
            return Ok(main_png);
        }
    };

    let mut composited_any = false;
    for (child_label, bounds) in visible_children {
        let Some(child_wv) = app.get_webview(&child_label) else {
            continue;
        };
        let dest_x = bounds.x * sx;
        let dest_y = bounds.y * sy;
        let dest_w = (bounds.width * sx).max(1.0);
        let dest_h = (bounds.height * sy).max(1.0);

        let child_png = match capture_single_webview_png(
            &child_wv,
            false,
            dest_w.round().max(1.0) as i32,
            dest_h.round().max(1.0) as i32,
            Duration::from_secs(2),
        ) {
            Ok(bytes) => bytes,
            Err(err) => {
                eprintln!(
                    "[open-vault-dev] skipping child webview '{child_label}' in screenshot composite: {err}"
                );
                continue;
            }
        };

        let child_img =
            match cairo::ImageSurface::create_from_png(&mut std::io::Cursor::new(&child_png)) {
                Ok(img) => img,
                Err(err) => {
                    eprintln!(
                        "[open-vault-dev] failed decoding child '{child_label}' PNG: {err}"
                    );
                    continue;
                }
            };

        let child_w = child_img.width().max(1) as f64;
        let child_h = child_img.height().max(1) as f64;

        if ctx.save().is_ok() {
            ctx.rectangle(dest_x, dest_y, dest_w, dest_h);
            ctx.clip();
            ctx.translate(dest_x, dest_y);
            if (child_w - dest_w).abs() > 0.5 || (child_h - dest_h).abs() > 0.5 {
                ctx.scale(dest_w / child_w, dest_h / child_h);
            }
            if ctx.set_source_surface(&child_img, 0.0, 0.0).is_ok() && ctx.paint().is_ok() {
                composited_any = true;
            }
            let _ = ctx.restore();
        }
    }

    if !composited_any {
        return Ok(main_png);
    }

    let mut out = Vec::new();
    match main_img.write_to_png(&mut out) {
        Ok(()) => Ok(out),
        Err(err) => {
            eprintln!("[open-vault-dev] failed encoding composited screenshot PNG: {err}");
            Ok(main_png)
        }
    }
}

#[cfg(not(target_os = "linux"))]
fn snapshot_webview_png(
    _app: &AppHandle,
    _win: &Window,
    _wv: &Webview,
    _full_document: bool,
) -> Result<Vec<u8>, String> {
    Err("Native WebView PNG snapshot is currently implemented for Linux (WebKit2GTK).".into())
}

/// Validates a custom screenshot destination path: must end with `.png`, contain no
/// control characters or `..` traversal components, and must not overwrite a symbolic link.
fn validate_screenshot_out_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid screenshot output path.".into());
    }
    let p = PathBuf::from(trimmed);
    if p.components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err("Screenshot output path cannot contain '..' traversal segments.".into());
    }
    let is_png = p
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("png"))
        .unwrap_or(false);
    if !is_png {
        return Err("Screenshot output path must end with '.png'.".into());
    }
    if let Ok(sym_meta) = fs::symlink_metadata(&p) {
        if sym_meta.file_type().is_symlink() {
            return Err("Refusing to write screenshot over a symbolic link.".into());
        }
    }
    Ok(p)
}

/// Captures a PNG snapshot of a Tauri WebView synchronously and writes it to disk.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `target_window` - Optional window or webview label (defaults to focused or `"main"` window).
/// * `full_document` - When `true`, captures the full scrollable document instead of visible viewport.
/// * `tag` - Optional slug appended to the generated filename.
/// * `out_path` - Optional explicit output file path overriding the default screenshot directory.
///
/// # Returns
/// `Ok(DevScreenshotResult)` describing the saved PNG path and image dimensions.
///
/// # Errors
/// Returns `Err` if the target window is unavailable, native snapshot fails, or disk write fails.
pub fn capture_window_screenshot_sync(
    app: &AppHandle,
    target_window: Option<&str>,
    full_document: bool,
    tag: Option<&str>,
    out_path: Option<&str>,
) -> Result<DevScreenshotResult, String> {
    let (win, wv) = resolve_target_webview(app, target_window)?;
    let label = wv.label().to_string();
    let title = win.title().unwrap_or_default();
    let fallback_size = win.inner_size().unwrap_or_default();

    let png_bytes = snapshot_webview_png(app, &win, &wv, full_document)?;
    let (width, height) =
        parse_png_dimensions(&png_bytes).unwrap_or((fallback_size.width, fallback_size.height));

    let dir = screenshot_dir()?;
    let ts = now_ms();
    let clean_label = sanitize_slug(&label);
    let clean_tag = tag.map(sanitize_slug).unwrap_or_default();
    let filename = if clean_tag.is_empty() {
        format!("{ts}-{clean_label}.png")
    } else {
        format!("{ts}-{clean_label}-{clean_tag}.png")
    };
    let default_path = dir.join(&filename);
    let latest_path = dir.join(format!("latest-{clean_label}.png"));

    let final_path = if let Some(custom) = out_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = validate_screenshot_out_path(custom)?;
        if let Some(parent) = p.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating output directory: {e}"))?;
            }
        }
        fs::write(&p, &png_bytes)
            .map_err(|e| format!("Failed writing screenshot to '{}': {e}", p.display()))?;
        let _ = fs::write(&latest_path, &png_bytes);
        p
    } else {
        fs::write(&default_path, &png_bytes)
            .map_err(|e| format!("Failed writing screenshot PNG: {e}"))?;
        let _ = fs::write(&latest_path, &png_bytes);
        default_path
    };

    Ok(DevScreenshotResult {
        path: final_path.to_string_lossy().to_string(),
        latest_path: latest_path.to_string_lossy().to_string(),
        window: label,
        title,
        width,
        height,
        bytes: png_bytes.len(),
        timestamp_ms: ts,
    })
}

fn dispatch_rpc_sync(
    app: &AppHandle,
    pending_rpcs: &PendingRpcMap,
    next_rpc_id: &AtomicU64,
    target_window: Option<&str>,
    action: &str,
    args: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let (_, wv) = if target_window.is_some() {
        resolve_target_webview(app, target_window)?
    } else {
        resolve_target_webview(app, Some("main"))?
    };

    let req_id = next_rpc_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel::<Result<serde_json::Value, String>>();
    pending_rpcs
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(req_id, tx);

    let detail = serde_json::json!({
        "reqId": req_id,
        "action": action,
        "args": args,
    });
    let detail_json = detail
        .to_string()
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029");
    let js = format!(
        "window.dispatchEvent(new CustomEvent('vaultshell:dev-rpc', {{ detail: {} }}));",
        detail_json
    );

    if let Err(err) = wv.eval(&js) {
        pending_rpcs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&req_id);
        return Err(format!("Failed dispatching RPC to window '{}': {err}", wv.label()));
    }

    match rx.recv_timeout(Duration::from_secs(12)) {
        Ok(res) => res,
        Err(_) => {
            pending_rpcs
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&req_id);
            Err(format!(
                "Timed out waiting for response from window '{}' for action '{}'.",
                wv.label(),
                action
            ))
        }
    }
}

/// Returns the current status of the opt-in Developer CLI Bridge.
///
/// # Arguments
/// * `state` - Managed [`DevServerState`].
///
/// # Returns
/// `Ok(DevCliStatus)` snapshot.
///
/// # Errors
/// Never returns an error under normal operation.
#[tauri::command]
pub fn dev_get_cli_status(state: State<'_, DevServerState>) -> Result<DevCliStatus, String> {
    Ok(state.status())
}

/// Enables or disables the localhost Developer CLI Bridge and persists the preference.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`DevServerState`].
/// * `enabled` - `true` to start and persist Developer CLI Mode, `false` to stop and disable it.
///
/// # Returns
/// `Ok(DevCliStatus)` reflecting the updated state.
///
/// # Errors
/// Returns `Err` if persisting settings or binding the loopback listener fails.
#[tauri::command]
pub fn dev_set_cli_enabled(
    app: AppHandle,
    state: State<'_, DevServerState>,
    enabled: bool,
) -> Result<DevCliStatus, String> {
    state.set_enabled(app, enabled)
}

/// Captures a native WebView PNG screenshot when Developer CLI Mode is active.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `window` - Calling Tauri window (used as default target).
/// * `state` - Managed [`DevServerState`].
/// * `target_window` - Optional explicit window label.
/// * `full_document` - Optional flag to capture full scrollable document.
/// * `tag` - Optional filename tag.
/// * `out_path` - Optional custom destination PNG path.
///
/// # Returns
/// `Ok(DevScreenshotResult)` on success.
///
/// # Errors
/// Returns `Err` if Developer CLI Mode is disabled or native screenshot capture fails.
#[tauri::command]
pub async fn dev_capture_screenshot(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, DevServerState>,
    target_window: Option<String>,
    full_document: Option<bool>,
    tag: Option<String>,
    out_path: Option<String>,
) -> Result<DevScreenshotResult, String> {
    if !state.is_running() {
        return Err("Developer CLI Mode is currently disabled in Settings.".into());
    }
    let target = target_window.unwrap_or_else(|| window.label().to_string());
    let full = full_document.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        capture_window_screenshot_sync(
            &app,
            Some(&target),
            full,
            tag.as_deref(),
            out_path.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Screenshot task join error: {e}"))?
}

/// Lists all open Tauri WebView windows when Developer CLI Mode is active.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`DevServerState`].
///
/// # Returns
/// `Ok(Vec<DevWindowInfo>)` sorted by window label.
///
/// # Errors
/// Returns `Err` if Developer CLI Mode is disabled.
#[tauri::command]
pub fn dev_list_windows(
    app: AppHandle,
    state: State<'_, DevServerState>,
) -> Result<Vec<DevWindowInfo>, String> {
    if !state.is_running() {
        return Err("Developer CLI Mode is currently disabled in Settings.".into());
    }
    Ok(collect_windows(&app))
}

/// Delivers the frontend's RPC reply for a pending Developer CLI command back to the waiting HTTP client.
///
/// # Arguments
/// * `state` - Managed [`DevServerState`].
/// * `req_id` - Request correlation ID from the `vaultshell:dev-rpc` event.
/// * `ok` - `true` if the action succeeded, `false` if it failed.
/// * `result` - Optional JSON payload on success.
/// * `error` - Optional error message on failure.
///
/// # Returns
/// `Ok(())` once the reply has been forwarded.
///
/// # Errors
/// Never returns an error under normal operation.
#[tauri::command]
pub fn dev_rpc_reply(
    state: State<'_, DevServerState>,
    req_id: u64,
    ok: bool,
    result: Option<serde_json::Value>,
    error: Option<String>,
) -> Result<(), String> {
    let outcome = if ok {
        Ok(result.unwrap_or(serde_json::Value::Null))
    } else {
        Err(error.unwrap_or_else(|| "Unknown dev RPC error".to_string()))
    };
    state.complete_rpc(req_id, outcome);
    Ok(())
}

fn generate_random_token() -> String {
    let mut buf = [0u8; 16];
    OsRng.fill_bytes(&mut buf);
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

/// Validates that an HTTP `Host` header strictly targets loopback (`127.0.0.1`, `localhost`, or `[::1]`)
/// with an optional numeric port, preventing DNS rebinding via `localhost.evil.com`.
fn is_valid_loopback_host(host: &str) -> bool {
    let trimmed = host.trim();
    if let Some(rest) = trimmed.strip_prefix("[::1]") {
        return rest.is_empty()
            || rest
                .strip_prefix(':')
                .map(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
                .unwrap_or(false);
    }
    let (name, port_opt) = match trimmed.split_once(':') {
        Some((n, p)) => (n, Some(p)),
        None => (trimmed, None),
    };
    let name_ok = name == "127.0.0.1" || name.eq_ignore_ascii_case("localhost");
    let port_ok = match port_opt {
        None => true,
        Some(p) => !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()),
    };
    name_ok && port_ok
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn write_http_json(stream: &mut TcpStream, status: u16, reason: &str, body: &serde_json::Value) {
    let payload = body.to_string();
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn read_http_request(
    stream: &mut TcpStream,
) -> Result<(String, String, HashMap<String, String>, Vec<u8>), String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut raw = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Empty HTTP request".into());
        }
        raw.extend_from_slice(&chunk[..n]);
        if raw.len() > 65_536 && !raw.windows(4).any(|w| w == b"\r\n\r\n") {
            return Err("Request header too large".into());
        }
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
    }

    let head_str = String::from_utf8_lossy(&raw[..header_end - 4]);
    let mut lines = head_str.split("\r\n");
    let req_line = lines.next().ok_or("Missing HTTP request line")?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_uppercase();
    let path = parts.next().unwrap_or("").to_string();

    let mut headers = HashMap::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }

    let content_len = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_len > 16 * 1024 * 1024 {
        return Err("Request body exceeds 16 MiB limit".into());
    }

    let mut body = raw[header_end..].to_vec();
    while body.len() < content_len {
        let n = stream.read(&mut chunk).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(content_len);

    Ok((method, path, headers, body))
}

fn handle_dev_client(
    mut stream: TcpStream,
    app: &AppHandle,
    expected_token: &str,
    pending_rpcs: &PendingRpcMap,
    next_rpc_id: &AtomicU64,
) {
    let (method, full_path, headers, body) = match read_http_request(&mut stream) {
        Ok(parsed) => parsed,
        Err(err) => {
            write_http_json(
                &mut stream,
                400,
                "Bad Request",
                &serde_json::json!({ "ok": false, "error": err }),
            );
            return;
        }
    };

    if headers.contains_key("origin") {
        write_http_json(
            &mut stream,
            403,
            "Forbidden",
            &serde_json::json!({ "ok": false, "error": "Cross-origin requests are forbidden." }),
        );
        return;
    }
    let host_ok = headers
        .get("host")
        .map(|h| is_valid_loopback_host(h))
        .unwrap_or(false);
    if !host_ok {
        write_http_json(
            &mut stream,
            403,
            "Forbidden",
            &serde_json::json!({ "ok": false, "error": "Invalid Host header." }),
        );
        return;
    }
    let provided = headers
        .get("x-vaultshell-dev-token")
        .map(String::as_str)
        .unwrap_or("");
    if !constant_time_eq(provided.as_bytes(), expected_token.as_bytes()) {
        write_http_json(
            &mut stream,
            401,
            "Unauthorized",
            &serde_json::json!({ "ok": false, "error": "Invalid or missing X-VaultShell-Dev-Token." }),
        );
        return;
    }

    let path = full_path.split('?').next().unwrap_or(full_path.as_str());
    match (method.as_str(), path) {
        ("GET", "/__dev/windows") => {
            write_http_json(
                &mut stream,
                200,
                "OK",
                &serde_json::json!({ "ok": true, "windows": collect_windows(app) }),
            );
        }
        ("GET", "/__dev/status") => {
            let state = app.state::<DevServerState>();
            let app_state = dispatch_rpc_sync(
                app,
                pending_rpcs,
                next_rpc_id,
                Some("main"),
                "getState",
                &serde_json::json!({}),
            )
            .ok();
            write_http_json(
                &mut stream,
                200,
                "OK",
                &serde_json::json!({
                    "ok": true,
                    "server": state.status(),
                    "windows": collect_windows(app),
                    "appState": app_state,
                }),
            );
        }
        ("POST", "/__dev/screenshot") => {
            let req: ScreenshotHttpReq = if body.is_empty() {
                ScreenshotHttpReq::default()
            } else {
                match serde_json::from_slice(&body) {
                    Ok(v) => v,
                    Err(e) => {
                        write_http_json(
                            &mut stream,
                            400,
                            "Bad Request",
                            &serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {e}") }),
                        );
                        return;
                    }
                }
            };

            match capture_window_screenshot_sync(
                app,
                req.window.as_deref(),
                req.full_document.unwrap_or(false),
                req.tag.as_deref(),
                req.out_path.as_deref(),
            ) {
                Ok(res) => write_http_json(
                    &mut stream,
                    200,
                    "OK",
                    &serde_json::json!({ "ok": true, "screenshot": res }),
                ),
                Err(err) => write_http_json(
                    &mut stream,
                    500,
                    "Internal Server Error",
                    &serde_json::json!({ "ok": false, "error": err }),
                ),
            }
        }
        ("POST", "/__dev/rpc") | ("POST", "/__dev/action") => {
            let req: RpcHttpReq = match serde_json::from_slice(&body) {
                Ok(v) => v,
                Err(e) => {
                    write_http_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        &serde_json::json!({ "ok": false, "error": format!("Invalid JSON: {e}") }),
                    );
                    return;
                }
            };
            let target_label = req.window.clone().unwrap_or_else(|| "main".to_string());
            match dispatch_rpc_sync(
                app,
                pending_rpcs,
                next_rpc_id,
                req.window.as_deref(),
                &req.action,
                &req.args,
            ) {
                Ok(result) => write_http_json(
                    &mut stream,
                    200,
                    "OK",
                    &serde_json::json!({ "ok": true, "window": target_label, "result": result }),
                ),
                Err(err) => write_http_json(
                    &mut stream,
                    500,
                    "Internal Server Error",
                    &serde_json::json!({ "ok": false, "window": target_label, "error": err }),
                ),
            }
        }
        _ => {
            write_http_json(
                &mut stream,
                404,
                "Not Found",
                &serde_json::json!({ "ok": false, "error": format!("Unknown dev endpoint: {method} {path}") }),
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_host_header_blocks_dns_rebinding() {
        assert!(is_valid_loopback_host("127.0.0.1"));
        assert!(is_valid_loopback_host("127.0.0.1:3031"));
        assert!(is_valid_loopback_host("localhost:3031"));
        assert!(is_valid_loopback_host("[::1]:3031"));

        assert!(!is_valid_loopback_host("localhost.evil.com:3031"));
        assert!(!is_valid_loopback_host("127.0.0.1.evil.com:3031"));
        assert!(!is_valid_loopback_host("evil.com"));
        assert!(!is_valid_loopback_host("127.0.0.1:abc"));
    }

    #[test]
    fn screenshot_out_path_requires_png_and_blocks_traversal() {
        assert!(validate_screenshot_out_path("/tmp/shot.png").is_ok());
        assert!(validate_screenshot_out_path("/tmp/shot.PNG").is_ok());
        assert!(validate_screenshot_out_path("/tmp/.bashrc").is_err());
        assert!(validate_screenshot_out_path("/tmp/../etc/shot.png").is_err());
        assert!(validate_screenshot_out_path("/tmp/bad\0.png").is_err());
    }

    #[test]
    fn generates_distinct_128_bit_tokens() {
        let t1 = generate_random_token();
        let t2 = generate_random_token();
        assert_eq!(t1.len(), 32);
        assert_ne!(t1, t2);
    }
}
