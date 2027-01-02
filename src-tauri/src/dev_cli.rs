//! Built-in Developer CLI subcommand client (`<app> dev ...`) for Open Vault plugin & theme authors.
//!
//! Runs directly from the Open Vault application binary without launching a second GUI window,
//! communicating with the running desktop app over its authenticated `127.0.0.1` Developer CLI
//! Bridge (`Settings → General → Developer`).

use crate::dev_inspect::dev_server_info_path;
use serde::Deserialize;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// Maximum Developer CLI HTTP response size (16 MiB).
const MAX_DEV_RESPONSE_BYTES: u64 = 16 * 1024 * 1024;
/// Maximum local plugin file size read by `dev plugin install-dir` (16 MiB).
const MAX_LOCAL_PLUGIN_FILE_BYTES: u64 = 16 * 1024 * 1024;

/// Outcome of inspecting desktop command-line arguments prior to GUI initialization.
pub enum CliDecision {
    /// Proceed with launching the desktop GUI application.
    LaunchGui {
        /// Whether `--dev` / `--enable-dev-cli` was passed for this session.
        force_enable_dev: bool,
    },
    /// Exit immediately with the given process exit code (CLI subcommand completed).
    Exit(i32),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServerInfoFile {
    host: String,
    port: u16,
    token: String,
}

fn bin_name() -> String {
    std::env::args()
        .next()
        .and_then(|p| {
            Path::new(&p)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
        })
        .unwrap_or_else(|| "vaultshell".to_string())
}

fn print_help() {
    let bin = bin_name();
    println!(
        "\
Open Vault v{ver} — Desktop App & Plugin Developer CLI

USAGE:
  {bin}                             Launch Open Vault desktop application
  {bin} --dev                       Launch Open Vault with Developer CLI Bridge enabled
  {bin} dev <COMMAND> [OPTIONS]     Control & inspect the running app for plugin/theme development

DEVELOPER COMMANDS (enable in Settings -> General -> Developer, or launch app with --dev):
  {bin} dev status [--json]
      Show active Vault, open tabs, theme, open windows, and plugin summary.

  {bin} dev windows [--json]
      List all open application windows and their dimensions.

  {bin} dev screenshot [OPTIONS]    (alias: shot)
      Capture a pixel-accurate PNG screenshot of an application window.
        -w, --window <label>        Target window label (default: main)
        -o, --out <file.png>        Save PNG directly to this file path
        -t, --tag <slug>            Tag appended to timestamped screenshot filename
            --full                  Capture full document region
            --all                   Capture all visible windows
            --json                  Output raw JSON metadata

  {bin} dev plugins [--json]        (alias: plugin list)
      List all plugins in the active Vault with status, permissions, and errors.

  {bin} dev plugin install-dir <dir> [--enable] [--grant-required] [--grant <p1,p2>] [--json]
      Install or update a plugin straight from a local folder into the active Vault.

  {bin} dev plugin reload [<plugin-id>] [--json]   (alias: reload)
      Hot-reload a single plugin (or rescan & reload all plugins) from disk.

  {bin} dev plugin enable <plugin-id> [--grant-required] [--grant <p1,p2>] [--json]
  {bin} dev plugin disable <plugin-id> [--json]
      Enable or disable an installed plugin.

  {bin} dev theme reload [--json]
      Rescan and re-apply custom Vault themes and CSS snippets from disk.

  {bin} dev commands [--json]
  {bin} dev command <command-id> [--json]
      List all registered core & plugin commands, or execute a command by ID.

  {bin} dev open-vault <folder-path> [--json]
  {bin} dev open-file <vault-rel-path> [--json]
  {bin} dev settings [<tab>] [--json]
      Open a Vault folder, open a file tab, or open Settings (general|plugins|plugin:<id>).
",
        ver = env!("CARGO_PKG_VERSION"),
        bin = bin
    );
}

fn load_server_info() -> Result<ServerInfoFile, String> {
    let primary = dev_server_info_path();
    let raw = if primary.exists() {
        fs::read_to_string(&primary).map_err(|e| format!("Cannot read {}: {e}", primary.display()))?
    } else {
        let local_fallback = PathBuf::from(".dev-screenshots/dev-server.json");
        if local_fallback.exists() {
            fs::read_to_string(&local_fallback)
                .map_err(|e| format!("Cannot read {}: {e}", local_fallback.display()))?
        } else {
            let bin = bin_name();
            return Err(format!(
                "Developer CLI Bridge is not running (missing {}).\n\
                 -> Open the app and enable 'Settings -> General -> Developer mode (CLI)', or start it with `{bin} --dev`.",
                primary.display()
            ));
        }
    };
    serde_json::from_str::<ServerInfoFile>(&raw)
        .map_err(|e| format!("Invalid dev-server.json: {e}"))
}

fn validate_dev_server_info(cfg: &ServerInfoFile) -> Result<std::net::IpAddr, String> {
    let ip: std::net::IpAddr = cfg
        .host
        .trim()
        .parse()
        .map_err(|_| format!("Invalid Developer CLI host in dev-server.json: '{}'", cfg.host))?;
    if !ip.is_loopback() {
        return Err(format!(
            "Refusing to connect Developer CLI to non-loopback host '{}'.",
            cfg.host
        ));
    }
    if cfg.token.is_empty()
        || !cfg
            .token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Invalid Developer CLI token format in dev-server.json.".into());
    }
    Ok(ip)
}

