//! Built-in Browser Child WebView Manager for Open Vault.
//!
//! On desktop targets (`#[cfg(desktop)]`), manages isolated child `tauri::Webview`
//! instances attached directly to the single `"main"` window via `Window::add_child`.
//! Child webviews are created with labels of the form `browser-<session_id>` and have
//! NO Tauri capabilities assigned in `capabilities/default.json`, ensuring untrusted
//! remote websites cannot invoke any host IPC commands.
//!
//! On Linux (`WebKit2GTK`), child webviews spawn on `about:blank`, install a native
//! `DocumentStart` `WebKitUserScript` and three split hash-cached `WebKitUserContentFilter`
//! bundles (core network, external subscriptions, and strict CSS2/CSS3 cosmetics), and
//! navigate to the target URL only once all active content filters are attached — eliminating
//! startup compile-vs-load races.
//!
//! On mobile targets (`#[cfg(not(desktop))]`), navigation degrades gracefully to
//! external browser delegation and returns clean no-op statuses so mobile builds
//! compile and function safely.

use crate::browser_shield::{
    delete_cached_filter_list, extract_filter_list_title, save_cached_filter_list,
    BrowserEngineConfig, CompiledBrowserShield, WebKitFilterBundle,
};
use futures_util::StreamExt;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, State};

#[cfg(desktop)]
use tauri::{Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl};

/// Logical geometry and visibility state of an embedded child browser webview.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserChildBounds {
    /// Logical X coordinate relative to the `"main"` window inner area.
    pub x: f64,
    /// Logical Y coordinate relative to the `"main"` window inner area.
    pub y: f64,
    /// Logical width in points.
    pub width: f64,
    /// Logical height in points.
    pub height: f64,
    /// Whether the child webview is currently visible.
    pub visible: bool,
}

/// Live per-session Shield block counters emitted exclusively to the `"main"` window.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserShieldStatsEvent {
    /// Logical browser tab session identifier.
    pub session_id: String,
    /// Total blocked requests, scripts, YouTube ad payloads, and hidden ad slots on the current page.
    pub total_blocked: u64,
    /// Native network / popup requests blocked by WebKit Content Blocker or Rust navigation guards.
    pub network_blocked: u64,
    /// Script-level blocked `fetch` / `XMLHttpRequest` / `sendBeacon` / DOM subresources.
    pub script_blocked: u64,
    /// Cosmetic ad containers detected and hidden on the active page.
    pub cosmetic_blocked: u64,
    /// YouTube ad placements, enforcement dialogs, and ad streams stripped or skipped.
    pub youtube_blocked: u64,
    /// Whether native WebKit content filters have finished compiling/attaching for this session.
    pub filters_ready: bool,
}

/// Live per-session navigation and loading state emitted exclusively to the `"main"` window.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNavStateEvent {
    /// Logical browser tab session identifier.
    pub session_id: String,
    /// Current top-level `http://` or `https://` URL.
    pub url: String,
    /// Optional document title reported by the embedded webview.
    pub title: Option<String>,
    /// Whether the webview is currently loading a page.
    pub is_loading: bool,
    /// Estimated load progress between `0.0` and `1.0`.
    pub progress: f64,
}

/// Internal per-session block counter accumulator.
#[derive(Debug, Clone, Default)]
#[cfg_attr(not(desktop), allow(dead_code))]
struct ShieldStats {
    network_blocked: u64,
    script_blocked: u64,
    cosmetic_blocked: u64,
    youtube_blocked: u64,
    filters_ready: bool,
}

/// Tracked metadata for an active embedded browser child webview.
#[derive(Debug, Clone)]
#[cfg_attr(not(desktop), allow(dead_code))]
struct TrackedBrowserSession {
    session_id: String,
    bounds: BrowserChildBounds,
    page_host: Option<String>,
    pending_url: Option<String>,
    filters_attached: bool,
    stats: ShieldStats,
}

struct CompiledShieldArtifacts {
    shield: CompiledBrowserShield,
    cached_init_script: String,
    cached_webkit_bundle: WebKitFilterBundle,
}

impl CompiledShieldArtifacts {
    fn compile(config: &BrowserEngineConfig) -> Self {
        let mut shield = CompiledBrowserShield::from_config(config);
        let cached_init_script = shield.build_init_script();
        let cached_webkit_bundle = shield.build_webkit_filter_bundles();
        shield.compact_after_compile();
        Self {
            shield,
            cached_init_script,
            cached_webkit_bundle,
        }
    }
}

struct BrowserManagerInner {
    sessions: HashMap<String, TrackedBrowserSession>,
    config: BrowserEngineConfig,
    compiled: Option<CompiledShieldArtifacts>,
    last_stats_emit: HashMap<String, Instant>,
}

impl BrowserManagerInner {
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn ensure_compiled(&mut self) -> &CompiledShieldArtifacts {
        let config = &self.config;
        self.compiled
            .get_or_insert_with(|| CompiledShieldArtifacts::compile(config))
    }

    #[cfg_attr(not(desktop), allow(dead_code))]
    fn release_compiled_if_idle(&mut self) {
        if self.sessions.is_empty() {
            self.compiled = None;
            self.sessions.shrink_to_fit();
            self.last_stats_emit.shrink_to_fit();
        }
    }
}

/// Managed Tauri state tracking active embedded browser child webview labels, geometry,
/// per-tab block counters, and lazily compiled Shield rules.
pub struct BrowserManager {
    inner: Mutex<BrowserManagerInner>,
}

impl Default for BrowserManager {
    fn default() -> Self {
        Self::new()
    }
}

