//! CORS-free streaming HTTP bridge for Open Vault plugins (equivalent to Obsidian's `requestUrl`).
//!
//! Security & reliability invariants:
//! - Allows only `http://` and `https://` requests.
//! - Blocks cloud metadata, link-local, and unspecified endpoints (`169.254.0.0/16`,
//!   `100.100.100.200`, `0.0.0.0`, `::`, `fe80::/10`, `::ffff:169.254.0.0/112`,
//!   IPv4-compatible `::169.254.0.0/112`, AWS IPv6 IMDS `fd00:ec2::254`, and metadata hostnames)
//!   on initial URLs, HTTP redirects, AND resolved DNS A/AAAA records (anti-DNS-rebinding).
//! - Blocks `https://` -> `http://` downgrade redirects and cross-boundary redirects from
//!   non-loopback hosts into loopback (`127.0.0.0/8`, `::1`, `localhost`), while still permitting
//!   direct plugin requests to localhost / LAN servers (e.g., Ollama, Notebook Sync).
//! - Rejects CRLF / NUL header injection and restricted headers (`Host`, `Transfer-Encoding`,
//!   `Content-Length`, `X-VaultShell-Dev-Token`, etc.).
//! - Enforces request body size (64 MiB), bounded non-streaming response size (128 MiB),
//!   concurrent request cap (64), and RAII task-map cleanup on exit or panic.
//! - Enforces a default 60-second request timeout when `timeout_ms` is omitted, while allowing
//!   `timeout_ms == Some(0)` to disable the total request timeout for long-lived streaming / SSE
//!   connections (keeping the 30-second `connect_timeout` and all SSRF/redirect guards intact).
//! - Recovers gracefully from poisoned mutexes instead of panicking.

use std::collections::HashMap;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use futures_util::StreamExt;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{HeaderName, HeaderValue};
use serde::Deserialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

/// Default end-to-end HTTP request timeout applied when `NetRequest::timeout_ms` is `None`.
const DEFAULT_REQUEST_TIMEOUT_MS: u64 = 60_000;
/// Maximum permitted request body size after base64 decoding (64 MiB).
const MAX_REQUEST_BODY_BYTES: usize = 64 * 1024 * 1024;
/// Maximum permitted response body size for non-streaming requests (`timeout_ms != Some(0)`, 128 MiB).
const MAX_BOUNDED_RESPONSE_BYTES: usize = 128 * 1024 * 1024;
/// Maximum permitted request header count.
const MAX_REQUEST_HEADERS: usize = 64;
/// Maximum number of concurrent in-flight plugin network requests.
const MAX_CONCURRENT_REQUESTS: usize = 64;

/// Restricted HTTP header names that plugins may never forge or inject.
const FORBIDDEN_REQUEST_HEADERS: &[&str] = &[
    "host",
    "content-length",
    "transfer-encoding",
    "connection",
    "keep-alive",
    "upgrade",
    "te",
    "trailer",
    "proxy-authorization",
    "x-vaultshell-dev-token",
];

type TaskMap = Arc<Mutex<HashMap<u64, tauri::async_runtime::JoinHandle<()>>>>;

/// DNS resolver wrapper that inspects every resolved IP address at connection time
/// and rejects cloud metadata, link-local, and unspecified destinations (prevents DNS rebinding).
struct SafeDnsResolver;

impl Resolve for SafeDnsResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error + Send + Sync>)?
                .collect();

            if addrs.is_empty() {
                return Err(Box::new(io::Error::new(
                    io::ErrorKind::NotFound,
                    "DNS resolution returned no addresses.",
                )) as Box<dyn std::error::Error + Send + Sync>);
            }

            for addr in &addrs {
                if is_blocked_ip(addr.ip()) {
                    return Err(Box::new(io::Error::new(
                        io::ErrorKind::PermissionDenied,
                        "Resolved IP address targets a blocked link-local or cloud metadata endpoint.",
                    )) as Box<dyn std::error::Error + Send + Sync>);
                }
            }

            let iter: Addrs = Box::new(addrs.into_iter());
            Ok(iter)
        })
    }
}

/// RAII guard guaranteeing a task handle is removed from the active task registry on drop.
struct TaskCleanupGuard {
    id: u64,
    tasks: TaskMap,
}

impl Drop for TaskCleanupGuard {
    fn drop(&mut self) {
        self.tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&self.id);
    }
}

/// Managed Tauri state holding the shared HTTP client and in-flight abortable plugin requests.
pub struct NetState {
    client: reqwest::Client,
    tasks: TaskMap,
    next_id: AtomicU64,
}

