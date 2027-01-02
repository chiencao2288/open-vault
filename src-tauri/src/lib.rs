//! Open Vault native Tauri v2 micro-kernel library.
//!
//! Coordinates the native subsystems backing the Open Vault desktop and mobile shells:
//! - [`storage`]: Authorized vault filesystem abstraction, symlink-safe path resolution,
//!   async blocking I/O, binary IPC, and desktop file-system change watching.
//! - [`keystore`]: OS-isolated 2-layer envelope-encrypted keystore (`AES-256-GCM` + `Argon2id`
//!   + `Zeroize`) with per-plugin AEAD AAD isolation.
//! - [`browser`] & [`browser_shield`]: Desktop embedded child `tauri::Webview` browser manager
//!   with EasyList/EasyPrivacy ad & tracker blocking and mobile fallbacks.
//! - [`window`]: Cross-platform single-window (`"main"`) controls, platform capabilities, and
//!   validated external URL launcher.
//! - [`net`]: CORS-free streaming HTTP bridge for plugins with SSRF metadata blocking.
//! - [`dev_inspect`] & [`dev_cli`]: Opt-in authenticated localhost Developer CLI bridge.

pub mod browser;
pub mod browser_shield;
pub mod dev_cli;
pub mod dev_inspect;
pub mod keystore;
pub mod net;
pub mod storage;
pub mod window;

use tauri::Manager;

/// Applies conservative WebKit2GTK memory, cache, and rendering settings to the `"main"`
/// shell webview on Linux so the workspace UI stays lean in PSS/RSS without restricting
/// embedded browser child webviews (which keep full media/WebGL capabilities).
#[cfg(target_os = "linux")]
fn tune_main_webview_memory(app: &tauri::AppHandle) {
    use webkit2gtk::{
        CacheModel, MemoryPressureSettings, SettingsExt, WebContextExt, WebViewExt,
        WebsiteDataManager,
    };

    // Configure global memory pressure thresholds so WebKit proactively runs GC and trims
    // caches under load, while `kill_threshold = 0.0` guarantees processes are never killed.
    let mut mp = MemoryPressureSettings::new();
    mp.set_memory_limit(192);
    mp.set_conservative_threshold(0.35);
    mp.set_strict_threshold(0.60);
    mp.set_kill_threshold(0.0);
    mp.set_poll_interval(15.0);
    WebsiteDataManager::set_memory_pressure_settings(&mut mp);

    if let Some(main_wv) = app.get_webview("main") {
        let _ = main_wv.with_webview(|platform_wv| {
            let inner = platform_wv.inner();

            if let Some(ctx) = inner.context() {
                ctx.set_cache_model(CacheModel::DocumentViewer);
                ctx.clear_cache();
            }

            if let Some(settings) = WebViewExt::settings(&inner) {
                settings.set_enable_page_cache(false);
                settings.set_enable_webgl(false);
                settings.set_enable_webaudio(false);
                settings.set_enable_media_stream(false);
                settings.set_enable_mediasource(false);
                settings.set_enable_encrypted_media(false);
                settings.set_enable_offline_web_application_cache(false);
                settings.set_enable_dns_prefetching(false);
                // Keep WebKit's default HardwareAccelerationPolicy on Linux: forcing
                // `HardwareAccelerationPolicy::Never` on GTK3 + Wayland + NVIDIA (WebKitGTK 2.54)
                // renders a solid black window surface even though offscreen Cairo snapshots succeed.
            }
        });
    }
}

/// Desktop CLI entrypoint that intercepts `<app> dev ...` subcommands before starting the GUI.
///
/// # Arguments
/// None.
///
/// # Returns
/// Process exit code (`0` on success, non-zero on CLI error).
pub fn run_from_cli() -> i32 {
    match dev_cli::intercept_cli_args() {
        dev_cli::CliDecision::Exit(code) => code,
        dev_cli::CliDecision::LaunchGui { force_enable_dev } => {
            run_with_options(force_enable_dev);
            0
        }
    }
}

/// Standard Tauri GUI entrypoint (also annotated as the mobile entry point).
///
/// # Arguments
/// None.
///
/// # Returns
/// `()` when the Tauri event loop exits.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    run_with_options(false);
}