fn call_dev_http(
    cfg: &ServerInfoFile,
    method: &str,
    endpoint: &str,
    body: Option<&serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let ip = validate_dev_server_info(cfg)?;
    if method.contains('\r')
        || method.contains('\n')
        || endpoint.contains('\r')
        || endpoint.contains('\n')
        || endpoint.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Invalid HTTP method or endpoint.".into());
    }
    let addr = SocketAddr::new(ip, cfg.port);
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(3)).map_err(|e| {
        let bin = bin_name();
        format!(
            "Could not connect to running app at 127.0.0.1:{} ({e}).\n\
             -> Make sure Open Vault is running with Developer CLI Mode enabled (or `{bin} --dev`).",
            cfg.port
        )
    })?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let payload = body.map(|b| b.to_string()).unwrap_or_default();
    let req = if body.is_some() {
        format!(
            "{method} {endpoint} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-VaultShell-Dev-Token: {tok}\r\nContent-Type: application/json\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{payload}",
            port = cfg.port,
            tok = cfg.token,
            len = payload.len()
        )
    } else {
        format!(
            "{method} {endpoint} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nX-VaultShell-Dev-Token: {tok}\r\nConnection: close\r\n\r\n",
            port = cfg.port,
            tok = cfg.token
        )
    };

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Failed sending CLI request: {e}"))?;
    let _ = stream.flush();

    let mut resp_bytes = Vec::new();
    stream
        .take(MAX_DEV_RESPONSE_BYTES + 1)
        .read_to_end(&mut resp_bytes)
        .map_err(|e| format!("Failed reading CLI response: {e}"))?;
    if (resp_bytes.len() as u64) > MAX_DEV_RESPONSE_BYTES {
        return Err("Developer CLI response exceeded 16 MiB limit.".into());
    }

    let split_pos = resp_bytes
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| "Malformed HTTP response from Developer CLI Bridge".to_string())?;
    let json_slice = &resp_bytes[split_pos + 4..];
    let parsed: serde_json::Value = serde_json::from_slice(json_slice)
        .map_err(|e| format!("Malformed JSON response: {e}"))?;

    if parsed.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        let msg = parsed
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown error from Developer CLI Bridge");
        return Err(msg.to_string());
    }

    Ok(parsed)
}

fn call_rpc(
    cfg: &ServerInfoFile,
    window: Option<&str>,
    action: &str,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let body = serde_json::json!({
        "window": window,
        "action": action,
        "args": args,
    });
    let resp = call_dev_http(cfg, "POST", "/__dev/rpc", Some(&body))?;
    Ok(resp
        .get("result")
        .cloned()
        .unwrap_or(serde_json::Value::Null))
}

fn print_output(val: &serde_json::Value, as_json: bool, summary: Option<String>) {
    if as_json || summary.is_none() {
        println!(
            "{}",
            serde_json::to_string_pretty(val).unwrap_or_else(|_| val.to_string())
        );
    } else if let Some(text) = summary {
        println!("{text}");
    }
}