impl BrowserManager {
    /// Creates an empty [`BrowserManager`] state instance with zero eager Shield allocations.
    ///
    /// Filter packs, WebKit content blocker JSON bundles, and the DocumentStart script are
    /// compiled lazily only when the user actually opens or configures the Built-in Browser,
    /// and are released automatically once all browser tabs are closed.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A new [`BrowserManager`] with no active child webviews and no compiled Shield buffers.
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(BrowserManagerInner {
                sessions: HashMap::new(),
                config: BrowserEngineConfig::default(),
                compiled: None,
                last_stats_emit: HashMap::new(),
            }),
        }
    }

    /// Registers or updates an active child webview label and its logical bounds.
    ///
    /// # Arguments
    /// * `label` - Full child webview label (`browser-<session_id>`).
    /// * `bounds` - Current logical geometry and visibility of the child webview.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn track(&self, label: String, bounds: BrowserChildBounds) {
        let session_id = label
            .strip_prefix("browser-")
            .unwrap_or(&label)
            .to_string();
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(prev) = guard.sessions.get_mut(&label) {
            prev.bounds = bounds;
        } else {
            guard.sessions.insert(
                label,
                TrackedBrowserSession {
                    session_id,
                    bounds,
                    page_host: None,
                    pending_url: None,
                    filters_attached: cfg!(not(target_os = "linux")),
                    stats: ShieldStats {
                        filters_ready: cfg!(not(target_os = "linux")),
                        ..ShieldStats::default()
                    },
                },
            );
        }
    }

    /// Updates the tracked top-level hostname for `label` (used for per-site Shield allowlisting).
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn set_page_host(&self, label: &str, page_host: Option<String>) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.sessions.get_mut(label) {
            entry.page_host = page_host;
        }
    }

    /// Stores a pending initial URL while WebKit2GTK filters are attaching.
    /// Returns `true` if the URL was deferred (filters not yet attached), `false` if ready to navigate now.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    fn defer_url_if_waiting_filters(&self, label: &str, url: String) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.sessions.get_mut(label) {
            if !entry.filters_attached {
                entry.pending_url = Some(url);
                return true;
            }
        }
        false
    }

    /// Sets the initial deferred URL for a newly spawned Linux webview before attaching filters.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    fn set_pending_url(&self, label: &str, url: String) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.sessions.get_mut(label) {
            entry.pending_url = Some(url);
            entry.filters_attached = false;
            entry.stats.filters_ready = false;
        }
    }

    /// Marks native WebKit filters ready for `label`, emits updated stats to `"main"`,
    /// and returns any deferred URL waiting to load.
    #[cfg(target_os = "linux")]
    fn mark_filters_ready(&self, app: &AppHandle, label: &str) -> Option<String> {
        let (pending, event) = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let entry = guard.sessions.get_mut(label)?;
            entry.filters_attached = true;
            entry.stats.filters_ready = true;
            let pending = entry.pending_url.take();
            let ev = build_stats_event(entry);
            (pending, ev)
        };
        let _ = app.emit_to("main", "browser:shield-stats", event);
        pending
    }

    /// Increments per-session block counters and emits a throttled `"browser:shield-stats"` event to `"main"`.
    #[cfg(desktop)]
    fn record_blocked(
        &self,
        app: &AppHandle,
        label: &str,
        network: u64,
        script: u64,
        cosmetic: u64,
        youtube: u64,
    ) {
        let event = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let inner = &mut *guard;
            let Some(entry) = inner.sessions.get_mut(label) else {
                return;
            };
            let prev_total = entry
                .stats
                .network_blocked
                .saturating_add(entry.stats.script_blocked)
                .saturating_add(entry.stats.cosmetic_blocked)
                .saturating_add(entry.stats.youtube_blocked);
            entry.stats.network_blocked = entry.stats.network_blocked.saturating_add(network);
            entry.stats.script_blocked = entry.stats.script_blocked.saturating_add(script);
            entry.stats.cosmetic_blocked = entry.stats.cosmetic_blocked.saturating_add(cosmetic);
            entry.stats.youtube_blocked = entry.stats.youtube_blocked.saturating_add(youtube);

            let now = Instant::now();
            let should_emit = prev_total == 0
                || inner
                    .last_stats_emit
                    .get(label)
                    .map(|prev| now.duration_since(*prev) >= Duration::from_millis(180))
                    .unwrap_or(true);
            if !should_emit {
                return;
            }
            let ev = build_stats_event(entry);
            inner.last_stats_emit.insert(label.to_string(), now);
            ev
        };
        let _ = app.emit_to("main", "browser:shield-stats", event);
    }

    /// Resets per-page block counters on a new top-level document load and notifies `"main"`.
    #[cfg(desktop)]
    fn reset_stats(&self, app: &AppHandle, label: &str) {
        let event = {
            let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(entry) = guard.sessions.get_mut(label) else {
                return;
            };
            entry.stats.network_blocked = 0;
            entry.stats.script_blocked = 0;
            entry.stats.cosmetic_blocked = 0;
            entry.stats.youtube_blocked = 0;
            build_stats_event(entry)
        };
        let _ = app.emit_to("main", "browser:shield-stats", event);
    }

    /// Updates the logical position and size of a tracked child webview while preserving visibility.
    ///
    /// # Arguments
    /// * `label` - Full child webview label (`browser-<session_id>`).
    /// * `x` - Logical X offset relative to `"main"`.
    /// * `y` - Logical Y offset relative to `"main"`.
    /// * `width` - Logical width in points.
    /// * `height` - Logical height in points.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn set_bounds(&self, label: &str, x: f64, y: f64, width: f64, height: f64) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.sessions.get_mut(label) {
            entry.bounds.x = x;
            entry.bounds.y = y;
            entry.bounds.width = width;
            entry.bounds.height = height;
        }
    }

    /// Updates the visibility state of a tracked child webview.
    ///
    /// # Arguments
    /// * `label` - Full child webview label (`browser-<session_id>`).
    /// * `visible` - Whether the child webview is currently visible.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn set_visible(&self, label: &str, visible: bool) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = guard.sessions.get_mut(label) {
            entry.bounds.visible = visible;
        }
    }

    /// Marks all tracked child webviews as hidden (`visible = false`).
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn hide_all(&self) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        for entry in guard.sessions.values_mut() {
            entry.bounds.visible = false;
        }
    }

    /// Removes a child webview label from the manager and releases compiled Shield buffers
    /// when no embedded browser sessions remain active.
    ///
    /// # Arguments
    /// * `label` - Full child webview label to untrack.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn untrack(&self, label: &str) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.sessions.remove(label);
        guard.last_stats_emit.remove(label);
        guard.release_compiled_if_idle();
    }

    /// Returns a snapshot of all tracked child webview labels.
    ///
    /// # Returns
    /// A vector of child webview labels currently managed by this instance.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn list_labels(&self) -> Vec<String> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.sessions.keys().cloned().collect()
    }

    /// Drains and returns all tracked child webview labels, releasing compiled Shield memory.
    ///
    /// # Returns
    /// A vector containing all previously tracked labels.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn drain_labels(&self) -> Vec<String> {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        guard.last_stats_emit.clear();
        let labels = guard.sessions.drain().map(|(label, _)| label).collect();
        guard.release_compiled_if_idle();
        labels
    }

    /// Returns all tracked child webviews currently marked visible, sorted by label.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A lexicographically sorted vector of `(label, BrowserChildBounds)` pairs where `visible == true`.
    pub fn visible_children(&self) -> Vec<(String, BrowserChildBounds)> {
        let guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut visible: Vec<(String, BrowserChildBounds)> = guard
            .sessions
            .iter()
            .filter(|(_, session)| session.bounds.visible)
            .map(|(label, session)| (label.clone(), session.bounds))
            .collect();
        visible.sort_by(|a, b| a.0.cmp(&b.0));
        visible
    }

    /// Applies a pre-compiled Shield bundle + config snapshot into manager state.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn commit_compiled_config(
        &self,
        next_config: BrowserEngineConfig,
        next_shield: CompiledBrowserShield,
        init_script: String,
        webkit_bundle: WebKitFilterBundle,
    ) -> (bool, Vec<String>) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let profile_changed = guard.config.incognito != next_config.incognito
            || guard.config.user_agent != next_config.user_agent;
        guard.config = next_config;
        guard.compiled = Some(CompiledShieldArtifacts {
            shield: next_shield,
            cached_init_script: init_script,
            cached_webkit_bundle: webkit_bundle,
        });

        let labels = if profile_changed {
            guard.last_stats_emit.clear();
            guard.sessions.drain().map(|(k, _)| k).collect()
        } else {
            guard.sessions.keys().cloned().collect()
        };
        (profile_changed, labels)
    }

    /// Evaluates whether a navigation inside `label` should be permitted.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn should_allow_navigation(&self, label: &str, target_url: &tauri::Url) -> bool {
        if target_url.scheme() == "about" {
            return true;
        }
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let page_host = guard
            .sessions
            .get(label)
            .and_then(|s| s.page_host.clone());
        let compiled = guard.ensure_compiled();
        !compiled
            .shield
            .should_block_url(target_url, page_host.as_deref())
    }

    /// Evaluates whether a failed subresource URI matches the compiled Shield (used on Linux
    /// to verify native network blocks).
    #[cfg(target_os = "linux")]
    fn should_block_subresource(&self, label: &str, raw_uri: &str) -> bool {
        let Ok(parsed) = tauri::Url::parse(raw_uri) else {
            return false;
        };
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let page_host = guard
            .sessions
            .get(label)
            .and_then(|s| s.page_host.clone());
        let compiled = guard.ensure_compiled();
        compiled
            .shield
            .should_block_url(&parsed, page_host.as_deref())
    }

    /// Evaluates popup window requests against `block_popups` and the compiled Shield.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn evaluate_popup(&self, label: &str, target_url: &tauri::Url) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if guard.config.block_popups {
            return false;
        }
        match target_url.scheme() {
            "http" | "https" => {}
            _ => return false,
        }
        let page_host = guard
            .sessions
            .get(label)
            .and_then(|s| s.page_host.clone());
        let compiled = guard.ensure_compiled();
        !compiled
            .shield
            .should_block_url(target_url, page_host.as_deref())
    }

    /// Snapshots cached creation-time config, Shield initialization script,
    /// and split native WebKit Content Blocker bundle without re-serializing JSON.
    #[cfg_attr(not(desktop), allow(dead_code))]
    fn snapshot_creation_profile(&self) -> (bool, Option<String>, String, WebKitFilterBundle, bool) {
        let mut guard = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let incognito = guard.config.incognito;
        let user_agent = guard.config.user_agent.clone();
        let compiled = guard.ensure_compiled();
        (
            incognito,
            user_agent,
            compiled.cached_init_script.clone(),
            compiled.cached_webkit_bundle.clone(),
            compiled.shield.is_adblock_enabled(),
        )
    }
}

