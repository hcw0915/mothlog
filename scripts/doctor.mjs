/**
 * Checks every link between Claude and the page you have open, and says how
 * to fix the first one that is broken.
 *
 *   pnpm check
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cfgPath = process.env.MOTHLOG_CONFIG ?? path.join(root, "config.local.json");
const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;
let failed = 0;
const ok = (label, note = "") => console.log(`${green("✓")} ${label}${note ? dim(`  ${note}`) : ""}`);
const bad = (label, fix) => {
  failed++;
  console.log(`${red("✗")} ${label}\n  ${dim("→")} ${fix}`);
};
const ago = (t) => {
  const s = Math.round((Date.now() - t) / 1000);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

console.log("Mothlog doctor\n");

// 1. config
if (!existsSync(cfgPath)) {
  bad("config file", `${cfgPath} not found. Run: pnpm init-config`);
  process.exit(1);
}
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
const base = `http://${cfg.server?.host ?? "127.0.0.1"}:${cfg.server?.port ?? 8787}`;
const token = cfg.server?.token ?? "";
ok("config file", path.relative(process.cwd(), cfgPath) || cfgPath);

// 2. server up
const health = await fetch(`${base}/api/health`).then((r) => r.json()).catch(() => null);
if (!health?.ok) {
  bad(`server at ${base}`, "Not running. Start it with: pnpm server");
  process.exit(1);
}
ok(`server at ${base}`);

// 3. token
const res = await fetch(`${base}/api/config`, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
if (!res || res.status === 401) {
  bad("token", "The server rejected the token in config.local.json. Restart the server after changing the config.");
  process.exit(1);
}
const info = await res.json();
ok("token accepted", `knowledge base: ${info.kb} · model: ${info.llm?.label ?? "none (MCP)"}`);

// 3b. the extension and the server are updated separately
const extVersion = JSON.parse(readFileSync(path.join(root, "packages/extension/static/manifest.json"), "utf8")).version;
if (info.version && info.version !== extVersion) bad("versions match", `The server is v${info.version} but the extension in this repo is v${extVersion}. Restart the server (pnpm server), run pnpm build, and reload Mothlog in chrome://extensions.`);
else ok("versions match", `v${info.version ?? "?"}`);

// 4. side panel
if (info.browserConnected) ok("side panel connected", "Claude can read the page it is open on");
else bad("side panel connected", "Open the Mothlog side panel in Chrome (click the toolbar icon or press Alt+Shift+P). Claude reads the page through it.");

// 5. MCP endpoint answers
const rpc = (method, params, id) =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream", "x-mothlog-doctor": "1" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  }).then((r) => r.json());
try {
  await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mothlog-doctor", version: "1" } }, 1);
  const tools = (await rpc("tools/list", {}, 2)).result.tools.map((t) => t.name);
  ok("MCP endpoint", `${base}/mcp · ${tools.length} tools`);
} catch (e) {
  bad("MCP endpoint", `${base}/mcp did not answer: ${e.message}`);
}

// 6. Claude Code registration
const claude = await new Promise((resolve) => {
  execFile("claude", ["mcp", "get", "mothlog"], { timeout: 30_000 }, (err, stdout, stderr) => resolve({ err, out: `${stdout}${stderr}` }));
});
if (claude.err?.code === "ENOENT") {
  console.log(`${dim("–")} Claude Code CLI not found ${dim("(skipped; for Claude desktop add the server in its settings)")}`);
} else if (!/mothlog:/i.test(claude.out)) {
  bad("registered in Claude Code", `Not added yet. Run:\n    claude mcp add --scope user --transport http mothlog ${base}/mcp --header "Authorization: Bearer <token from config.local.json>"`);
} else {
  const url = /URL:\s*(\S+)/.exec(claude.out)?.[1];
  const status = /Status:\s*(.+)/.exec(claude.out)?.[1]?.trim() ?? "?";
  const scope = /Scope:\s*(.+)/.exec(claude.out)?.[1]?.trim() ?? "";
  if (url && url !== `${base}/mcp`) bad("registered in Claude Code", `It points at ${url}, but the server is ${base}/mcp. Remove and add it again.`);
  else if (!/connected/i.test(status) || /fail|error/i.test(status)) bad("registered in Claude Code", `Status: ${status}. If the token changed, remove it (claude mcp remove mothlog) and add it again.`);
  else ok("registered in Claude Code", `${status} · ${scope}`);
}

// 7. has Claude actually called in?
const m = info.mcp ?? { calls: 0 };
if (m.lastAt) ok("Claude has called Mothlog", `${ago(m.lastAt)} · ${m.client ?? "MCP client"}${m.lastTool ? ` · ${m.lastTool}` : ""}`);
else console.log(`${dim("–")} No Claude call since the server started ${dim("(start a new Claude Code conversation and ask about the page)")}`);

console.log(failed ? `\n${red(`${failed} problem(s)`)} — fix the first one and run pnpm check again.` : `\n${green("All good.")}`);
process.exit(failed ? 1 : 0);