impl Default for NetState {
    fn default() -> Self {
        Self::new()
    }
}

impl NetState {
    /// Initializes a new [`NetState`] with a hardened `reqwest::Client`.
    ///
    /// Configures a 30-second connect timeout and a custom redirect policy (max 10 hops)
    /// that blocks redirects to non-HTTP(S) schemes or cloud metadata endpoints.
    ///
    /// # Arguments
    /// None.
    ///
    /// # Returns
    /// A ready-to-use [`NetState`] instance.
    pub fn new() -> Self {
        let redirect_policy = reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 10 {
                return attempt.error("Too many HTTP redirects (max 10).");
            }
            if let Err(reason) = validate_redirect(attempt.previous(), attempt.url()) {
                return attempt.error(reason);
            }
            attempt.follow()
        });

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .redirect(redirect_policy)
            .dns_resolver(Arc::new(SafeDnsResolver))
            .user_agent("OpenVault-Plugin/0.1")
            .build()
            .expect("failed to build plugin HTTP client");

        Self {
            client,
            tasks: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }

    /// Returns a reference to the shared SSRF-hardened `reqwest::Client`.
    pub(crate) fn client(&self) -> &reqwest::Client {
        &self.client
    }
}

/// Outbound HTTP request payload supplied by a plugin over Tauri IPC.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetRequest {
    /// Target `http://` or `https://` URL.
    pub url: String,
    /// HTTP verb (e.g., `"GET"`, `"POST"`, `"PUT"`).
    pub method: String,
    /// Request headers as `(name, value)` pairs.
    pub headers: Vec<(String, String)>,
    /// Optional base64-encoded binary request body.
    pub body_base64: Option<String>,
    /// Optional total request timeout in milliseconds.
    ///
    /// - `None`: defaults to 60,000 ms ([`DEFAULT_REQUEST_TIMEOUT_MS`]).
    /// - `Some(0)`: disables the total request timeout for long-lived streaming / SSE connections
    ///   while keeping the 30-second connect timeout and all SSRF/redirect guards active.
    /// - `Some(ms)` (`ms > 0`): enforces an explicit `ms`-millisecond total request timeout.
    pub timeout_ms: Option<u64>,
}

/// Resolves the effective end-to-end request timeout from [`NetRequest::timeout_ms`].
///
/// Returns `None` when `timeout_ms == Some(0)` so streaming / SSE connections stay open until
/// cancelled via [`plugin_net_abort`] or closed by the remote server.
fn resolve_request_timeout(timeout_ms: Option<u64>) -> Option<Duration> {
    match timeout_ms {
        None => Some(Duration::from_millis(DEFAULT_REQUEST_TIMEOUT_MS)),
        Some(0) => None,
        Some(ms) => Some(Duration::from_millis(ms)),
    }
}

/// Checks whether an IPv4 address belongs to link-local, cloud metadata, or unspecified ranges.
fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    ip.is_link_local()
        || ip.is_unspecified()
        || ip == Ipv4Addr::new(169, 254, 169, 254)
        || ip == Ipv4Addr::new(100, 100, 100, 200)
}

/// Checks whether an IPv6 address is link-local, unspecified, AWS IMDS, or IPv4-mapped/compatible metadata.
fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    // AWS EC2 IPv6 IMDS: fd00:ec2::254
    let aws_imds_v6 = Ipv6Addr::new(0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254);
    if ip == aws_imds_v6 || ip.is_unspecified() {
        return true;
    }
    // IPv6 link-local fe80::/10
    if (ip.segments()[0] & 0xffc0) == 0xfe80 {
        return true;
    }
    if let Some(mapped) = ip.to_ipv4_mapped() {
        return is_blocked_ipv4(mapped);
    }
    // Deprecated IPv4-compatible IPv6 addresses (::a.b.c.d)
    let segs = ip.segments();
    if segs[0] == 0
        && segs[1] == 0
        && segs[2] == 0
        && segs[3] == 0
        && segs[4] == 0
        && segs[5] == 0
        && !(segs[6] == 0 && segs[7] <= 1)
    {
        let v4 = Ipv4Addr::new(
            (segs[6] >> 8) as u8,
            (segs[6] & 0xff) as u8,
            (segs[7] >> 8) as u8,
            (segs[7] & 0xff) as u8,
        );
        return is_blocked_ipv4(v4);
    }
    false
}

/// Checks whether an IP address is blocked by SSRF policy.
pub(crate) fn is_blocked_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_blocked_ipv4(v4),
        IpAddr::V6(v6) => is_blocked_ipv6(v6),
    }
}

