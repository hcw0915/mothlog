/**
 * End-to-end check: real Chromium + the built extension + the real server.
 * A local "shop" page produces a 502, a console error and an uncaught error;
 * we then read it through the MCP endpoint and file issues through both MCP
 * and the side panel UI against a fake GitHub API.
 *
 *   CHROMIUM=/path/to/Chromium node e2e/run.mjs
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROMIUM = process.env.CHROMIUM;
if (!CHROMIUM) throw new Error("Set CHROMIUM to a Chromium binary (branded Chrome ignores --load-extension).");
const SITE_PORT = 5179, SERVER_PORT = 8799, CDP_PORT = 9339;
const TOKEN = "e2e-token-0123456789abcdefghij";
const shotDir = process.env.E2E_OUT ?? mkdtempSync(path.join(tmpdir(), "pm-e2e-out-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (cond, msg) => {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`  ✓ ${msg}`);
};

// ---- fake shop + fake GitHub ----
const filed = [];
const site = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.setHeader("set-cookie", "sid=secret");
    return res.end(`<!doctype html><meta name="app-version" content="3.4.1"><title>Checkout</title>
<h1>确认订单</h1><button id="submit">提交订单</button><div id="msg"></div>
<script>
window.__APP_VERSION__ = "3.4.1-e2e";
fetch("/api/cart?token=abc123").then(r => r.json());
document.getElementById("submit").onclick = async () => {
  const r = await fetch("/api/orders", { method: "POST", body: JSON.stringify({ phone: "13812345678" }) });
  if (!r.ok) { console.error("Order submit failed:", r.status); const d = document.getElementById("msg"); d.setAttribute("role","alert"); d.textContent = "网络繁忙，请稍后再试"; }
  setTimeout(() => { throw new Error("boom in render"); });
  const x = new XMLHttpRequest(); x.open("GET", "/api/coupons"); x.send();
};
</script>`);
  }
  if (req.url?.startsWith("/api/cart")) return res.end(JSON.stringify({ items: 1 }));
  if (req.url === "/api/orders") {
    res.statusCode = 502;
    res.setHeader("x-request-id", "req-e2e-42");
    res.setHeader("access-control-expose-headers", "x-request-id");
    return res.end("Bad Gateway: upstream timeout");
  }
  if (req.url === "/api/coupons") { res.statusCode = 404; return res.end("no coupons"); }
  if (req.url === "/gh/repos/acme/shop/issues" && req.method === "POST") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      filed.push({ auth: req.headers.authorization, ...JSON.parse(body) });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ number: filed.length, html_url: `https://github.example/acme/shop/issues/${filed.length}` }));
    });
    return;
  }
  res.statusCode = 404;
  res.end();
});
await new Promise((r) => site.listen(SITE_PORT, "127.0.0.1", r));

// ---- pagemedic server ----
const work = mkdtempSync(path.join(tmpdir(), "pm-e2e-"));
const cfgPath = path.join(work, "config.json");
writeFileSync(cfgPath, JSON.stringify({
  server: { port: SERVER_PORT, token: TOKEN },
  dataDir: path.join(work, "data"),
  appInfo: { meta: ["app-version"], globals: ["__APP_VERSION__"] },
  kb: { type: "markdown", dir: "examples/kb" },
  llm: { type: "none" },
  trackers: { github: { repo: "acme/shop", token: "env:E2E_GH_TOKEN", apiBase: `http://127.0.0.1:${SITE_PORT}/gh` } },
}));
const server = spawn("pnpm", ["--silent", "--filter", "@pagemedic/server", "start"], {
  cwd: root,
  env: { ...process.env, PAGEMEDIC_CONFIG: cfgPath, E2E_GH_TOKEN: "gh-fake-token" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const base = `http://127.0.0.1:${SERVER_PORT}`;
for (let i = 0; i < 50 && !(await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)); i++) await sleep(200);

// ---- Chromium with the extension ----
const profile = mkdtempSync(path.join(tmpdir(), "pm-e2e-profile-"));
const ext = path.join(root, "packages/extension/dist");
const chrome = spawn(CHROMIUM, [
  "--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run", "--no-default-browser-check",
  "--window-size=1280,800", "about:blank",
], { stdio: "ignore" });

async function cdpTargets() {
  return fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json());
}
class Cdp {
  static async open(wsUrl) {
    const c = new Cdp();
    c.ws = new WebSocket(wsUrl);
    c.id = 0; c.waiters = new Map(); c.listeners = [];
    c.ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && c.waiters.has(msg.id)) { c.waiters.get(msg.id)(msg); c.waiters.delete(msg.id); }
      else for (const l of c.listeners) l(msg);
    };
    await new Promise((r, j) => { c.ws.onopen = r; c.ws.onerror = j; });
    return c;
  }
  send(method, params = {}) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((r, j) => this.waiters.set(id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result))));
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  close() { this.ws.close(); }
}

let ok = false;
try {
  let sw;
  for (let i = 0; i < 50 && !sw; i++) {
    sw = (await cdpTargets().catch(() => [])).find((t) => t.type === "service_worker" && t.url.includes("background.js"));
    if (!sw) await sleep(200);
  }
  if (!sw) throw new Error("extension service worker not found");
  const extId = new URL(sw.url).host;
  console.log(`extension ${extId}`);
  const swc = await Cdp.open(sw.webSocketDebuggerUrl);
  await swc.eval(`chrome.storage.local.set({ serverUrl: "${base}", token: "${TOKEN}" })`);

  // open the shop in a tab, interact
  const browser = await Cdp.open((await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`).then((r) => r.json())).webSocketDebuggerUrl);
  const { targetId: shopTarget } = await browser.send("Target.createTarget", { url: `http://127.0.0.1:${SITE_PORT}/` });
  await sleep(1500);
  const shop = await Cdp.open((await cdpTargets()).find((t) => t.id === shopTarget).webSocketDebuggerUrl);
  await shop.eval(`document.getElementById("submit").click()`);
  await sleep(1200);
  const tabId = await swc.eval(`chrome.tabs.query({ url: "http://127.0.0.1:${SITE_PORT}/*" }).then(t => t[0].id)`);

  // open the side panel UI pinned to the shop tab, in its own window
  const { targetId: panelTarget } = await browser.send("Target.createTarget", { url: `chrome-extension://${extId}/sidepanel.html?tab=${tabId}`, newWindow: true });
  await sleep(1500);
  const panel = await Cdp.open((await cdpTargets()).find((t) => t.id === panelTarget).webSocketDebuggerUrl);
  for (let i = 0; i < 30; i++) {
    const cfg = await fetch(`${base}/api/config`, { headers: { authorization: `Bearer ${TOKEN}` } }).then((r) => r.json());
    if (cfg.browserConnected) break;
    await sleep(200);
  }

  console.log("MCP (as Claude Code would call it):");
  const mcp = async (name, args = {}) => {
    const r = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }).then((x) => x.json());
    if (r.result?.isError) throw new Error(`${name}: ${r.result.content[0].text}`);
    return r.result.content[0];
  };
  const snap = (await mcp("get_page_snapshot")).text;
  check(snap.includes("POST http://127.0.0.1:5179/api/orders → 502"), "snapshot has the failing POST /api/orders 502");
  check(snap.includes('"x-request-id":"req-e2e-42"'), "snapshot has the x-request-id");
  check(snap.includes("Bad Gateway: upstream timeout"), "snapshot has the failed response body");
  check(snap.includes("console.error: Order submit failed: 502"), "snapshot has the console error");
  check(snap.includes("uncaught error: Uncaught Error: boom in render"), "snapshot has the uncaught error");
  check(snap.includes("xhr GET http://127.0.0.1:5179/api/coupons → 404"), "snapshot has the XHR 404");
  check(snap.includes('click button#submit "提交订单"'), "snapshot has the click");
  check(snap.includes("app-version: 3.4.1") && snap.includes("__APP_VERSION__: 3.4.1-e2e"), "snapshot has app version from meta + global");
  check(snap.includes("alert: 网络繁忙"), "snapshot outline has the on-screen alert");
  check(snap.includes("token=REDACTED") && !snap.includes("abc123"), "token query param is redacted");
  const shot = await mcp("get_screenshot");
  check(shot.type === "image" && shot.data.length > 1000, "screenshot returned as image");
  const kb = (await mcp("search_knowledge_base", { query: "提交订单 502 网络繁忙" })).text;
  check(kb.includes("下单接口 /api/orders 返回 502"), "knowledge base finds the known issue");
  const created = (await mcp("create_issue", {
    tracker: "github", title: "提交订单返回 502", summary: "结算页提交订单失败", steps: ["打开结算页", "点击提交订单"],
    expected: "下单成功", actual: "提示网络繁忙", severity: "major", environment: ["URL: http://127.0.0.1:5179/"], evidence: ["POST /api/orders → 502 (x-request-id=req-e2e-42)"],
  })).text;
  check(created.includes("Created github issue 1"), "MCP create_issue filed issue #1");
  check(filed[0].auth === "Bearer gh-fake-token" && filed[0].body.includes("<details><summary>Page log"), "fake GitHub got the token and the page log");

  console.log("Side panel UI:");
  await panel.eval(`document.getElementById("tab-inspect").click()`);
  await sleep(800);
  const problems = await panel.eval(`[...document.querySelectorAll("#problems li")].map(l => l.textContent).join("\\n")`);
  check(problems.includes("/api/orders → 502"), "Inspect tab lists the 502");
  const firstProblem = await panel.eval(`document.querySelector("#problems li").textContent`);
  check(firstProblem.includes("/api/orders → 502"), "problems are in the order they happened (the 502 first)");
  await panel.send("Page.enable");
  await panel.send("Emulation.setDeviceMetricsOverride", { width: 400, height: 900, deviceScaleFactor: 2, mobile: false });
  writeFileSync(path.join(shotDir, "panel-inspect.png"), Buffer.from((await panel.send("Page.captureScreenshot")).data, "base64"));

  await panel.eval(`document.getElementById("tab-ask").click()`);
  await panel.eval(`(() => { const i = document.getElementById("ask-input"); i.value = "上传图片 413 是什么意思"; document.getElementById("ask-form").requestSubmit(); })()`);
  await sleep(600);
  const askText = await panel.eval(`document.getElementById("chat").innerText`);
  check(askText.includes("为什么上传图片失败（413）"), "Ask tab (no model) shows knowledge base hits");
  check(!(await panel.eval(`document.getElementById("ask-hint").hidden`)), "Ask tab shows the MCP setup hint when no model is set");
  writeFileSync(path.join(shotDir, "panel-ask.png"), Buffer.from((await panel.send("Page.captureScreenshot")).data, "base64"));

  await panel.eval(`document.getElementById("r-notes").value = "提交订单一直提示网络繁忙"`);
  await panel.eval(`document.getElementById("tab-report").click()`);
  await sleep(300);
  await panel.eval(`document.getElementById("r-draft").click()`);
  await sleep(1200);
  const title = await panel.eval(`document.getElementById("r-title").value`);
  check(title === "提交订单一直提示网络繁忙", "Report tab drafts from notes");
  const evidence = await panel.eval(`document.getElementById("r-evidence").value`);
  check(evidence.includes("POST /api/orders → 502 (x-request-id=req-e2e-42)"), "draft evidence carries the trace id");
  check((await panel.eval(`document.getElementById("r-actual").value`)).includes("/api/orders → 502"), "draft 'actual' leads with the 502, not the 404");
  check(!(await panel.eval(`document.getElementById("r-shot-preview").hidden`)), "screenshot preview shown");
  await panel.eval(`window.confirm = () => true; document.getElementById("r-form").requestSubmit()`);
  await sleep(1200);
  const result = await panel.eval(`document.getElementById("r-result").innerText`);
  check(result.includes("#2") && result.includes("https://github.example/acme/shop/issues/2"), "side panel filed issue #2 and shows the link");
  check(filed[1].title === "提交订单一直提示网络繁忙", "fake GitHub got the side panel's draft");
  writeFileSync(path.join(shotDir, "panel-report.png"), Buffer.from((await panel.send("Page.captureScreenshot")).data, "base64"));

  for (const c of [panel, shop, swc, browser]) c.close();
  ok = true;
  console.log(`\nAll checks passed. Screenshots: ${shotDir}`);
} catch (e) {
  console.error(e.message);
  console.error("--- server log ---\n" + serverLog);
} finally {
  chrome.kill();
  server.kill();
  site.close();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
}
