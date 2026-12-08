/**
 * Opens a Chromium window with Mothlog already loaded and its settings filled in
 * from config.local.json, on the page you give (default: the demo shop).
 *
 *   pnpm browser [url]
 *
 * Branded Google Chrome ignores --load-extension, so this uses Chromium
 * (CHROMIUM=/path/to/binary, or the one Playwright downloaded). The profile is
 * kept in data/chromium-profile, so the extension and its settings persist.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync, openSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const url = process.argv[2] ?? "http://127.0.0.1:5179/";
const CDP_PORT = Number(process.env.MOTHLOG_CDP_PORT ?? 9340);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const cache = path.join(homedir(), "Library/Caches/ms-playwright");
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of dirs) {
    for (const rel of ["chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium", "chrome-linux/chrome"]) {
      const p = path.join(cache, d, rel);
      if (existsSync(p)) return p;
    }
  }
  throw new Error("No Chromium found. Run `pnpm dlx playwright install chromium`, or set CHROMIUM.");
}

const cfg = JSON.parse(readFileSync(path.join(root, "config.local.json"), "utf8"));
const serverUrl = `http://${cfg.server.host ?? "127.0.0.1"}:${cfg.server.port ?? 8787}`;
const ext = path.join(root, "packages/extension/dist");
if (!existsSync(path.join(ext, "manifest.json"))) throw new Error("Build the extension first: pnpm build");
const profile = path.join(root, "data/chromium-profile");
mkdirSync(path.join(profile, "Default"), { recursive: true });

// Pin the toolbar icon. An unpacked extension's id is derived from its path:
// sha256(path), first 32 hex digits mapped 0-f → a-p.
const extId = [...createHash("sha256").update(ext).digest("hex").slice(0, 32)].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
const prefsPath = path.join(profile, "Default", "Preferences");
const prefs = existsSync(prefsPath) ? JSON.parse(readFileSync(prefsPath, "utf8")) : {};
prefs.extensions ??= {};
prefs.extensions.pinned_extensions = [...new Set([...(prefs.extensions.pinned_extensions ?? []), extId])];
writeFileSync(prefsPath, JSON.stringify(prefs));

// Chromium's own log, so a crash leaves a trace (e.g. FATAL lines)
const log = openSync(path.join(root, "data/chromium.log"), "a");
const child = spawn(findChromium(), [
  `--user-data-dir=${profile}`, `--remote-debugging-port=${CDP_PORT}`,
  `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
  // lets this dedicated window record a tab without the toolbar click Chrome
  // otherwise requires first (tab capture's activeTab gate)
  `--allowlisted-extension-id=${extId}`,
  "--no-first-run", "--no-default-browser-check", "--window-position=120,60", "--window-size=1500,950", url,
  "--enable-logging=stderr",
], { detached: true, stdio: ["ignore", log, log] });
child.unref();

async function targets() {
  return fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
}
async function evalIn(wsUrl, expression, userGesture = false) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  const res = await new Promise((r) => {
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id === 1) r(msg); };
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true, userGesture } }));
  });
  ws.close();
  if (res.error || res.result?.exceptionDetails) throw new Error(JSON.stringify(res.error ?? res.result.exceptionDetails));
  return res.result.result.value;
}

let sw;
for (let i = 0; i < 60 && !sw; i++) {
  sw = (await targets()).find((t) => t.type === "service_worker" && t.url.includes("background.js"));
  if (!sw) await sleep(250);
}
if (!sw) throw new Error("Mothlog did not start in Chromium.");
// the worker's extension APIs can lag its debug target by a moment
for (let i = 0; i < 40 && !(await evalIn(sw.webSocketDebuggerUrl, `typeof chrome.storage !== "undefined"`)); i++) await sleep(250);
await evalIn(sw.webSocketDebuggerUrl, `chrome.storage.local.set(${JSON.stringify({ serverUrl, token: cfg.server.token })})`);
console.log(`Mothlog loaded (${new URL(sw.url).host}), settings filled: ${serverUrl}`);
console.log(`CDP on ${CDP_PORT}. Click the Mothlog toolbar icon (or Alt+Shift+P) to open the side panel.`);
