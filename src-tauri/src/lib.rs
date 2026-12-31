use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

mod net;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultNode {
    name: String,
    path: String,
    kind: String,
    size: Option<u64>,
    last_modified: Option<u128>,
    children: Option<Vec<VaultNode>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMeta {
    size: u64,
    last_modified: u128,
}

#[derive(Serialize)]
pub struct DirEntryItem {
    name: String,
    kind: String,
}

fn resolve_safe_path(vault_root: &str, rel_path: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(vault_root);
    if !root.exists() {
        return Err("Thư mục Vault không tồn tại.".into());
    }
    let mut target = root.clone();
    for comp in Path::new(rel_path).components() {
        match comp {
            Component::Normal(seg) => target.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Đường dẫn không hợp lệ: {}", rel_path));
            }
        }
    }
    Ok(target)
}

fn modified_ms(meta: &fs::Metadata) -> u128 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

#[tauri::command]
async fn pick_vault_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let picked = app.dialog().file().blocking_pick_folder();
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
fn create_vault_folder(parent_path: String, vault_name: String) -> Result<String, String> {
    if vault_name.trim().is_empty()
        || vault_name.contains('/')
        || vault_name.contains('\\')
        || vault_name == ".."
    {
        return Err("Tên Vault không hợp lệ.".into());
    }
    let vault_path = PathBuf::from(parent_path).join(vault_name.trim());
    fs::create_dir_all(&vault_path).map_err(|e| e.to_string())?;
    Ok(vault_path.to_string_lossy().to_string())
}