/// Builds a serializable [`BrowserShieldStatsEvent`] snapshot from a tracked session.
#[cfg(desktop)]
fn build_stats_event(entry: &TrackedBrowserSession) -> BrowserShieldStatsEvent {
    let s = &entry.stats;
    BrowserShieldStatsEvent {
        session_id: entry.session_id.clone(),
        total_blocked: s
            .network_blocked
            .saturating_add(s.script_blocked)
            .saturating_add(s.cosmetic_blocked)
            .saturating_add(s.youtube_blocked),
        network_blocked: s.network_blocked,
        script_blocked: s.script_blocked,
        cosmetic_blocked: s.cosmetic_blocked,
        youtube_blocked: s.youtube_blocked,
        filters_ready: s.filters_ready,
    }
}

/// Result returned after navigating or spawning a built-in browser session.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserNavResult {
    /// Logical session identifier provided by the frontend tab/pane.
    pub session_id: String,
    /// Underlying child webview label (`browser-<session_id>`).
    pub label: String,
    /// Validated and normalized target URL.
    pub url: String,
    /// Presentation mode: `"embedded"` on desktop or `"external"` on mobile fallback.
    pub mode: String,
    /// Whether the child webview is currently visible.
    pub visible: bool,
}

/// Validates a browser session ID and derives its isolated child webview label.
///
/// # Arguments
/// * `session_id` - Caller-supplied logical session identifier.
///
/// # Returns
/// `Ok(label)` formatted as `browser-<session_id>`.
///
/// # Errors
/// Returns `Err` if `session_id` is empty, longer than 64 chars, or contains invalid characters.
fn session_label(session_id: &str) -> Result<String, String> {
    let trimmed = session_id.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err("Browser session_id must be between 1 and 64 characters.".into());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(
            "Browser session_id may only contain ASCII letters, digits, '-' and '_'.".into(),
        );
    }
    Ok(format!("browser-{trimmed}"))
}

/// Validates that a browser URL uses strictly `http://` or `https://`.
///
/// # Arguments
/// * `raw_url` - Target web URL string.
///
/// # Returns
/// `Ok(Url)` parsed and verified to use `http` or `https`.
///
/// # Errors
/// Returns `Err` if parsing fails or the URL scheme is not `http`/`https`.
fn parse_browser_url(raw_url: &str) -> Result<tauri::Url, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err("Browser URL cannot be empty.".into());
    }
    let parsed = tauri::Url::parse(trimmed).map_err(|e| format!("Invalid browser URL: {e}"))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        scheme => Err(format!(
            "Disallowed browser URL scheme '{scheme}'. Only http:// and https:// are permitted."
        )),
    }
}

/// Navigates an existing embedded browser child webview or spawns a new one attached to `"main"`.
///
/// On desktop Linux (`WebKit2GTK`), newly spawned child webviews start on `about:blank`, attach
/// all split `WebKitUserContentFilter`s and the native `DocumentStart` `WebKitUserScript` first,
/// and navigate to `url` only once filters are ready. On non-Linux desktop targets, uses Tauri's
/// `initialization_script_for_all_frames`. On mobile, delegates to the external OS browser.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
/// * `session_id` - Unique identifier for the browser tab/session.
/// * `url` - Target `http://` or `https://` URL.
/// * `x` - Logical X offset relative to the `"main"` window content area.
/// * `y` - Logical Y offset relative to the `"main"` window content area.
/// * `width` - Logical width in points.
/// * `height` - Logical height in points.
/// * `visible` - Whether the child webview should be shown immediately.
///
/// # Returns
/// `Ok(BrowserNavResult)` describing the active browser session state.
///
/// # Errors
/// Returns `Err` if `session_id` or `url` is invalid, `"main"` window is unavailable,
/// or child webview creation/navigation fails.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn browser_navigate(
    app: AppHandle,
    state: State<'_, BrowserManager>,
    session_id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    visible: bool,
) -> Result<BrowserNavResult, String> {
    let label = session_label(&session_id)?;
    let parsed_url = parse_browser_url(&url)?;
    let normalized_url = parsed_url.to_string();

    #[cfg(desktop)]
    {
        let top_host = parsed_url.host_str().map(|h| h.to_ascii_lowercase());
        let safe_w = width.max(1.0);
        let safe_h = height.max(1.0);
        let pos = LogicalPosition::new(x, y);
        let size = LogicalSize::new(safe_w, safe_h);
        let bounds = BrowserChildBounds {
            x,
            y,
            width: safe_w,
            height: safe_h,
            visible,
        };

        if let Some(existing) = app.get_webview(&label) {
            state.track(label.clone(), bounds);
            state.set_page_host(&label, top_host);
            state.reset_stats(&app, &label);

            let deferred = {
                #[cfg(target_os = "linux")]
                {
                    state.defer_url_if_waiting_filters(&label, normalized_url.clone())
                }
                #[cfg(not(target_os = "linux"))]
                {
                    false
                }
            };

            if !deferred {
                existing
                    .navigate(parsed_url)
                    .map_err(|e| format!("Failed navigating browser webview '{label}': {e}"))?;
            }
            existing
                .set_position(pos)
                .map_err(|e| format!("Failed positioning browser webview '{label}': {e}"))?;
            existing
                .set_size(size)
                .map_err(|e| format!("Failed resizing browser webview '{label}': {e}"))?;
            if visible {
                existing
                    .show()
                    .map_err(|e| format!("Failed showing browser webview '{label}': {e}"))?;
            } else {
                existing
                    .hide()
                    .map_err(|e| format!("Failed hiding browser webview '{label}': {e}"))?;
            }
        } else {
            let main_window = app
                .get_window("main")
                .ok_or_else(|| "Main window is not available for embedded browser.".to_string())?;
            state.track(label.clone(), bounds);
            state.set_page_host(&label, top_host);

            let (incognito, user_agent, init_script, webkit_bundle, adblock_enabled) =
                state.snapshot_creation_profile();
            let app_for_nav = app.clone();
            let label_for_nav = label.clone();
            let app_for_popup = app.clone();
            let label_for_popup = label.clone();

            // On Linux WebKit2GTK, spawn on `about:blank` so target_url NEVER races against
            // native content filter compilation/loading.
            #[cfg(target_os = "linux")]
            let initial_url = tauri::Url::parse("about:blank").unwrap_or_else(|_| parsed_url.clone());
            #[cfg(not(target_os = "linux"))]
            let initial_url = parsed_url.clone();

            let mut builder =
                tauri::webview::WebviewBuilder::new(&label, WebviewUrl::External(initial_url))
                    .on_navigation(move |nav_url| {
                        let allowed = app_for_nav
                            .state::<BrowserManager>()
                            .should_allow_navigation(&label_for_nav, nav_url);
                        if !allowed {
                            app_for_nav.state::<BrowserManager>().record_blocked(
                                &app_for_nav,
                                &label_for_nav,
                                1,
                                0,
                                0,
                                0,
                            );
                        }
                        allowed
                    })
                    .on_new_window(move |popup_url, _features| {
                        let allowed = app_for_popup
                            .state::<BrowserManager>()
                            .evaluate_popup(&label_for_popup, &popup_url);
                        if allowed {
                            if let Some(wv) = app_for_popup.get_webview(&label_for_popup) {
                                let _ = wv.navigate(popup_url);
                            }
                        } else {
                            app_for_popup.state::<BrowserManager>().record_blocked(
                                &app_for_popup,
                                &label_for_popup,
                                1,
                                0,
                                0,
                                0,
                            );
                        }
                        tauri::webview::NewWindowResponse::Deny
                    });

            // Non-Linux desktop targets inject the Shield script via Tauri's WebviewBuilder.
            // Linux injects it natively as a DocumentStart `WebKitUserScript` before loading target_url.
            #[cfg(not(target_os = "linux"))]
            {
                builder = builder.initialization_script_for_all_frames(init_script.clone());
            }

            if incognito {
                builder = builder.incognito(true);
            }
            if let Some(ua) = user_agent.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                builder = builder.user_agent(ua);
            }

            #[cfg(target_os = "linux")]
            state.set_pending_url(&label, normalized_url.clone());

            let child = main_window
                .add_child(builder, pos, size)
                .map_err(|e| format!("Failed creating embedded browser webview '{label}': {e}"))?;

            #[cfg(target_os = "linux")]
            bootstrap_linux_webview(
                &app,
                &child,
                label.clone(),
                session_id.clone(),
                init_script,
                webkit_bundle,
                adblock_enabled,
            );
            #[cfg(not(target_os = "linux"))]
            let _ = (webkit_bundle, adblock_enabled);

            if !visible {
                let _ = child.hide();
            }
        }

        Ok(BrowserNavResult {
            session_id,
            label,
            url: normalized_url,
            mode: "embedded".into(),
            visible,
        })
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, state, x, y, width, height, visible);
        let _ = crate::window::open_external_url(normalized_url.clone());
        Ok(BrowserNavResult {
            session_id,
            label,
            url: normalized_url,
            mode: "external".into(),
            visible: false,
        })
    }
}