fn parse_grant_list(raw: &str) -> Vec<String> {
    raw.split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn read_bounded_bundle_file(canonical_dir: &Path, rel: &str, field: &str) -> Result<String, String> {
    if rel.contains('\0')
        || rel.chars().any(|c| c.is_control())
        || rel.contains("..")
        || rel.starts_with('/')
        || rel.starts_with('\\')
        || (rel.len() >= 2 && rel.as_bytes()[0].is_ascii_alphabetic() && rel.as_bytes()[1] == b':')
    {
        return Err(format!("Unsafe '{field}' path in manifest.json: {rel}"));
    }
    let candidate = canonical_dir.join(rel);
    let canonical_file = fs::canonicalize(&candidate)
        .map_err(|e| format!("Cannot read plugin {field} {}: {e}", candidate.display()))?;
    if !canonical_file.starts_with(canonical_dir) {
        return Err(format!(
            "Plugin '{field}' path escapes plugin directory via symlink: {rel}"
        ));
    }
    let meta = fs::metadata(&canonical_file)
        .map_err(|e| format!("Cannot stat plugin {field} {}: {e}", canonical_file.display()))?;
    if !meta.is_file() {
        return Err(format!("Plugin '{field}' target is not a regular file: {rel}"));
    }
    if meta.len() > MAX_LOCAL_PLUGIN_FILE_BYTES {
        return Err(format!("Plugin '{field}' exceeds 16 MiB size limit: {rel}"));
    }
    fs::read_to_string(&canonical_file)
        .map_err(|e| format!("Cannot read plugin {field} {}: {e}", canonical_file.display()))
}

fn read_local_plugin_bundle(dir_str: &str) -> Result<(String, String, Option<String>), String> {
    let dir = Path::new(dir_str);
    if !dir.is_dir() {
        return Err(format!("Plugin directory does not exist: {}", dir.display()));
    }
    let canonical_dir = fs::canonicalize(dir)
        .map_err(|e| format!("Cannot canonicalize plugin directory {}: {e}", dir.display()))?;

    let manifest_raw = read_bounded_bundle_file(&canonical_dir, "manifest.json", "manifest")?;
    let manifest_json: serde_json::Value = serde_json::from_str(&manifest_raw)
        .map_err(|e| format!("Invalid JSON in manifest.json: {e}"))?;

    let main_rel = manifest_json
        .get("main")
        .and_then(|v| v.as_str())
        .unwrap_or("main.js");
    let main_js = read_bounded_bundle_file(&canonical_dir, main_rel, "main")?;

    let styles_rel = manifest_json.get("styles").and_then(|v| v.as_str());
    let styles_css = if let Some(rel) = styles_rel {
        let sp = canonical_dir.join(rel);
        if fs::symlink_metadata(&sp).is_ok() {
            Some(read_bounded_bundle_file(&canonical_dir, rel, "styles")?)
        } else {
            None
        }
    } else if fs::symlink_metadata(canonical_dir.join("styles.css")).is_ok() {
        Some(read_bounded_bundle_file(&canonical_dir, "styles.css", "styles")?)
    } else {
        None
    };

    Ok((manifest_raw, main_js, styles_css))
}

fn run_dev_subcommand(args: &[String]) -> Result<(), String> {
    if args.is_empty() || args[0] == "-h" || args[0] == "--help" || args[0] == "help" {
        print_help();
        return Ok(());
    }

    let as_json = args.iter().any(|a| a == "--json");
    let filtered: Vec<String> = args
        .iter()
        .filter(|a| a.as_str() != "--json")
        .cloned()
        .collect();
    if filtered.is_empty() {
        print_help();
        return Ok(());
    }

    let cfg = load_server_info()?;
    let cmd = filtered[0].as_str();
    let rest = &filtered[1..];

    match cmd {
        "status" => {
            let resp = call_dev_http(&cfg, "GET", "/__dev/status", None)?;
            if as_json {
                print_output(&resp, true, None);
            } else {
                let url = resp["server"]["url"].as_str().unwrap_or("127.0.0.1");
                let pid = resp["server"]["pid"].as_u64().unwrap_or(0);
                let win_count = resp["windows"].as_array().map(|a| a.len()).unwrap_or(0);
                let st = &resp["appState"];
                let vault = st["vaultName"].as_str().unwrap_or("(no Vault open)");
                let tab = st["activeTab"].as_str().unwrap_or("(none)");
                let mode = st["baseMode"].as_str().unwrap_or("dark");
                let theme = st["activeThemeId"].as_str().unwrap_or("default");
                let p_total = st["pluginCount"].as_u64().unwrap_or(0);
                let p_active = st["activePluginCount"].as_u64().unwrap_or(0);
                println!("Server:   {url} (PID {pid}, {win_count} open window(s))");
                println!("Vault:    {vault}");
                println!("Tab:      {tab}");
                println!("Theme:    {theme} ({mode})");
                println!("Plugins:  {p_active} active / {p_total} installed");
            }
            Ok(())
        }
        "windows" => {
            let resp = call_dev_http(&cfg, "GET", "/__dev/windows", None)?;
            let wins = &resp["windows"];
            if as_json {
                print_output(wins, true, None);
            } else if let Some(arr) = wins.as_array() {
                for w in arr {
                    println!(
                        "{:<10} {:>4}x{:<4} visible={:<5} focused={:<5} title={:?}",
                        w["label"].as_str().unwrap_or(""),
                        w["width"].as_u64().unwrap_or(0),
                        w["height"].as_u64().unwrap_or(0),
                        w["visible"].as_bool().unwrap_or(false),
                        w["focused"].as_bool().unwrap_or(false),
                        w["title"].as_str().unwrap_or("")
                    );
                }
            }
            Ok(())
        }
        "screenshot" | "shot" => {
            let mut window: Option<String> = None;
            let mut out_path: Option<String> = None;
            let mut tag: Option<String> = None;
            let mut full = false;
            let mut all = false;

            let mut i = 0;
            while i < rest.len() {
                match rest[i].as_str() {
                    "-w" | "--window" => {
                        i += 1;
                        window = rest.get(i).cloned();
                    }
                    "-o" | "--out" => {
                        i += 1;
                        out_path = rest.get(i).cloned();
                    }
                    "-t" | "--tag" => {
                        i += 1;
                        tag = rest.get(i).cloned();
                    }
                    "--full" => full = true,
                    "--all" => all = true,
                    other if !other.starts_with('-') && out_path.is_none() && other.ends_with(".png") => {
                        out_path = Some(other.to_string());
                    }
                    other if !other.starts_with('-') && tag.is_none() => {
                        tag = Some(other.to_string());
                    }
                    other => return Err(format!("Unknown screenshot option: {other}")),
                }
                i += 1;
            }

            if let Some(ref p) = out_path {
                let abs = if Path::new(p).is_absolute() {
                    PathBuf::from(p)
                } else {
                    std::env::current_dir()
                        .unwrap_or_else(|_| PathBuf::from("."))
                        .join(p)
                };
                out_path = Some(abs.to_string_lossy().to_string());
            }

            if all {
                let wins_resp = call_dev_http(&cfg, "GET", "/__dev/windows", None)?;
                let mut results = Vec::new();
                if let Some(arr) = wins_resp["windows"].as_array() {
                    for w in arr {
                        if w["visible"].as_bool() != Some(true) {
                            continue;
                        }
                        let body = serde_json::json!({
                            "window": w["label"],
                            "fullDocument": full,
                            "tag": tag,
                        });
                        let shot = call_dev_http(&cfg, "POST", "/__dev/screenshot", Some(&body))?;
                        results.push(shot["screenshot"].clone());
                    }
                }
                let val = serde_json::Value::Array(results);
                if as_json {
                    print_output(&val, true, None);
                } else if let Some(arr) = val.as_array() {
                    for s in arr {
                        println!(
                            "[{}] {} ({}x{})",
                            s["window"].as_str().unwrap_or(""),
                            s["path"].as_str().unwrap_or(""),
                            s["width"].as_u64().unwrap_or(0),
                            s["height"].as_u64().unwrap_or(0)
                        );
                    }
                }
                return Ok(());
            }

            let body = serde_json::json!({
                "window": window,
                "fullDocument": full,
                "tag": tag,
                "outPath": out_path,
            });
            let resp = call_dev_http(&cfg, "POST", "/__dev/screenshot", Some(&body))?;
            let shot = &resp["screenshot"];
            let summary = format!(
                "[{}] {} ({}x{}, {} bytes)",
                shot["window"].as_str().unwrap_or("main"),
                shot["path"].as_str().unwrap_or(""),
                shot["width"].as_u64().unwrap_or(0),
                shot["height"].as_u64().unwrap_or(0),
                shot["bytes"].as_u64().unwrap_or(0)
            );
            print_output(shot, as_json, Some(summary));
            Ok(())
        }
        "plugins" => {
            let res = call_rpc(&cfg, Some("main"), "listPlugins", serde_json::json!({}))?;
            if as_json {
                print_output(&res, true, None);
            } else if let Some(arr) = res.as_array() {
                if arr.is_empty() {
                    println!("No plugins installed in active Vault.");
                } else {
                    for p in arr {
                        let err = p["errorMessage"]
                            .as_str()
                            .map(|e| format!(" [ERROR: {e}]"))
                            .unwrap_or_default();
                        println!(
                            "{:<22} v{:<8} status={:<7} enabled={:<5} ({}){err}",
                            p["id"].as_str().unwrap_or(""),
                            p["version"].as_str().unwrap_or(""),
                            p["status"].as_str().unwrap_or(""),
                            p["enabled"].as_bool().unwrap_or(false),
                            p["name"].as_str().unwrap_or("")
                        );
                    }
                }
            }
            Ok(())
        }
        "reload" => {
            let plugin_id = rest.first().cloned();
            let res = call_rpc(
                &cfg,
                Some("main"),
                "pluginReload",
                serde_json::json!({ "pluginId": plugin_id }),
            )?;
            print_output(
                &res,
                as_json,
                Some(format!(
                    "Reloaded plugin(s): {}",
                    serde_json::to_string(&res).unwrap_or_default()
                )),
            );
            Ok(())
        }
        "plugin" => {
            let sub = rest
                .first()
                .map(String::as_str)
                .ok_or("Missing `plugin` subcommand (list | install-dir | reload | enable | disable)")?;
            let sub_args = &rest[1..];
            match sub {
                "list" => run_dev_subcommand(&if as_json {
                    vec!["plugins".into(), "--json".into()]
                } else {
                    vec!["plugins".into()]
                }),
                "reload" => {
                    let plugin_id = sub_args.first().cloned();
                    let res = call_rpc(
                        &cfg,
                        Some("main"),
                        "pluginReload",
                        serde_json::json!({ "pluginId": plugin_id }),
                    )?;
                    if let Some(err) = res.get("errorMessage").and_then(|v| v.as_str()) {
                        return Err(format!("Plugin reload error: {err}"));
                    }
                    print_output(
                        &res,
                        as_json,
                        Some(format!(
                            "Plugin reload complete: {}",
                            serde_json::to_string(&res).unwrap_or_default()
                        )),
                    );
                    Ok(())
                }
                "install-dir" => {
                    let dir = sub_args
                        .first()
                        .ok_or("Usage: dev plugin install-dir <folder-path> [--enable] [--grant-required] [--grant <p1,p2>]")?;
                    let mut enable = false;
                    let mut grant_required = false;
                    let mut grants: Vec<String> = Vec::new();
                    let mut i = 1;
                    while i < sub_args.len() {
                        match sub_args[i].as_str() {
                            "--enable" => enable = true,
                            "--grant-required" => grant_required = true,
                            "--grant" => {
                                i += 1;
                                if let Some(val) = sub_args.get(i) {
                                    grants.extend(parse_grant_list(val));
                                }
                            }
                            other => return Err(format!("Unknown install-dir flag: {other}")),
                        }
                        i += 1;
                    }
                    let (manifest_raw, main_js, styles_css) = read_local_plugin_bundle(dir)?;
                    let res = call_rpc(
                        &cfg,
                        Some("main"),
                        "pluginInstallBundle",
                        serde_json::json!({
                            "manifestRaw": manifest_raw,
                            "mainJs": main_js,
                            "stylesCss": styles_css,
                            "enable": enable,
                            "grantRequired": grant_required,
                            "grantPermissions": grants,
                        }),
                    )?;
                    if let Some(err) = res.get("errorMessage").and_then(|v| v.as_str()) {
                        return Err(format!("Installed plugin failed to activate: {err}"));
                    }
                    let summary = format!(
                        "Installed '{}' v{} (status: {}, enabled: {})",
                        res["id"].as_str().unwrap_or(""),
                        res["version"].as_str().unwrap_or(""),
                        res["status"].as_str().unwrap_or(""),
                        res["enabled"].as_bool().unwrap_or(false)
                    );
                    print_output(&res, as_json, Some(summary));
                    Ok(())
                }
                "enable" => {
                    let plugin_id = sub_args
                        .first()
                        .ok_or("Usage: dev plugin enable <plugin-id> [--grant-required] [--grant <p1,p2>]")?;
                    let mut grant_required = false;
                    let mut grants: Vec<String> = Vec::new();
                    let mut i = 1;
                    while i < sub_args.len() {
                        match sub_args[i].as_str() {
                            "--grant-required" => grant_required = true,
                            "--grant" => {
                                i += 1;
                                if let Some(val) = sub_args.get(i) {
                                    grants.extend(parse_grant_list(val));
                                }
                            }
                            other => return Err(format!("Unknown enable flag: {other}")),
                        }
                        i += 1;
                    }
                    let res = call_rpc(
                        &cfg,
                        Some("main"),
                        "pluginSetEnabled",
                        serde_json::json!({
                            "pluginId": plugin_id,
                            "enabled": true,
                            "grantRequired": grant_required,
                            "grantPermissions": grants,
                        }),
                    )?;
                    if let Some(err) = res.get("errorMessage").and_then(|v| v.as_str()) {
                        return Err(format!("Plugin failed to enable: {err}"));
                    }
                    print_output(
                        &res,
                        as_json,
                        Some(format!(
                            "Enabled '{}' (status: {})",
                            plugin_id,
                            res["status"].as_str().unwrap_or("active")
                        )),
                    );
                    Ok(())
                }
                "disable" => {
                    let plugin_id = sub_args
                        .first()
                        .ok_or("Usage: dev plugin disable <plugin-id>")?;
                    let res = call_rpc(
                        &cfg,
                        Some("main"),
                        "pluginSetEnabled",
                        serde_json::json!({
                            "pluginId": plugin_id,
                            "enabled": false,
                        }),
                    )?;
                    print_output(&res, as_json, Some(format!("Disabled '{plugin_id}'")));
                    Ok(())
                }
                other => Err(format!("Unknown `plugin` subcommand: {other}")),
            }
        }
        "theme" => {
            let sub = rest.first().map(String::as_str).unwrap_or("reload");
            if sub != "reload" {
                return Err(format!("Unknown `theme` subcommand: {sub} (expected `reload`)"));
            }
            let res = call_rpc(&cfg, Some("main"), "themeReload", serde_json::json!({}))?;
            print_output(&res, as_json, Some("Rescanned Vault themes & CSS snippets.".into()));
            Ok(())
        }
        "commands" => {
            let res = call_rpc(&cfg, Some("main"), "listCommands", serde_json::json!({}))?;
            if as_json {
                print_output(&res, true, None);
            } else if let Some(arr) = res.as_array() {
                for c in arr {
                    println!(
                        "{:<34} [{}] {}",
                        c["id"].as_str().unwrap_or(""),
                        c["source"].as_str().unwrap_or(""),
                        c["title"].as_str().unwrap_or("")
                    );
                }
            }
            Ok(())
        }
        "command" => {
            let id = rest.first().ok_or("Usage: dev command <command-id>")?;
            let res = call_rpc(
                &cfg,
                Some("main"),
                "runCommand",
                serde_json::json!({ "id": id }),
            )?;
            print_output(&res, as_json, Some(format!("Executed command '{id}'")));
            Ok(())
        }
        "open-vault" => {
            let raw_path = rest.first().ok_or("Usage: dev open-vault <folder-path>")?;
            let abs = fs::canonicalize(raw_path)
                .unwrap_or_else(|_| PathBuf::from(raw_path))
                .to_string_lossy()
                .to_string();
            let res = call_rpc(
                &cfg,
                Some("main"),
                "openVaultPath",
                serde_json::json!({ "path": abs }),
            )?;
            print_output(&res, as_json, Some(format!("Opened Vault: {abs}")));
            Ok(())
        }
        "open-file" => {
            let rel = rest.first().ok_or("Usage: dev open-file <vault-rel-path>")?;
            let res = call_rpc(
                &cfg,
                Some("main"),
                "openFile",
                serde_json::json!({ "path": rel }),
            )?;
            print_output(&res, as_json, Some(format!("Opened file: {rel}")));
            Ok(())
        }
        "settings" => {
            let tab = rest.first().cloned().unwrap_or_else(|| "general".into());
            let res = call_rpc(
                &cfg,
                Some("main"),
                "openSettings",
                serde_json::json!({ "tab": tab }),
            )?;
            print_output(&res, as_json, Some(format!("Opened Settings tab: {tab}")));
            Ok(())
        }
        other => Err(format!(
            "Unknown `dev` command: '{other}'. Run `{} dev --help` for usage.",
            bin_name()
        )),
    }
}

/// Parses process CLI arguments and either executes a `dev` subcommand or signals GUI startup.
///
/// # Arguments
/// None (reads `std::env::args()`).
///
/// # Returns
/// [`CliDecision::Exit`] when help, version, or a `dev` subcommand finished, or
/// [`CliDecision::LaunchGui`] when the desktop GUI should start.
pub fn intercept_cli_args() -> CliDecision {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() {
        return CliDecision::LaunchGui {
            force_enable_dev: false,
        };
    }

    match args[0].as_str() {
        "-h" | "--help" | "help" => {
            print_help();
            CliDecision::Exit(0)
        }
        "-V" | "--version" | "version" => {
            println!("Open Vault {}", env!("CARGO_PKG_VERSION"));
            CliDecision::Exit(0)
        }
        "--dev" | "--enable-dev-cli" => CliDecision::LaunchGui {
            force_enable_dev: true,
        },
        "dev" => match run_dev_subcommand(&args[1..]) {
            Ok(()) => CliDecision::Exit(0),
            Err(err) => {
                eprintln!("Error: {err}");
                CliDecision::Exit(1)
            }
        },
        _ => CliDecision::LaunchGui {
            force_enable_dev: args.iter().any(|a| a == "--dev" || a == "--enable-dev-cli"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_non_loopback_host_and_crlf_token_in_dev_server_info() {
        let ok = ServerInfoFile {
            host: "127.0.0.1".into(),
            port: 3031,
            token: "0123456789abcdef0123456789abcdef".into(),
        };
        assert!(validate_dev_server_info(&ok).is_ok());

        let remote = ServerInfoFile {
            host: "192.168.1.5".into(),
            port: 3031,
            token: "abcd".into(),
        };
        assert!(validate_dev_server_info(&remote).is_err());

        let crlf_tok = ServerInfoFile {
            host: "127.0.0.1".into(),
            port: 3031,
            token: "abc\r\nX-Injected: 1".into(),
        };
        assert!(validate_dev_server_info(&crlf_tok).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_in_local_plugin_bundle() {
        use std::os::unix::fs::symlink;

        let base = std::env::temp_dir().join(format!("ov-devcli-test-{}", std::process::id()));
        let plugin_dir = base.join("plugin");
        let outside_dir = base.join("outside");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&plugin_dir).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();

        fs::write(outside_dir.join("secret.txt"), "top-secret").unwrap();
        fs::write(
            plugin_dir.join("manifest.json"),
            r#"{"id":"p","name":"P","main":"main.js"}"#,
        )
        .unwrap();
        symlink(outside_dir.join("secret.txt"), plugin_dir.join("main.js")).unwrap();

        assert!(read_local_plugin_bundle(plugin_dir.to_str().unwrap()).is_err());

        let _ = fs::remove_dir_all(&base);
    }
}