#[tauri::command]
fn init_vault_shell_dir(vault_root: String) -> Result<(), String> {
    let shell_dir = resolve_safe_path(&vault_root, ".vaultshell")?;
    fs::create_dir_all(shell_dir.join("themes")).map_err(|e| e.to_string())?;
    fs::create_dir_all(shell_dir.join("snippets")).map_err(|e| e.to_string())?;
    fs::create_dir_all(shell_dir.join("plugins")).map_err(|e| e.to_string())?;

    let config_path = shell_dir.join("config.json");
    if !config_path.exists() {
        let default_cfg = r#"{
  "version": 1,
  "appearance": {
    "baseMode": "dark",
    "activeThemeId": "default",
    "enabledSnippets": []
  },
  "systemPrefs": {
    "autoSave": true,
    "autoSaveDelayMs": 900,
    "confirmBeforeDelete": true,
    "toastDurationMs": 3600,
    "enableOsNotifications": false,
    "showHiddenFiles": false
  },
  "plugins": {}
}"#;
        fs::write(config_path, default_cfg).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn walk_tree(dir: &Path, prefix: &str, show_hidden: bool) -> Result<Vec<VaultNode>, String> {
    let mut nodes = Vec::new();
    let entries = fs::read_dir(dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !show_hidden && name.starts_with('.') {
            continue;
        }
        let path_rel = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{}/{}", prefix, name)
        };
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        if meta.is_dir() {
            let children = walk_tree(&entry.path(), &path_rel, show_hidden)?;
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

#[tauri::command]
fn list_vault_tree(vault_root: String, show_hidden: bool) -> Result<Vec<VaultNode>, String> {
    let root = resolve_safe_path(&vault_root, "")?;
    walk_tree(&root, "", show_hidden)
}

#[tauri::command]
fn read_vault_file(vault_root: String, rel_path: String) -> Result<String, String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    fs::read_to_string(target).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_vault_binary(vault_root: String, rel_path: String) -> Result<Vec<u8>, String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    fs::read(target).map_err(|e| e.to_string())
}

#[tauri::command]
fn stat_vault_file(vault_root: String, rel_path: String) -> Result<FileMeta, String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    let meta = fs::metadata(target).map_err(|e| e.to_string())?;
    Ok(FileMeta {
        size: meta.len(),
        last_modified: modified_ms(&meta),
    })
}

#[tauri::command]
fn write_vault_file(vault_root: String, rel_path: String, content: String) -> Result<(), String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(target, content).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_vault_binary(vault_root: String, rel_path: String, bytes: Vec<u8>) -> Result<(), String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(target, bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_vault_entry(
    vault_root: String,
    rel_path: String,
    is_dir: bool,
    initial_content: String,
) -> Result<(), String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    if target.exists() {
        return Err(format!("Mục '{}' đã tồn tại.", rel_path));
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

#[tauri::command]
fn rename_vault_entry(
    vault_root: String,
    old_path: String,
    new_name: String,
) -> Result<String, String> {
    let src = resolve_safe_path(&vault_root, &old_path)?;
    let parent_rel = Path::new(&old_path)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let new_rel = if parent_rel.is_empty() {
        new_name
    } else {
        format!("{}/{}", parent_rel, new_name)
    };
    let dst = resolve_safe_path(&vault_root, &new_rel)?;
    if dst.exists() {
        return Err("Tên mới đã tồn tại.".into());
    }
    fs::rename(src, dst).map_err(|e| e.to_string())?;
    Ok(new_rel)
}

#[tauri::command]
fn delete_vault_entry(vault_root: String, rel_path: String) -> Result<(), String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    if target.is_dir() {
        fs::remove_dir_all(target).map_err(|e| e.to_string())
    } else {
        fs::remove_file(target).map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn vault_entry_exists(vault_root: String, rel_path: String) -> Result<bool, String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    Ok(target.exists())
}

#[tauri::command]
fn list_vault_dir_entries(
    vault_root: String,
    rel_path: String,
) -> Result<Vec<DirEntryItem>, String> {
    let target = resolve_safe_path(&vault_root, &rel_path)?;
    if !target.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    for entry in fs::read_dir(target).map_err(|e| e.to_string())?.flatten() {
        let kind = if entry.path().is_dir() { "directory" } else { "file" };
        items.push(DirEntryItem {
            name: entry.file_name().to_string_lossy().to_string(),
            kind: kind.into(),
        });
    }
    Ok(items)
}

#[tauri::command]
fn window_minimize(window: tauri::Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) -> Result<bool, String> {
    let currently_max = window.is_maximized().map_err(|e| e.to_string())?;
    if currently_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_is_maximized(window: tauri::Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_close(app: tauri::AppHandle, window: tauri::Window) -> Result<(), String> {
    if window.label() == "main" {
        if let Some(settings_win) = app.get_webview_window("settings") {
            let _ = settings_win.close();
        }
        if let Some(launcher_win) = app.get_webview_window("launcher") {
            let _ = launcher_win.close();
        }
    }
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_start_dragging(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

fn parse_hex_color(raw: &str) -> Option<tauri::webview::Color> {
    let hex = raw.trim().trim_start_matches('#');
    if hex.len() == 6 {
        let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
        let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
        let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
        return Some(tauri::webview::Color(r, g, b, 255));
    }
    if hex.len() == 3 {
        let chars: Vec<char> = hex.chars().collect();
        let r = u8::from_str_radix(&format!("{}{}", chars[0], chars[0]), 16).ok()?;
        let g = u8::from_str_radix(&format!("{}{}", chars[1], chars[1]), 16).ok()?;
        let b = u8::from_str_radix(&format!("{}{}", chars[2], chars[2]), 16).ok()?;
        return Some(tauri::webview::Color(r, g, b, 255));
    }
    None
}

#[tauri::command]
fn window_show(window: tauri::Window) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())?;
    let _ = window.set_focus();
    Ok(())
}

#[tauri::command]
fn open_settings_window(
    app: tauri::AppHandle,
    tab: Option<String>,
    mode: Option<String>,
    bg_hex: Option<String>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("settings") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let tab_val = tab.unwrap_or_else(|| "general".to_string());
    let encoded_tab: String = tab_val
        .bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{:02X}", b),
        })
        .collect();
    let mode_val = match mode.as_deref() {
        Some("light") => "light",
        _ => "dark",
    };
    let url_path = format!(
        "index.html?window=settings&tab={}&mode={}",
        encoded_tab, mode_val
    );

    let bg_color = bg_hex
        .as_deref()
        .and_then(parse_hex_color)
        .unwrap_or_else(|| {
            if mode_val == "light" {
                tauri::webview::Color(255, 255, 255, 255)
            } else {
                tauri::webview::Color(31, 31, 31, 255)
            }
        });

    WebviewWindowBuilder::new(&app, "settings", WebviewUrl::App(PathBuf::from(url_path)))
        .title("VaultShell — Settings")
        .inner_size(880.0, 620.0)
        .min_inner_size(680.0, 480.0)
        .resizable(true)
        .center()
        .decorations(false)
        .visible(false)
        .background_color(bg_color)
        .build()
        .map_err(|e| e.to_string())?;

    // Safety net: ensure the window can never remain hidden if the webview delays signaling
    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(250));
        if let Some(win) = app_handle.get_webview_window("settings") {
            if !win.is_visible().unwrap_or(true) {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    });

    Ok(())
}

#[tauri::command]
fn close_settings_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("settings") {
        existing.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_launcher_window(
    app: tauri::AppHandle,
    mode: Option<String>,
    bg_hex: Option<String>,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("launcher") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    let mode_val = match mode.as_deref() {
        Some("light") => "light",
        _ => "dark",
    };
    let url_path = format!("index.html?window=launcher&mode={}", mode_val);
    let bg_color = bg_hex
        .as_deref()
        .and_then(parse_hex_color)
        .unwrap_or_else(|| {
            if mode_val == "light" {
                tauri::webview::Color(255, 255, 255, 255)
            } else {
                tauri::webview::Color(31, 31, 31, 255)
            }
        });

    WebviewWindowBuilder::new(&app, "launcher", WebviewUrl::App(PathBuf::from(url_path)))
        .title("VaultShell")
        .inner_size(760.0, 400.0)
        .min_inner_size(640.0, 360.0)
        .resizable(false)
        .center()
        .decorations(false)
        .visible(false)
        .background_color(bg_color)
        .build()
        .map_err(|e| e.to_string())?;

    let app_handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(250));
        if let Some(win) = app_handle.get_webview_window("launcher") {
            if !win.is_visible().unwrap_or(true) {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
    });

    Ok(())
}

#[tauri::command]
fn close_launcher_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("launcher") {
        existing.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn focus_main_window(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.unminimize();
        let _ = main_win.show();
        let _ = main_win.set_focus();
    }
    Ok(())
}

#[tauri::command]
fn window_set_mode(window: tauri::Window, mode: String) -> Result<(), String> {
    match mode.as_str() {
        "launcher" => {
            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            }
            let _ = window.set_resizable(true);
            let _ = window.set_max_size(None::<tauri::Size>);
            let _ = window.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
                640.0, 360.0,
            ))));
            window
                .set_size(tauri::Size::Logical(tauri::LogicalSize::new(760.0, 400.0)))
                .map_err(|e| e.to_string())?;
            let _ = window.set_resizable(false);
            let _ = window.center();
            Ok(())
        }
        "workspace" => {
            window.set_resizable(true).map_err(|e| e.to_string())?;
            let _ = window.set_max_size(None::<tauri::Size>);
            window
                .set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
                    780.0, 540.0,
                ))))
                .map_err(|e| e.to_string())?;
            window
                .set_size(tauri::Size::Logical(tauri::LogicalSize::new(1280.0, 820.0)))
                .map_err(|e| e.to_string())?;
            let _ = window.center();
            Ok(())
        }
        _ => Err(format!("Unknown window mode: {}", mode)),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(net::NetState::new())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            pick_vault_folder,
            create_vault_folder,
            init_vault_shell_dir,
            list_vault_tree,
            read_vault_file,
            read_vault_binary,
            stat_vault_file,
            write_vault_file,
            write_vault_binary,
            create_vault_entry,
            rename_vault_entry,
            delete_vault_entry,
            vault_entry_exists,
            list_vault_dir_entries,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            window_close,
            window_start_dragging,
            window_show,
            window_set_mode,
            open_settings_window,
            close_settings_window,
            open_launcher_window,
            close_launcher_window,
            focus_main_window,
            net::plugin_net_fetch,
            net::plugin_net_abort
        ])
        .run(tauri::generate_context!())
        .expect("error while running VaultShell");
}