/// Updates the logical position and dimensions of an embedded browser child webview.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
/// * `session_id` - Browser session identifier.
/// * `x` - Logical X offset relative to `"main"`.
/// * `y` - Logical Y offset relative to `"main"`.
/// * `width` - Logical width in points.
/// * `height` - Logical height in points.
///
/// # Returns
/// `Ok(())` once bounds have been updated (or on mobile no-op).
///
/// # Errors
/// Returns `Err` if `session_id` is invalid or the desktop webview fails to reposition/resize.
#[tauri::command]
pub fn browser_set_bounds(
    app: AppHandle,
    state: State<'_, BrowserManager>,
    session_id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let label = session_label(&session_id)?;

    #[cfg(desktop)]
    {
        let safe_w = width.max(1.0);
        let safe_h = height.max(1.0);
        if let Some(wv) = app.get_webview(&label) {
            wv.set_position(LogicalPosition::new(x, y))
                .map_err(|e| format!("Failed setting browser position: {e}"))?;
            wv.set_size(LogicalSize::new(safe_w, safe_h))
                .map_err(|e| format!("Failed setting browser size: {e}"))?;
            state.set_bounds(&label, x, y, safe_w, safe_h);
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, state, label, x, y, width, height);
        Ok(())
    }
}

/// Shows or hides a single embedded browser child webview.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
/// * `session_id` - Browser session identifier.
/// * `visible` - `true` to show the child webview, `false` to hide it.
///
/// # Returns
/// `Ok(())` once visibility has been updated.
///
/// # Errors
/// Returns `Err` if `session_id` is invalid or the desktop webview visibility call fails.
#[tauri::command]
pub fn browser_set_visible(
    app: AppHandle,
    state: State<'_, BrowserManager>,
    session_id: String,
    visible: bool,
) -> Result<(), String> {
    let label = session_label(&session_id)?;

    #[cfg(desktop)]
    {
        if let Some(wv) = app.get_webview(&label) {
            if visible {
                wv.show()
                    .map_err(|e| format!("Failed showing browser webview: {e}"))?;
            } else {
                wv.hide()
                    .map_err(|e| format!("Failed hiding browser webview: {e}"))?;
            }
            state.set_visible(&label, visible);
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, state, label, visible);
        Ok(())
    }
}

/// Hides all active embedded browser child webviews (useful when opening modal overlays).
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
///
/// # Returns
/// `Ok(())` once all tracked child webviews have been hidden.
///
/// # Errors
/// Never fails under normal operation; returns `Err` only if an unrecoverable platform error occurs.
#[tauri::command]
pub fn browser_hide_all(app: AppHandle, state: State<'_, BrowserManager>) -> Result<(), String> {
    #[cfg(desktop)]
    {
        for label in state.list_labels() {
            if let Some(wv) = app.get_webview(&label) {
                let _ = wv.hide();
            }
        }
        state.hide_all();
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, state);
        Ok(())
    }
}

/// Reloads the current page inside an embedded browser child webview.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `session_id` - Browser session identifier.
///
/// # Returns
/// `Ok(())` once reload is triggered.
///
/// # Errors
/// Returns `Err` if `session_id` is invalid or evaluating reload fails.
#[tauri::command]
pub fn browser_reload(app: AppHandle, session_id: String) -> Result<(), String> {
    let label = session_label(&session_id)?;

    #[cfg(desktop)]
    {
        if let Some(wv) = app.get_webview(&label) {
            app.state::<BrowserManager>().reset_stats(&app, &label);
            wv.eval("window.location.reload()")
                .map_err(|e| format!("Failed reloading browser webview: {e}"))?;
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, label);
        Ok(())
    }
}

/// Navigates backward or forward in an embedded browser child webview's session history.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `session_id` - Browser session identifier.
/// * `direction` - Either `"back"` or `"forward"`.
///
/// # Returns
/// `Ok(())` once the history navigation script is evaluated.
///
/// # Errors
/// Returns `Err` if `session_id` or `direction` is invalid, or script evaluation fails.
#[tauri::command]
pub fn browser_nav_history(
    app: AppHandle,
    session_id: String,
    direction: String,
) -> Result<(), String> {
    let label = session_label(&session_id)?;
    let script = match direction.trim() {
        "back" => "window.history.back()",
        "forward" => "window.history.forward()",
        other => {
            return Err(format!(
                "Invalid history direction '{other}'. Expected 'back' or 'forward'."
            ))
        }
    };

    #[cfg(desktop)]
    {
        if let Some(wv) = app.get_webview(&label) {
            wv.eval(script)
                .map_err(|e| format!("Failed navigating browser history: {e}"))?;
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, label, script);
        Ok(())
    }
}