/// Checks whether a parsed URL targets a loopback address (`localhost`, `127.0.0.0/8`, `::1`).
fn is_loopback_url(parsed: &reqwest::Url) -> bool {
    let Some(host_str) = parsed.host_str() else {
        return false;
    };
    let lower = host_str.trim_end_matches('.').to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") {
        return true;
    }
    let unbracketed = lower.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = unbracketed.parse::<IpAddr>() {
        return ip.is_loopback();
    }
    false
}

/// Validates a redirect hop against SSRF rules, protocol downgrade (`https -> http`),
/// and cross-boundary redirects from non-loopback origins into loopback services.
pub(crate) fn validate_redirect(
    previous: &[reqwest::Url],
    next_url: &reqwest::Url,
) -> Result<(), String> {
    validate_request_url(next_url)?;

    if let Some(prev) = previous.last() {
        if prev.scheme() == "https" && next_url.scheme() == "http" {
            return Err("Protocol downgrade redirect from https:// to http:// is blocked.".into());
        }
    }

    if let Some(initial) = previous.first() {
        if !is_loopback_url(initial) && is_loopback_url(next_url) {
            return Err(
                "Redirect from an external host to a loopback address is blocked.".into(),
            );
        }
    }

    Ok(())
}

/// Validates outbound request headers, rejecting CRLF/NUL injection, excessive counts,
/// and restricted hop-by-hop or host/auth spoofing headers.
pub(crate) fn validate_request_headers(
    headers: &[(String, String)],
) -> Result<Vec<(HeaderName, HeaderValue)>, String> {
    if headers.len() > MAX_REQUEST_HEADERS {
        return Err(format!(
            "Too many request headers (max {MAX_REQUEST_HEADERS})."
        ));
    }
    let mut validated = Vec::with_capacity(headers.len());
    for (key, value) in headers {
        if key.contains('\r')
            || key.contains('\n')
            || key.contains('\0')
            || value.contains('\r')
            || value.contains('\n')
            || value.contains('\0')
        {
            return Err("Header name or value contains illegal CRLF or NUL characters.".into());
        }
        let name = HeaderName::from_bytes(key.trim().as_bytes())
            .map_err(|_| format!("Invalid HTTP header name: '{key}'"))?;
        if FORBIDDEN_REQUEST_HEADERS.contains(&name.as_str()) {
            return Err(format!(
                "Setting restricted HTTP header '{}' is not permitted.",
                name.as_str()
            ));
        }
        let val = HeaderValue::from_str(value)
            .map_err(|_| format!("Invalid HTTP header value for '{}'.", name.as_str()))?;
        validated.push((name, val));
    }
    Ok(validated)
}

/// Validates that a parsed URL uses `http`/`https` and does not target a blocked metadata endpoint.
///
/// # Arguments
/// * `parsed` - Parsed `reqwest::Url` to validate.
///
/// # Returns
/// `Ok(())` if the URL is permitted.
///
/// # Errors
/// Returns `Err` if the scheme is not `http`/`https` or if the host points to a blocked metadata IP/domain.
pub(crate) fn validate_request_url(parsed: &reqwest::Url) -> Result<(), String> {
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http(s) URLs are allowed.".into());
    }

    if parsed.host().is_none() {
        return Err("Request URL must contain a valid host.".into());
    }

    // Inspect parsed host string and IP literal representation.
    if let Some(host_str) = parsed.host_str() {
        let lower = host_str.trim_end_matches('.').to_ascii_lowercase();
        if lower == "metadata.google.internal"
            || lower == "metadata.goog"
            || lower == "metadata.azure.com"
            || lower == "instance-data"
            || lower == "instance-data.ec2.internal"
            || lower == "169.254.169.254"
        {
            return Err("Requests to cloud metadata endpoints are blocked.".into());
        }
        let unbracketed = lower.trim_start_matches('[').trim_end_matches(']');
        if let Ok(ip) = unbracketed.parse::<IpAddr>() {
            if is_blocked_ip(ip) {
                return Err(
                    "Requests to link-local, unspecified, or cloud metadata IP addresses are blocked."
                        .into(),
                );
            }
        }
    }

    Ok(())
}

/// Sends a JSON control event over a Tauri streaming IPC channel.
fn send_json(channel: &Channel<InvokeResponseBody>, value: serde_json::Value) {
    let _ = channel.send(InvokeResponseBody::Json(value.to_string()));
}

