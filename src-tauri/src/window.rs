//! Cross-platform window management, platform capability discovery, and OS URL launcher.
//!
//! Open Vault uses a single-window (`"main"`) architecture across desktop and mobile
//! targets. Desktop-only window operations (minimize, maximize, drag, mode resizing)
//! are compiled under `#[cfg(desktop)]`, while mobile targets (`#[cfg(not(desktop))]`)
//! receive safe no-op stubs so Android and iOS builds compile cleanly without errors.

use serde::Serialize;

/// Runtime platform capabilities reported to the frontend shell.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapabilities {
    /// Operating system identifier (e.g., `"linux"`, `"macos"`, `"windows"`, `"android"`, `"ios"`).
    pub platform: String,
    /// Whether the host is a mobile OS (`android` or `ios`).
    pub is_mobile: bool,
    /// Whether native desktop window chrome actions (minimize/maximize/drag/resize) are supported.
    pub supports_window_controls: bool,
    /// Whether desktop embedded child webviews are supported for the built-in browser.
    pub supports_embedded_browser: bool,
}

/// Returns the current host platform's window and browser capabilities.
///
/// # Arguments
/// None.
///
/// # Returns
/// A [`PlatformCapabilities`] struct serialized in `camelCase` for the frontend shell.
#[tauri::command]
pub fn platform_capabilities() -> PlatformCapabilities {
    PlatformCapabilities {
        platform: std::env::consts::OS.to_string(),
        is_mobile: cfg!(any(target_os = "android", target_os = "ios")),
        supports_window_controls: cfg!(desktop),
        supports_embedded_browser: cfg!(desktop),
    }
}

/// Validates that an external URL uses an allowed safe scheme (`http`, `https`, or `mailto`)
/// and contains no control characters.
///
/// # Arguments
/// * `raw` - Raw URL string provided by the frontend or a plugin.
///
/// # Returns
/// `Ok(normalized)` containing the validated URL string.
///
/// # Errors
/// Returns `Err` if the URL is malformed, contains control characters, or uses a disallowed scheme.
pub(crate) fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("External URL cannot be empty.".into());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("External URL contains illegal control characters.".into());
    }
    let parsed = tauri::Url::parse(trimmed).map_err(|e| format!("Invalid external URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" | "mailto" => Ok(parsed.to_string()),
        scheme => Err(format!(
            "Disallowed external URL scheme '{scheme}'. Only http://, https://, and mailto: are permitted."
        )),
    }
}

/// Opens a validated `http://`, `https://`, or `mailto:` URL in the OS default browser or mail client.
///
/// # Arguments
/// * `url` - Target external URL to launch.
///
/// # Returns
/// `Ok(())` once the platform launcher process has been spawned.
///
/// # Errors
/// Returns `Err` if URL validation fails, the platform is unsupported, or spawning the OS launcher fails.
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_url(&url)?;

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed launching xdg-open: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&validated)
            .spawn()
            .map_err(|e| format!("Failed launching macOS open: {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        // Prevent cmd.exe shell metacharacter injection via `&`, `|`, `<`, `>`, `^`, `%`.
        if validated
            .chars()
            .any(|c| matches!(c, '&' | '|' | '<' | '>' | '^' | '%' | '"'))
        {
            // `rundll32` passes the URL directly without cmd.exe shell expansion.
            std::process::Command::new("rundll32")
                .args(["url.dll,FileProtocolHandler", &validated])
                .spawn()
                .map_err(|e| format!("Failed launching Windows URL handler: {e}"))?;
        } else {
            std::process::Command::new("cmd")
                .args(["/C", "start", "", &validated])
                .spawn()
                .map_err(|e| format!("Failed launching Windows default browser: {e}"))?;
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        let _ = validated;
        Err("Opening external URLs via native command is not supported on this mobile target.".into())
    }
}

/// Minimizes the active desktop window (no-op on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(())` on success.
///
/// # Errors
/// Returns `Err` if the underlying desktop window manager fails to minimize the window.
#[tauri::command]
pub fn window_minimize(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.minimize().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

/// Toggles the maximized state of the active desktop window (always `false` on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(true)` if the window is now maximized, or `Ok(false)` if restored/unmaximized.
///
/// # Errors
/// Returns `Err` if querying or updating the desktop window state fails.
#[tauri::command]
pub fn window_toggle_maximize(window: tauri::Window) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let currently_max = window.is_maximized().map_err(|e| e.to_string())?;
        if currently_max {
            window.unmaximize().map_err(|e| e.to_string())?;
            Ok(false)
        } else {
            window.maximize().map_err(|e| e.to_string())?;
            Ok(true)
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(false)
    }
}

/// Queries whether the active desktop window is currently maximized (always `false` on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(true)` if the window is maximized, otherwise `Ok(false)`.
///
/// # Errors
/// Returns `Err` if the desktop window state cannot be queried.
#[tauri::command]
pub fn window_is_maximized(window: tauri::Window) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        window.is_maximized().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(false)
    }
}