/// Silences media, stops loading, tears down the backing web process on Linux, and closes
/// an embedded child browser webview so audio or background scripts never outlive a closed tab.
#[cfg(desktop)]
fn destroy_browser_webview(wv: &tauri::Webview) -> Result<(), String> {
    let _ = wv.hide();
    let _ = wv.eval(
        "try { document.querySelectorAll('audio,video').forEach(function(m){ m.pause(); m.muted = true; m.src = ''; m.load(); }); } catch (_) {}",
    );

    #[cfg(target_os = "linux")]
    {
        use webkit2gtk::{WebContextExt, WebViewExt};
        let _ = wv.with_webview(|platform_wv| {
            let inner = platform_wv.inner();
            inner.set_is_muted(true);
            inner.stop_loading();
            inner.load_uri("about:blank");
            if let Some(ctx) = inner.context() {
                ctx.clear_cache();
            }
            inner.terminate_web_process();
        });
    }

    #[cfg(not(target_os = "linux"))]
    {
        if let Ok(blank) = tauri::Url::parse("about:blank") {
            let _ = wv.navigate(blank);
        }
    }

    wv.close().map_err(|e| e.to_string())
}

/// Closes and destroys a single embedded browser child webview.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
/// * `session_id` - Browser session identifier to close.
///
/// # Returns
/// `Ok(())` once the child webview is closed and untracked.
///
/// # Errors
/// Returns `Err` if `session_id` is invalid or closing the webview fails.
#[tauri::command]
pub fn browser_close(
    app: AppHandle,
    state: State<'_, BrowserManager>,
    session_id: String,
) -> Result<(), String> {
    let label = session_label(&session_id)?;

    #[cfg(desktop)]
    {
        state.untrack(&label);
        if let Some(wv) = app.get_webview(&label) {
            destroy_browser_webview(&wv)
                .map_err(|e| format!("Failed closing browser webview '{label}': {e}"))?;
        }
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (app, state, label);
        Ok(())
    }
}

/// Bounded delta payload posted safely by the injected `DocumentStart` script over
/// `window.webkit.messageHandlers.ovShield`.
#[cfg(target_os = "linux")]
#[derive(serde::Deserialize)]
struct JsShieldDelta {
    #[serde(default)]
    network: u64,
    #[serde(default)]
    script: u64,
    #[serde(default)]
    cosmetic: u64,
    #[serde(default)]
    youtube: u64,
}

/// Shared GTK main-thread completion gate that triggers `webview.load_uri(pending_url)`
/// only after all split `WebKitUserContentFilter` entries have finished loading/compiling.
#[cfg(target_os = "linux")]
struct FilterAttachGate {
    remaining: std::cell::Cell<usize>,
    webview: Option<webkit2gtk::WebView>,
    app: AppHandle,
    label: Option<String>,
}

#[cfg(target_os = "linux")]
impl FilterAttachGate {
    fn mark_one_done(&self) {
        let rem = self.remaining.get();
        if rem == 0 {
            return;
        }
        let next = rem - 1;
        self.remaining.set(next);
        if next == 0 {
            if let (Some(wv), Some(label)) = (&self.webview, &self.label) {
                if let Some(pending_url) = self
                    .app
                    .state::<BrowserManager>()
                    .mark_filters_ready(&self.app, label)
                {
                    use webkit2gtk::WebViewExt;
                    wv.load_uri(&pending_url);
                }
            }
        }
    }
}

/// Context passed across GIO async `load` -> fallback `save` callbacks on the GTK main thread.
#[cfg(target_os = "linux")]
struct FilterStoreOpCtx {
    manager: Option<webkit2gtk::UserContentManager>,
    store: *mut webkit2gtk::ffi::WebKitUserContentFilterStore,
    filter_id_c: std::ffi::CString,
    filter_id_str: String,
    filter_json: String,
    saved_bytes: Option<webkit2gtk::glib::Bytes>,
    gate: Option<std::rc::Rc<FilterAttachGate>>,
}

#[cfg(target_os = "linux")]
impl Drop for FilterStoreOpCtx {
    fn drop(&mut self) {
        if !self.store.is_null() {
            unsafe {
                webkit2gtk::glib::gobject_ffi::g_object_unref(
                    self.store as *mut webkit2gtk::glib::gobject_ffi::GObject,
                );
            }
            self.store = std::ptr::null_mut();
        }
    }
}

/// Loads a hash-keyed `WebKitUserContentFilter` from disk cache first, falling back to
/// compiling & saving it only on a cache miss.
#[cfg(target_os = "linux")]
fn load_or_save_webkit_filter(
    store_dir: &std::path::Path,
    manager: Option<webkit2gtk::UserContentManager>,
    entry: &crate::browser_shield::WebKitFilterEntry,
    gate: Option<std::rc::Rc<FilterAttachGate>>,
) {
    use std::ffi::{c_void, CString};
    use std::ptr;
    use webkit2gtk::glib::translate::ToGlibPtr;
    use webkit2gtk::{ffi, gio, glib};

    if !entry.is_non_empty() {
        if let Some(g) = gate {
            g.mark_one_done();
        }
        return;
    }

    let Ok(store_path_c) = CString::new(store_dir.to_string_lossy().as_bytes()) else {
        if let Some(g) = gate {
            g.mark_one_done();
        }
        return;
    };
    let Ok(filter_id_c) = CString::new(entry.id.as_bytes()) else {
        if let Some(g) = gate {
            g.mark_one_done();
        }
        return;
    };

    unsafe extern "C" fn on_filter_saved(
        _source: *mut glib::gobject_ffi::GObject,
        res: *mut gio::ffi::GAsyncResult,
        user_data: *mut c_void,
    ) {
        let ctx = Box::from_raw(user_data as *mut FilterStoreOpCtx);
        let mut err: *mut glib::ffi::GError = ptr::null_mut();
        let filter = ffi::webkit_user_content_filter_store_save_finish(ctx.store, res, &mut err);
        if !filter.is_null() {
            if let Some(ref mgr) = ctx.manager {
                let mgr_ptr: *mut ffi::WebKitUserContentManager = mgr.to_glib_none().0;
                ffi::webkit_user_content_manager_add_filter(mgr_ptr, filter);
            }
            ffi::webkit_user_content_filter_unref(filter);
        } else if !err.is_null() {
            let msg = std::ffi::CStr::from_ptr((*err).message).to_string_lossy();
            eprintln!(
                "[open-vault-shield] WebKit content filter '{}' compile error: {msg}",
                ctx.filter_id_str
            );
            glib::ffi::g_error_free(err);
        }
        if let Some(ref g) = ctx.gate {
            g.mark_one_done();
        }
        // `ctx` drops here, cleanly unreffing `store` and freeing `saved_bytes` & `filter_id_c`.
    }

    unsafe extern "C" fn on_filter_loaded(
        _source: *mut glib::gobject_ffi::GObject,
        res: *mut gio::ffi::GAsyncResult,
        user_data: *mut c_void,
    ) {
        let mut ctx = Box::from_raw(user_data as *mut FilterStoreOpCtx);
        let mut err: *mut glib::ffi::GError = ptr::null_mut();
        let filter = ffi::webkit_user_content_filter_store_load_finish(ctx.store, res, &mut err);
        if !filter.is_null() {
            if let Some(ref mgr) = ctx.manager {
                let mgr_ptr: *mut ffi::WebKitUserContentManager = mgr.to_glib_none().0;
                ffi::webkit_user_content_manager_add_filter(mgr_ptr, filter);
            }
            ffi::webkit_user_content_filter_unref(filter);
            if let Some(ref g) = ctx.gate {
                g.mark_one_done();
            }
            return;
        }
        if !err.is_null() {
            // Normal cache miss on first compilation of this config hash; free quietly and compile.
            glib::ffi::g_error_free(err);
        }

        let bytes = glib::Bytes::from_owned(std::mem::take(&mut ctx.filter_json).into_bytes());
        let bytes_ptr: *mut glib::ffi::GBytes = bytes.to_glib_none().0;
        ctx.saved_bytes = Some(bytes);
        let store = ctx.store;
        let id_ptr = ctx.filter_id_c.as_ptr();
        let raw_ctx = Box::into_raw(ctx) as *mut c_void;
        ffi::webkit_user_content_filter_store_save(
            store,
            id_ptr,
            bytes_ptr,
            ptr::null_mut(),
            Some(on_filter_saved),
            raw_ctx,
        );
    }

    unsafe {
        let store = ffi::webkit_user_content_filter_store_new(store_path_c.as_ptr());
        if store.is_null() {
            if let Some(g) = gate {
                g.mark_one_done();
            }
            return;
        }
        let ctx = Box::new(FilterStoreOpCtx {
            manager,
            store,
            filter_id_c,
            filter_id_str: entry.id.clone(),
            filter_json: entry.json.clone(),
            saved_bytes: None,
            gate,
        });
        let id_ptr = ctx.filter_id_c.as_ptr();
        let raw_ctx = Box::into_raw(ctx) as *mut c_void;
        ffi::webkit_user_content_filter_store_load(
            store,
            id_ptr,
            ptr::null_mut(),
            Some(on_filter_loaded),
            raw_ctx,
        );
    }
}