/// Starts a streaming HTTP request on behalf of a plugin and streams head/body/end/error events.
///
/// # Arguments
/// * `request` - Serialized [`NetRequest`] describing the URL, method, headers, body, and timeout.
/// * `on_event` - Tauri IPC streaming channel receiving JSON frames and raw response byte chunks.
/// * `state` - Managed [`NetState`] holding the HTTP client and task table.
///
/// # Returns
/// `Ok(request_id)` identifying the active request so it can be cancelled via [`plugin_net_abort`].
///
/// # Errors
/// Returns `Err` if the URL, HTTP method, or base64 request body is invalid or blocked by SSRF rules.
#[tauri::command]
pub async fn plugin_net_fetch(
    request: NetRequest,
    on_event: Channel<InvokeResponseBody>,
    state: State<'_, NetState>,
) -> Result<u64, String> {
    let parsed = reqwest::Url::parse(&request.url).map_err(|e| format!("Invalid URL: {e}"))?;
    validate_request_url(&parsed)?;

    let method = reqwest::Method::from_bytes(request.method.to_uppercase().as_bytes())
        .map_err(|_| format!("Invalid HTTP method: {}", request.method))?;

    let validated_headers = validate_request_headers(&request.headers)?;
    let mut builder = state.client.request(method, parsed);
    for (name, value) in validated_headers {
        builder = builder.header(name, value);
    }

    let is_unbounded_stream = request.timeout_ms == Some(0);
    if let Some(timeout) = resolve_request_timeout(request.timeout_ms) {
        builder = builder.timeout(timeout);
    }

    if let Some(b64) = &request.body_base64 {
        // Quick pre-decode length check before allocating decoded buffer (~4/3 ratio).
        if b64.len() > (MAX_REQUEST_BODY_BYTES / 3 + 2) * 4 {
            return Err(format!(
                "Request body exceeds maximum permitted size ({MAX_REQUEST_BODY_BYTES} bytes)."
            ));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| format!("Invalid request body encoding: {e}"))?;
        if bytes.len() > MAX_REQUEST_BODY_BYTES {
            return Err(format!(
                "Request body exceeds maximum permitted size ({MAX_REQUEST_BODY_BYTES} bytes)."
            ));
        }
        builder = builder.body(bytes);
    }

    let id = state.next_id.fetch_add(1, Ordering::SeqCst);
    let tasks = state.tasks.clone();

    // Hold the map lock across `spawn` + `insert` so the spawned task cannot finish and attempt
    // to remove `id` before the handle is inserted (zero insertion/removal race).
    let mut guard = state.tasks.lock().unwrap_or_else(|e| e.into_inner());
    if guard.len() >= MAX_CONCURRENT_REQUESTS {
        return Err(format!(
            "Too many concurrent network requests (max {MAX_CONCURRENT_REQUESTS})."
        ));
    }
    let handle = tauri::async_runtime::spawn(async move {
        let _cleanup = TaskCleanupGuard { id, tasks };
        match builder.send().await {
            Ok(resp) => {
                let status = resp.status();
                let headers: Vec<(String, String)> = resp
                    .headers()
                    .iter()
                    .map(|(k, v)| (k.to_string(), v.to_str().unwrap_or("").to_string()))
                    .collect();
                send_json(
                    &on_event,
                    serde_json::json!({
                        "type": "head",
                        "status": status.as_u16(),
                        "statusText": status.canonical_reason().unwrap_or(""),
                        "url": resp.url().to_string(),
                        "headers": headers,
                    }),
                );

                let mut stream = resp.bytes_stream();
                let mut total_bytes: usize = 0;
                while let Some(chunk) = stream.next().await {
                    match chunk {
                        Ok(bytes) => {
                            if !is_unbounded_stream {
                                total_bytes = total_bytes.saturating_add(bytes.len());
                                if total_bytes > MAX_BOUNDED_RESPONSE_BYTES {
                                    send_json(
                                        &on_event,
                                        serde_json::json!({
                                            "type": "error",
                                            "message": format!("Response body exceeded {MAX_BOUNDED_RESPONSE_BYTES} byte limit.")
                                        }),
                                    );
                                    return;
                                }
                            }
                            if on_event.send(InvokeResponseBody::Raw(bytes.to_vec())).is_err() {
                                break;
                            }
                        }
                        Err(err) => {
                            send_json(
                                &on_event,
                                serde_json::json!({ "type": "error", "message": err.to_string() }),
                            );
                            return;
                        }
                    }
                }
                send_json(&on_event, serde_json::json!({ "type": "end" }));
            }
            Err(err) => {
                send_json(
                    &on_event,
                    serde_json::json!({ "type": "error", "message": err.to_string() }),
                );
            }
        }
    });
    guard.insert(id, handle);
    drop(guard);

    Ok(id)
}

