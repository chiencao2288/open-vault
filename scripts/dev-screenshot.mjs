#!/usr/bin/env node
/**
 * CLI helper for capturing WebView PNG screenshots and triggering dev UI inspection
 * actions against a running debug build of Open Vault / VaultShell.
 *
 * Usage examples:
 *   npm run dev:shot
 *   npm run dev:shot -- --windows
 *   npm run dev:shot -- --window settings --tag plugins
 *   npm run dev:shot -- --all --tag audit
 *   npm run dev:shot -- --full --tag full-doc
 *   npm run dev:shot -- --action openVaultPath --args '{"path":"/tmp/demo-vault"}'
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const screenshotDir = process.env.VAULTSHELL_SCREENSHOT_DIR || path.join(repoRoot, '.dev-screenshots');
const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
const primaryConfigPath = path.join(xdgConfig, 'open-vault', 'dev-server.json');
const fallbackConfigPath = path.join(screenshotDir, 'dev-server.json');

function parseArgs(argv) {
  const opts = {
    windows: false,
    all: false,
    fullDocument: false,
    window: undefined,
    tag: undefined,
    action: undefined,
    args: {},
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--windows' || arg === '--list') opts.windows = true;
    else if (arg === '--all') opts.all = true;
    else if (arg === '--full') opts.fullDocument = true;
    else if (arg === '--window' || arg === '-w') opts.window = argv[++i];
    else if (arg === '--tag' || arg === '-t') opts.tag = argv[++i];
    else if (arg === '--action') opts.action = argv[++i];
    else if (arg === '--args') opts.args = JSON.parse(argv[++i] || '{}');
    else if (!arg.startsWith('-') && !opts.tag) opts.tag = arg;
  }
  return opts;
}

function loadServerConfig() {
  const target = fs.existsSync(primaryConfigPath)
    ? primaryConfigPath
    : fallbackConfigPath;
  if (!fs.existsSync(target)) {
    throw new Error(
      `Dev server config not found at ${primaryConfigPath}.\nEnable 'Settings -> Developer -> Developer CLI Bridge' in Open Vault, or launch with '--dev'.`
    );
  }
  return JSON.parse(fs.readFileSync(target, 'utf8'));
}

async function requestDev(cfg, method, endpoint, body) {
  const res = await fetch(`${cfg.url}${endpoint}`, {
    method,
    headers: {
      'X-VaultShell-Dev-Token': cfg.token,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cfg = loadServerConfig();

  if (opts.windows) {
    const data = await requestDev(cfg, 'GET', '/__dev/windows');
    console.log(JSON.stringify(data.windows, null, 2));
    return;
  }

  if (opts.action) {
    const data = await requestDev(cfg, 'POST', '/__dev/action', {
      window: opts.window,
      action: opts.action,
      args: opts.args,
    });
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  if (opts.all) {
    const { windows } = await requestDev(cfg, 'GET', '/__dev/windows');
    const results = [];
    for (const win of windows) {
      if (!win.visible) continue;
      const shot = await requestDev(cfg, 'POST', '/__dev/screenshot', {
        window: win.label,
        fullDocument: opts.fullDocument,
        tag: opts.tag,
      });
      results.push(shot.screenshot);
    }
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  const data = await requestDev(cfg, 'POST', '/__dev/screenshot', {
    window: opts.window,
    fullDocument: opts.fullDocument,
    tag: opts.tag,
  });
  console.log(JSON.stringify(data.screenshot, null, 2));
}

main().catch((err) => {
  console.error(`[dev:shot] ${err.message || err}`);
  process.exit(1);
});