/// Boots the Open Vault Tauri application with all managed core services and IPC handlers.
///
/// # Arguments
/// * `force_enable_dev` - When `true` (e.g., via `--dev`), starts the localhost Developer CLI
///   bridge for the current session regardless of persisted settings.
///
/// # Returns
/// `()` once the application terminates.
pub fn run_with_options(force_enable_dev: bool) {
    let dev_state = dev_inspect::DevServerState::new(force_enable_dev);
    let autostart_dev = dev_state.should_autostart();

    tauri::Builder::default()
        .manage(storage::AuthorizedVaults::new())
        .manage(keystore::KeystoreState::new())
        .manage(browser::BrowserManager::new())
        .manage(net::NetState::new())
        .manage(dev_state)
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            #[cfg(mobile)]
            {
                if let Ok(cfg_dir) = app.path().app_config_dir() {
                    let ov_cfg = cfg_dir.join("openvault");
                    let _ = std::fs::create_dir_all(&ov_cfg);
                    if std::env::var_os("OPEN_VAULT_KEYSTORE_DIR").is_none() {
                        std::env::set_var("OPEN_VAULT_KEYSTORE_DIR", &ov_cfg);
                    }
                    if std::env::var_os("VAULTSHELL_DEV_CONFIG_DIR").is_none() {
                        std::env::set_var("VAULTSHELL_DEV_CONFIG_DIR", &ov_cfg);
                    }
                }
                if let Ok(data_dir) = app.path().app_data_dir() {
                    let ov_data = data_dir.join("openvault");
                    let _ = std::fs::create_dir_all(&ov_data);
                    if std::env::var_os("OPEN_VAULT_DEVICE_KEY_PATH").is_none() {
                        std::env::set_var("OPEN_VAULT_DEVICE_KEY_PATH", ov_data.join(".device.key"));
                    }
                }
            }

            #[cfg(target_os = "linux")]
            tune_main_webview_memory(app.handle());

            if autostart_dev {
                let state = app.state::<dev_inspect::DevServerState>();
                if let Err(err) = state.start(app.handle().clone()) {
                    eprintln!("[open-vault-dev] failed starting Developer CLI server: {err}");
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::Destroyed = event {
                    let app = window.app_handle();
                    app.state::<storage::AuthorizedVaults>().stop_all_watchers();
                    browser::close_all_internal(app, &app.state::<browser::BrowserManager>());
                    app.state::<dev_inspect::DevServerState>().stop();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            // Storage & Vault Authorization
            storage::pick_vault_folder,
            storage::create_vault_folder,
            storage::authorize_vault_root,
            storage::init_vault_shell_dir,
            storage::list_vault_tree,
            storage::read_vault_file,
            storage::read_vault_binary,
            storage::stat_vault_file,
            storage::write_vault_file,
            storage::write_vault_binary,
            storage::write_vault_binary_b64,
            storage::ensure_vault_dir,
            storage::create_vault_entry,
            storage::rename_vault_entry,
            storage::move_vault_entry,
            storage::delete_vault_entry,
            storage::vault_entry_exists,
            storage::list_vault_dir_entries,
            // Window & Platform
            window::platform_capabilities,
            window::open_external_url,
            window::window_minimize,
            window::window_toggle_maximize,
            window::window_is_maximized,
            window::window_close,
            window::window_start_dragging,
            window::window_show,
            window::window_set_mode,
            // App Encrypted Keystore
            keystore::keystore_status,
            keystore::keystore_unlock,
            keystore::keystore_lock,
            keystore::keystore_set_master_password,
            keystore::keystore_secret_get,
            keystore::keystore_secret_set,
            keystore::keystore_secret_delete,
            keystore::keystore_secret_list,
            // Built-in Browser Child WebView Manager
            browser::browser_navigate,
            browser::browser_set_bounds,
            browser::browser_set_visible,
            browser::browser_hide_all,
            browser::browser_reload,
            browser::browser_nav_history,
            browser::browser_close,
            browser::browser_close_all,
            browser::browser_configure,
            browser::browser_fetch_filter_list,
            browser::browser_delete_filter_list,
            // Plugin Streaming Network Bridge
            net::plugin_net_fetch,
            net::plugin_net_abort,
            // Opt-in Developer CLI Bridge
            dev_inspect::dev_get_cli_status,
            dev_inspect::dev_set_cli_enabled,
            dev_inspect::dev_capture_screenshot,
            dev_inspect::dev_list_windows,
            dev_inspect::dev_rpc_reply
        ])
        .run(tauri::generate_context!())
        .expect("error while running Open Vault");
}
