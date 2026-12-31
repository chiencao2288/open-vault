//! CORS-free HTTP bridge for VaultShell plugins (the equivalent of Obsidian's `requestUrl`),
//! with streaming responses so plugins can implement `fetch()` + Server-Sent Events.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use futures_util::StreamExt;
use serde::Deserialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

type TaskMap = Arc<Mutex<HashMap<u64, tauri::async_runtime::JoinHandle<()>>>>;

pub struct NetState {
    client: reqwest::Client,
    tasks: TaskMap,
    next_id: AtomicU64,
}

impl NetState {
    pub fn new() -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::limited(10))
            .user_agent("VaultShell-Plugin/0.1")
            .build()
            .expect("failed to build plugin HTTP client");
        Self {
            client,
            tasks: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetRequest {
    url: String,
    method: String,
    headers: Vec<(String, String)>,
    body_base64: Option<String>,
    timeout_ms: Option<u64>,
}

fn send_json(channel: &Channel<InvokeResponseBody>, value: serde_json::Value) {
    let _ = channel.send(InvokeResponseBody::Json(value.to_string()));
}

#[tauri::command]
pub async fn plugin_net_fetch(
    request: NetRequest,
    on_event: Channel<InvokeResponseBody>,
    state: State<'_, NetState>,
) -> Result<u64, String> {
    let parsed = reqwest::Url::parse(&request.url).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http(s) URLs are allowed.".into());
    }

    let method = reqwest::Method::from_bytes(request.method.to_uppercase().as_bytes())
        .map_err(|_| format!("Invalid HTTP method: {}", request.method))?;

    let mut builder = state.client.request(method, parsed);
    for (key, value) in &request.headers {
        builder = builder.header(key.as_str(), value.as_str());
    }
    if let Some(ms) = request.timeout_ms {
        builder = builder.timeout(Duration::from_millis(ms));
    }
    if let Some(b64) = &request.body_base64 {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|e| format!("Invalid request body encoding: {e}"))?;
        builder = builder.body(bytes);
    }

    let id = state.next_id.fetch_add(1, Ordering::SeqCst);
    let tasks = state.tasks.clone();

    let handle = tauri::async_runtime::spawn(async move {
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
                while let Some(chunk) = stream.next().await {
                    match chunk {
                        Ok(bytes) => {
                            if on_event.send(InvokeResponseBody::Raw(bytes.to_vec())).is_err() {
                                break;
                            }
                        }
                        Err(err) => {
                            send_json(
                                &on_event,
                                serde_json::json!({ "type": "error", "message": err.to_string() }),
                            );
                            tasks.lock().unwrap().remove(&id);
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
        tasks.lock().unwrap().remove(&id);
    });

    state.tasks.lock().unwrap().insert(id, handle);
    Ok(id)
}

#[tauri::command]
pub fn plugin_net_abort(id: u64, state: State<'_, NetState>) {
    if let Some(handle) = state.tasks.lock().unwrap().remove(&id) {
        handle.abort();
    }
}