/// Purges stale `ContentRuleList-*` files in `store_dir` that do not match the current active
/// bundle IDs so disk cache never accumulates multi-megabyte orphaned DFAs.
#[cfg(target_os = "linux")]
fn prune_stale_compiled_filters(
    store_dir: &std::path::Path,
    active: &[crate::browser_shield::WebKitFilterEntry],
) {
    let keep_names: std::collections::HashSet<String> = active
        .iter()
        .map(|e| format!("ContentRuleList-{}", e.id))
        .collect();
    let Ok(entries) = std::fs::read_dir(store_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str.starts_with("ContentRuleList-") && !keep_names.contains(name_str.as_ref()) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Pre-warms (loads or compiles to disk cache) all active split WebKit filters on the GTK main
/// thread so opening the Built-in Browser tab attaches filters instantaneously.
#[cfg(target_os = "linux")]
fn prewarm_native_filters(app: &AppHandle, bundle: WebKitFilterBundle, enabled: bool) {
    if !enabled {
        return;
    }
    let active: Vec<crate::browser_shield::WebKitFilterEntry> =
        bundle.active_entries().into_iter().cloned().collect();
    if active.is_empty() {
        return;
    }
    let store_dir = crate::browser_shield::filter_cache_dir().join("webkit-compiled");
    let _ = std::fs::create_dir_all(&store_dir);
    prune_stale_compiled_filters(&store_dir, &active);

    let _ = app.run_on_main_thread(move || {
        for entry in &active {
            load_or_save_webkit_filter(&store_dir, None, entry, None);
        }
    });
}

/// Bootstraps a newly created Linux WebKit2GTK child webview:
/// 1. Installs the native `DocumentStart` `WebKitUserScript` for all frames.
/// 2. Registers the safe bounded `ovShield` script message handler (no Tauri IPC).
/// 3. Connects WebKit navigation, progress, and resource-blocked signals to `"main"` events.
/// 4. Attaches all three split `WebKitUserContentFilter`s (cached by hash) and loads the
///    deferred `target_url` only once every filter is attached.
#[cfg(target_os = "linux")]
fn bootstrap_linux_webview(
    app: &AppHandle,
    wv: &tauri::Webview,
    label: String,
    session_id: String,
    init_script: String,
    bundle: WebKitFilterBundle,
    enabled: bool,
) {
    use std::cell::Cell;
    use std::rc::Rc;
    use webkit2gtk::{
        CacheModel, LoadEvent, UserContentInjectedFrames, UserContentManagerExt, UserScript,
        UserScriptInjectionTime, WebContextExt, WebResourceExt, WebViewExt,
    };

    let app_clone = app.clone();
    let store_dir = crate::browser_shield::filter_cache_dir().join("webkit-compiled");
    let _ = std::fs::create_dir_all(&store_dir);

    let _ = wv.with_webview(move |platform_wv| {
        let webview = platform_wv.inner();

        // Keep child browser resource caches bounded while preserving full web/media capabilities.
        if let Some(ctx) = webview.context() {
            ctx.set_cache_model(CacheModel::DocumentBrowser);
        }

        // 1. Attach DocumentStart UserScript (TopFrame only: native C++ Content Blockers
        //    already protect all subframes without duplicating JS heaps per iframe)
        if let Some(manager) = webview.user_content_manager() {
            let user_script = UserScript::new(
                &init_script,
                UserContentInjectedFrames::TopFrame,
                UserScriptInjectionTime::Start,
                &[],
                &[],
            );
            manager.add_script(&user_script);

            if manager.register_script_message_handler("ovShield") {
                let app_for_msg = app_clone.clone();
                let label_for_msg = label.clone();
                manager.connect_script_message_received(Some("ovShield"), move |_mgr, js_res| {
                    if let Some(val) = js_res.js_value() {
                        let raw = val.to_string();
                        if let Ok(delta) = serde_json::from_str::<JsShieldDelta>(&raw) {
                            let net = delta.network.min(50);
                            let scr = delta.script.min(50);
                            let cos = delta.cosmetic.min(50);
                            let yt = delta.youtube.min(50);
                            if net > 0 || scr > 0 || cos > 0 || yt > 0 {
                                app_for_msg.state::<BrowserManager>().record_blocked(
                                    &app_for_msg,
                                    &label_for_msg,
                                    net,
                                    scr,
                                    cos,
                                    yt,
                                );
                            }
                        }
                    }
                });
            }
        }

        // Helper closure to emit live navigation state strictly to `"main"`
        let emit_nav = |view: &webkit2gtk::WebView, app_h: &AppHandle, sid: &str| {
            let Some(uri) = view.uri() else {
                return;
            };
            let uri_str = uri.as_str();
            if !uri_str.starts_with("http://") && !uri_str.starts_with("https://") {
                return;
            }
            let title = view
                .title()
                .map(|t| t.to_string())
                .filter(|t| !t.trim().is_empty());
            let _ = app_h.emit_to(
                "main",
                "browser:nav-state",
                BrowserNavStateEvent {
                    session_id: sid.to_string(),
                    url: uri_str.to_string(),
                    title,
                    is_loading: view.is_loading(),
                    progress: view.estimated_load_progress(),
                },
            );
        };

        // 2. Connect load-changed, uri, and progress signals for live omnibox/loading bar sync
        {
            let app_lc = app_clone.clone();
            let label_lc = label.clone();
            let sid_lc = session_id.clone();
            webview.connect_load_changed(move |view, event| {
                if let Some(uri) = view.uri() {
                    let uri_str = uri.as_str();
                    if uri_str.starts_with("http://") || uri_str.starts_with("https://") {
                        if let Ok(parsed) = tauri::Url::parse(uri_str) {
                            let host = parsed.host_str().map(|h| h.to_ascii_lowercase());
                            app_lc.state::<BrowserManager>().set_page_host(&label_lc, host);
                        }
                        if matches!(event, LoadEvent::Started) {
                            app_lc.state::<BrowserManager>().reset_stats(&app_lc, &label_lc);
                        }
                        emit_nav(view, &app_lc, &sid_lc);
                    }
                }
            });
        }
        {
            let app_uri = app_clone.clone();
            let label_uri = label.clone();
            let sid_uri = session_id.clone();
            webview.connect_uri_notify(move |view| {
                if let Some(uri) = view.uri() {
                    let uri_str = uri.as_str();
                    if uri_str.starts_with("http://") || uri_str.starts_with("https://") {
                        if let Ok(parsed) = tauri::Url::parse(uri_str) {
                            let host = parsed.host_str().map(|h| h.to_ascii_lowercase());
                            app_uri
                                .state::<BrowserManager>()
                                .set_page_host(&label_uri, host);
                        }
                        emit_nav(view, &app_uri, &sid_uri);
                    }
                }
            });
        }
        {
            let app_prog = app_clone.clone();
            let sid_prog = session_id.clone();
            let last_progress = Cell::new(-1.0_f64);
            let last_loading = Cell::new(false);
            webview.connect_estimated_load_progress_notify(move |view| {
                let p = view.estimated_load_progress();
                let loading = view.is_loading();
                let prev_p = last_progress.get();
                let prev_loading = last_loading.get();
                if loading != prev_loading || p >= 0.99 || (p - prev_p).abs() >= 0.15 {
                    last_progress.set(p);
                    last_loading.set(loading);
                    emit_nav(view, &app_prog, &sid_prog);
                }
            });
        }

        // 3. Count native WebKit Content Blocker subresource blocks via WebResource::failed
        //    Only attach `connect_failed` to resources that match our Shield rules so benign
        //    images, fonts, scripts, and YouTube video chunks incur ZERO closure/clone overhead.
        {
            let app_res = app_clone.clone();
            let label_res = label.clone();
            webview.connect_resource_load_started(move |_view, resource, _request| {
                let Some(res_uri) = resource.uri().map(|u| u.to_string()) else {
                    return;
                };
                if !res_uri.starts_with("http://") && !res_uri.starts_with("https://") {
                    return;
                }
                if !app_res
                    .state::<BrowserManager>()
                    .should_block_subresource(&label_res, &res_uri)
                {
                    return;
                }
                let app_fail = app_res.clone();
                let label_fail = label_res.clone();
                resource.connect_failed(move |_res, err| {
                    let msg = err.message().to_ascii_lowercase();
                    if msg.contains("content blocker")
                        || msg.contains("blocked")
                        || msg.contains("cancelled")
                    {
                        app_fail.state::<BrowserManager>().record_blocked(
                            &app_fail,
                            &label_fail,
                            1,
                            0,
                            0,
                            0,
                        );
                    }
                });
            });
        }

        // 4. Attach split WebKit content filters and gate initial `load_uri` until ready
        let Some(manager) = webview.user_content_manager() else {
            if let Some(pending) = app_clone
                .state::<BrowserManager>()
                .mark_filters_ready(&app_clone, &label)
            {
                webview.load_uri(&pending);
            }
            return;
        };

        manager.remove_all_filters();
        let active_entries: Vec<crate::browser_shield::WebKitFilterEntry> = if enabled {
            bundle.active_entries().into_iter().cloned().collect()
        } else {
            Vec::new()
        };

        if active_entries.is_empty() {
            if let Some(pending) = app_clone
                .state::<BrowserManager>()
                .mark_filters_ready(&app_clone, &label)
            {
                webview.load_uri(&pending);
            }
            return;
        }

        let gate = Rc::new(FilterAttachGate {
            remaining: Cell::new(active_entries.len()),
            webview: Some(webview),
            app: app_clone,
            label: Some(label),
        });

        for entry in &active_entries {
            load_or_save_webkit_filter(
                &store_dir,
                Some(manager.clone()),
                entry,
                Some(Rc::clone(&gate)),
            );
        }
    });
}

/// Replaces the native split WebKit2GTK filters and appends an updated DocumentStart script
/// on an already-running Linux child webview when Shield configuration changes.
#[cfg(target_os = "linux")]
fn update_linux_webview_filters(
    wv: &tauri::Webview,
    init_script: String,
    bundle: WebKitFilterBundle,
    enabled: bool,
) {
    use webkit2gtk::{
        UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime,
        WebViewExt,
    };

    let store_dir = crate::browser_shield::filter_cache_dir().join("webkit-compiled");
    let _ = std::fs::create_dir_all(&store_dir);

    let _ = wv.with_webview(move |platform_wv| {
        let Some(manager) = platform_wv.inner().user_content_manager() else {
            return;
        };
        manager.remove_all_filters();
        manager.remove_all_scripts();

        let user_script = UserScript::new(
            &init_script,
            UserContentInjectedFrames::TopFrame,
            UserScriptInjectionTime::Start,
            &[],
            &[],
        );
        manager.add_script(&user_script);

        if !enabled {
            return;
        }

        for entry in bundle.active_entries() {
            load_or_save_webkit_filter(&store_dir, Some(manager.clone()), entry, None);
        }
    });
}

/// Updates the Built-in Browser Shield rules and WebView profile configuration.
///
/// When `incognito` or `user_agent` changes on desktop, active child webviews are closed
/// so they re-instantiate with the updated creation-time WebView configuration. Otherwise,
/// the newly compiled Shield runtime configuration and split WebKit Content Blocker filters
/// are pre-warmed and pushed live to all active child webviews.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
/// * `config` - New [`BrowserEngineConfig`] preferences.
///
/// # Returns
/// `Ok(())` once the configuration has been compiled and applied.
///
/// # Errors
/// Never returns an error under normal operation.
#[tauri::command]
pub async fn browser_configure(
    app: AppHandle,
    state: State<'_, BrowserManager>,
    config: BrowserEngineConfig,
) -> Result<(), String> {
    // Compile filter lists and serialize WebKit JSON off the main/IPC thread so loading
    // large EasyList/ABPVN caches never causes UI stutter.
    let cfg_for_compile = config.clone();
    let (next_shield, init_script, live_script, webkit_bundle, adblock_enabled) =
        tauri::async_runtime::spawn_blocking(move || {
            let mut shield = CompiledBrowserShield::from_config(&cfg_for_compile);
            let init_script = shield.build_init_script();
            let live_script = shield.build_live_update_script();
            let webkit_bundle = shield.build_webkit_filter_bundles();
            let adblock_enabled = shield.is_adblock_enabled();
            shield.compact_after_compile();
            (shield, init_script, live_script, webkit_bundle, adblock_enabled)
        })
        .await
        .map_err(|e| format!("Shield compilation task error: {e}"))?;

    let (profile_changed, labels) = state.commit_compiled_config(
        config,
        next_shield,
        init_script.clone(),
        webkit_bundle.clone(),
    );

    #[cfg(desktop)]
    {
        #[cfg(target_os = "linux")]
        prewarm_native_filters(&app, webkit_bundle.clone(), adblock_enabled);

        for label in labels {
            if let Some(wv) = app.get_webview(&label) {
                if profile_changed {
                    let _ = destroy_browser_webview(&wv);
                } else {
                    #[cfg(target_os = "linux")]
                    update_linux_webview_filters(
                        &wv,
                        init_script.clone(),
                        webkit_bundle.clone(),
                        adblock_enabled,
                    );
                    let _ = wv.eval(&live_script);
                }
            }
        }
        #[cfg(not(target_os = "linux"))]
        let _ = (init_script, webkit_bundle, adblock_enabled);
        Ok(())
    }

    #[cfg(not(desktop))]
    {
        let _ = (
            app,
            profile_changed,
            init_script,
            live_script,
            webkit_bundle,
            adblock_enabled,
            labels,
        );
        Ok(())
    }
}

/// Maximum allowed downloaded size for a single remote adblock filter list (12 MiB).
const MAX_FILTER_LIST_BYTES: usize = 12 * 1024 * 1024;

/// Metadata returned after downloading and caching a remote adblock filter list subscription.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterListFetchResult {
    /// Validated source subscription URL.
    pub url: String,
    /// Parsed `! Title:` header or hostname/filename fallback.
    pub title: String,
    /// Number of effective network and cosmetic rules parsed from the list.
    pub rule_count: usize,
    /// Total downloaded payload size in bytes.
    pub bytes: usize,
    /// Unix epoch timestamp in milliseconds when the list was cached.
    pub updated_at: u64,
}

/// Downloads a remote EasyList / uBlock / Hosts filter list over HTTPS/HTTP, caches it locally
/// outside user Vaults, and returns parsed metadata.
///
/// Enforces SSRF protection (blocking link-local and cloud metadata endpoints), a 25-second
/// request timeout, and a 12 MiB streaming size cap.
///
/// # Arguments
/// * `net` - Managed [`crate::net::NetState`] providing the hardened HTTP client.
/// * `url` - Remote filter list URL (`http://` or `https://`).
///
/// # Returns
/// `Ok(FilterListFetchResult)` describing the cached filter list title, rule count, and timestamp.
///
/// # Errors
/// Returns `Err` if URL validation fails, the remote server returns a non-2xx status,
/// the file exceeds 12 MiB, or writing to disk fails.
#[tauri::command]
pub async fn browser_fetch_filter_list(
    net: State<'_, crate::net::NetState>,
    url: String,
) -> Result<FilterListFetchResult, String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return Err("Filter list URL cannot be empty.".into());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    crate::net::validate_request_url(&parsed)?;
    let normalized_url = parsed.to_string();

    let resp = net
        .client()
        .get(parsed)
        .timeout(Duration::from_secs(25))
        .header(reqwest::header::ACCEPT, "text/plain, */*;q=0.8")
        .send()
        .await
        .map_err(|e| format!("Failed downloading filter list: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "Filter list server returned HTTP {}",
            resp.status().as_u16()
        ));
    }

    let mut body = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("Error reading filter list stream: {e}"))?;
        if body.len().saturating_add(chunk.len()) > MAX_FILTER_LIST_BYTES {
            return Err("Filter list exceeds maximum allowed size (12 MiB).".into());
        }
        body.extend_from_slice(&chunk);
    }

    let bytes = body.len();
    let text = String::from_utf8_lossy(&body).into_owned();
    let title = extract_filter_list_title(&normalized_url, &text);
    let url_for_save = normalized_url.clone();
    let rule_count = tauri::async_runtime::spawn_blocking(move || {
        save_cached_filter_list(&url_for_save, &text)
    })
    .await
    .map_err(|e| format!("Filter cache task error: {e}"))??;

    let updated_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    Ok(FilterListFetchResult {
        url: normalized_url,
        title,
        rule_count,
        bytes,
        updated_at,
    })
}