/// Closes the active desktop window (no-op on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(())` once the close request is dispatched.
///
/// # Errors
/// Returns `Err` if closing the desktop window fails.
#[tauri::command]
pub fn window_close(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.close().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

/// Initiates an OS-native drag gesture for custom frameless desktop titlebars (no-op on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(())` once window dragging starts.
///
/// # Errors
/// Returns `Err` if the desktop window manager rejects the drag operation.
#[tauri::command]
pub fn window_start_dragging(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.start_dragging().map_err(|e| e.to_string())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

/// Reveals and focuses the active desktop window (no-op on mobile).
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
///
/// # Returns
/// `Ok(())` once the window is shown.
///
/// # Errors
/// Returns `Err` if showing the desktop window fails.
#[tauri::command]
pub fn window_show(window: tauri::Window) -> Result<(), String> {
    #[cfg(desktop)]
    {
        window.show().map_err(|e| e.to_string())?;
        let _ = window.set_focus();
        Ok(())
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        Ok(())
    }
}

/// Ensures the single `"main"` desktop window stays full-sized and resizable (`min 780x540`)
/// across both `"launcher"` and `"workspace"` modes without shrinking into a fixed dialog.
///
/// On mobile targets, validates the mode name and returns `Ok(())` as a safe no-op.
///
/// # Arguments
/// * `window` - Tauri window handle invoking the command.
/// * `mode` - Target layout mode: `"launcher"` or `"workspace"`.
///
/// # Returns
/// `Ok(())` once the window constraints have been verified.
///
/// # Errors
/// Returns `Err` if `mode` is unrecognized or desktop window configuration fails.
#[tauri::command]
pub fn window_set_mode(window: tauri::Window, mode: String) -> Result<(), String> {
    #[cfg(desktop)]
    {
        match mode.as_str() {
            "launcher" | "workspace" => {
                window.set_resizable(true).map_err(|e| e.to_string())?;
                let _ = window.set_max_size(None::<tauri::Size>);
                let _ = window.set_min_size(Some(tauri::Size::Logical(tauri::LogicalSize::new(
                    780.0, 540.0,
                ))));
                Ok(())
            }
            _ => Err(format!("Unknown window mode: {mode}")),
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = window;
        match mode.as_str() {
            "launcher" | "workspace" => Ok(()),
            _ => Err(format!("Unknown window mode: {mode}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_allowed_external_url_schemes() {
        assert!(validate_external_url("https://example.com/docs").is_ok());
        assert!(validate_external_url("http://localhost:8080/test").is_ok());
        assert!(validate_external_url("mailto:user@example.com").is_ok());
    }

    #[test]
    fn rejects_dangerous_external_url_schemes() {
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("data:text/html,<h1>x</h1>").is_err());
        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("https://example.com/\nfoo").is_err());
    }
}