/// Aborts an in-flight streaming HTTP request previously started with [`plugin_net_fetch`].
///
/// # Arguments
/// * `id` - Request identifier returned by [`plugin_net_fetch`].
/// * `state` - Managed [`NetState`] holding active task handles.
///
/// # Returns
/// `()` — safely no-ops if the request has already completed or been aborted.
#[tauri::command]
pub fn plugin_net_abort(id: u64, state: State<'_, NetState>) {
    let handle = state
        .tasks
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
    if let Some(handle) = handle {
        handle.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blocks_cloud_metadata_and_non_http_urls() {
        let blocked = [
            "http://169.254.169.254/latest/meta-data/",
            "https://169.254.169.254/computeMetadata/v1/",
            "http://169.254.170.2/v2/credentials",
            "http://2852039166/latest/meta-data/",
            "http://100.100.100.200/latest/meta-data/",
            "http://0.0.0.0/secret",
            "http://[::]/secret",
            "http://[fe80::1]/",
            "http://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://[::169.254.169.254]/latest/meta-data/",
            "http://[fd00:ec2::254]/latest/meta-data/",
            "http://metadata.google.internal/computeMetadata/v1/",
            "http://metadata.goog/",
            "http://metadata.azure.com/",
            "http://instance-data/",
            "file:///etc/passwd",
            "gopher://127.0.0.1:6379/_INFO",
            "ftp://example.com/file",
        ];
        for raw in blocked {
            let parsed = reqwest::Url::parse(raw).expect("valid test url");
            assert!(
                validate_request_url(&parsed).is_err(),
                "expected {raw} to be blocked"
            );
        }
    }

    #[test]
    fn allows_standard_http_https_localhost_and_lan_urls() {
        for raw in [
            "https://api.example.com/v1/chat",
            "http://127.0.0.1:11434/api/generate",
            "http://localhost:8000/health",
            "http://192.168.1.50:8787/v1/health",
        ] {
            let parsed = reqwest::Url::parse(raw).expect("valid test url");
            assert!(
                validate_request_url(&parsed).is_ok(),
                "expected {raw} to be allowed"
            );
        }
    }

    #[test]
    fn blocks_protocol_downgrade_and_external_to_loopback_redirects() {
        let ext_https = reqwest::Url::parse("https://evil.example/redirect").unwrap();
        let ext_http = reqwest::Url::parse("http://evil.example/plain").unwrap();
        let local_dev = reqwest::Url::parse("http://127.0.0.1:3031/__dev/status").unwrap();
        let local_v6 = reqwest::Url::parse("https://[::1]:8080/admin").unwrap();
        let local_origin = reqwest::Url::parse("http://localhost:8787/login").unwrap();
        let local_next = reqwest::Url::parse("http://127.0.0.1:8787/dashboard").unwrap();
        let ext_https2 = reqwest::Url::parse("https://cdn.example/asset").unwrap();

        assert!(validate_redirect(&[ext_https.clone()], &ext_http).is_err());
        assert!(validate_redirect(&[ext_https.clone()], &local_dev).is_err());
        assert!(validate_redirect(&[ext_https.clone()], &local_v6).is_err());
        assert!(validate_redirect(&[ext_https], &ext_https2).is_ok());
        assert!(validate_redirect(&[local_origin], &local_next).is_ok());
    }

    #[test]
    fn rejects_crlf_and_restricted_request_headers() {
        assert!(validate_request_headers(&[("Authorization".into(), "Bearer ok".into())]).is_ok());
        assert!(
            validate_request_headers(&[("X-Test".into(), "val\r\nX-Injected: 1".into())]).is_err()
        );
        assert!(validate_request_headers(&[("Host".into(), "evil.com".into())]).is_err());
        assert!(
            validate_request_headers(&[("X-VaultShell-Dev-Token".into(), "secret".into())]).is_err()
        );
        assert!(
            validate_request_headers(&[("Transfer-Encoding".into(), "chunked".into())]).is_err()
        );
        let too_many: Vec<(String, String)> = (0..65)
            .map(|i| (format!("X-H-{i}"), "v".into()))
            .collect();
        assert!(validate_request_headers(&too_many).is_err());
    }

    #[test]
    fn resolves_request_timeout_with_zero_disabling_total_timeout() {
        assert_eq!(
            resolve_request_timeout(None),
            Some(Duration::from_millis(DEFAULT_REQUEST_TIMEOUT_MS))
        );
        assert_eq!(resolve_request_timeout(Some(0)), None);
        assert_eq!(
            resolve_request_timeout(Some(15_000)),
            Some(Duration::from_millis(15_000))
        );
    }
}