/// Deletes the locally cached file for a removed remote filter list subscription.
///
/// # Arguments
/// * `url` - Subscription URL to delete from the filter cache.
///
/// # Returns
/// `Ok(())` once removed.
///
/// # Errors
/// Returns `Err` if deleting an existing cache file fails.
#[tauri::command]
pub fn browser_delete_filter_list(url: String) -> Result<(), String> {
    delete_cached_filter_list(url.trim())
}

/// Closes and destroys all embedded browser child webviews managed by Open Vault.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `state` - Managed [`BrowserManager`] state.
///
/// # Returns
/// `Ok(())` once all tracked browser webviews have been closed.
///
/// # Errors
/// Never returns an error under normal cleanup.
#[tauri::command]
pub fn browser_close_all(app: AppHandle, state: State<'_, BrowserManager>) -> Result<(), String> {
    close_all_internal(&app, &state);
    Ok(())
}

/// Internal cleanup helper used both by [`browser_close_all`] and main window teardown.
///
/// # Arguments
/// * `app` - Tauri application handle.
/// * `manager` - Reference to the managed [`BrowserManager`].
pub(crate) fn close_all_internal(app: &AppHandle, manager: &BrowserManager) {
    #[cfg(desktop)]
    {
        for label in manager.drain_labels() {
            if let Some(wv) = app.get_webview(&label) {
                let _ = destroy_browser_webview(&wv);
            }
        }
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, manager);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_session_labels() {
        assert_eq!(session_label("tab-1_main").unwrap(), "browser-tab-1_main");
        assert!(session_label("").is_err());
        assert!(session_label("../evil").is_err());
        assert!(session_label("has space").is_err());
    }

    #[test]
    fn restricts_browser_url_schemes() {
        assert!(parse_browser_url("https://openai.com").is_ok());
        assert!(parse_browser_url("http://127.0.0.1:8080").is_ok());
        assert!(parse_browser_url("file:///etc/hosts").is_err());
        assert!(parse_browser_url("javascript:alert(1)").is_err());
        assert!(parse_browser_url("tauri://localhost").is_err());
    }

    #[test]
    fn tracks_bounds_and_visibility() {
        let mgr = BrowserManager::new();
        assert!(mgr.visible_children().is_empty());

        mgr.track(
            "browser-b".into(),
            BrowserChildBounds {
                x: 10.0,
                y: 20.0,
                width: 400.0,
                height: 300.0,
                visible: true,
            },
        );
        mgr.track(
            "browser-a".into(),
            BrowserChildBounds {
                x: 50.0,
                y: 60.0,
                width: 500.0,
                height: 350.0,
                visible: false,
            },
        );

        let visible = mgr.visible_children();
        assert_eq!(visible.len(), 1);
        assert_eq!(visible[0].0, "browser-b");

        // Update bounds preserves visibility state.
        mgr.set_bounds("browser-b", 12.0, 24.0, 640.0, 480.0);
        mgr.set_bounds("browser-a", 100.0, 120.0, 800.0, 600.0);
        assert_eq!(
            mgr.visible_children(),
            vec![(
                "browser-b".to_string(),
                BrowserChildBounds {
                    x: 12.0,
                    y: 24.0,
                    width: 640.0,
                    height: 480.0,
                    visible: true,
                }
            )]
        );

        // Showing browser-a yields deterministic label-sorted order.
        mgr.set_visible("browser-a", true);
        let visible = mgr.visible_children();
        assert_eq!(visible.len(), 2);
        assert_eq!(visible[0].0, "browser-a");
        assert_eq!(visible[0].1.width, 800.0);
        assert_eq!(visible[1].0, "browser-b");

        // hide_all marks all entries hidden while keeping them tracked.
        mgr.hide_all();
        assert!(mgr.visible_children().is_empty());
        assert_eq!(mgr.list_labels().len(), 2);

        // Re-show one and untrack it.
        mgr.set_visible("browser-b", true);
        assert_eq!(mgr.visible_children().len(), 1);
        mgr.untrack("browser-b");
        assert!(mgr.visible_children().is_empty());
        assert_eq!(mgr.list_labels(), vec!["browser-a".to_string()]);
    }

    #[test]
    fn lazily_compiles_and_releases_shield_when_idle() {
        let mgr = BrowserManager::new();
        {
            let guard = mgr.inner.lock().unwrap();
            assert!(
                guard.compiled.is_none(),
                "BrowserManager::new() must not allocate Shield buffers before a browser tab opens"
            );
        }

        mgr.track(
            "browser-tab1".into(),
            BrowserChildBounds {
                x: 0.0,
                y: 0.0,
                width: 800.0,
                height: 600.0,
                visible: true,
            },
        );
        let (_, _, init_script, bundle, adblock_enabled) = mgr.snapshot_creation_profile();
        assert!(adblock_enabled);
        assert!(!init_script.is_empty());
        assert!(bundle.core_network.is_non_empty());
        {
            let guard = mgr.inner.lock().unwrap();
            assert!(guard.compiled.is_some());
        }

        mgr.untrack("browser-tab1");
        {
            let guard = mgr.inner.lock().unwrap();
            assert!(
                guard.compiled.is_none(),
                "Closing the last browser tab must free compiled Shield buffers"
            );
        }
    }
}
