/**
 * End-to-end check: real Chromium + the built extension + the real server.
 * A local "shop" page produces a 502, a console error and an uncaught error;
 * we then read it through the MCP endpoint and file issues through both MCP
 * and the side panel UI against a fake GitHub API.
 *
 *   CHROMIUM=/path/to/Chromium node e2e/run.mjs
 */
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHROMIUM = process.env.CHROMIUM;
if (!CHROMIUM) throw new Error("Set CHROMIUM to a Chromium binary (branded Chrome ignores --load-extension).");
const SITE_PORT = Number(process.env.E2E_SITE_PORT ?? 5189), SERVER_PORT = 8799, CDP_PORT = 9339;
const TOKEN = "e2e-token-0123456789abcdefghij";
const shotDir = process.env.E2E_OUT ?? mkdtempSync(path.join(tmpdir(), "pm-e2e-out-"));
// E2E_SLOW=3 stretches every pause so a person can follow a headful run
const SLOW = Number(process.env.E2E_SLOW ?? 1);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * SLOW));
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
  await fetch("/api/coupon/apply", { method: "POST" });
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
  if (req.url === "/api/coupon/apply") { res.setHeader("content-type", "application/json"); res.setHeader("x-request-id", "req-biz-7"); return res.end(JSON.stringify({ code: 10023, msg: "库存不足", data: null })); }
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

// ---- Bugadar server ----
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
const server = spawn("pnpm", ["--silent", "--filter", "@bugadar/server", "start"], {
  cwd: root,
  env: { ...process.env, BUGADAR_CONFIG: cfgPath, E2E_GH_TOKEN: "gh-fake-token" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const base = `http://127.0.0.1:${SERVER_PORT}`;
for (let i = 0; i < 50 && !(await fetch(`${base}/api/health`).then((r) => r.ok).catch(() => false)); i++) await sleep(200);

// ---- Chromium with the extension ----
const profile = mkdtempSync(path.join(tmpdir(), "pm-e2e-profile-"));
const downloads = mkdtempSync(path.join(tmpdir(), "pm-e2e-dl-"));
mkdirSync(path.join(profile, "Default"), { recursive: true });
writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false, directory_upgrade: true } }));
const ext = path.join(root, "packages/extension/dist");
const chrome = spawn(CHROMIUM, [
  ...(process.env.E2E_HEADFUL ? [] : ["--headless=new"]), `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--no-first-run", "--no-default-browser-check",
  "--window-size=1280,800", "--use-fake-ui-for-media-stream", "--auto-select-desktop-capture-source=Checkout",
  "--auto-select-tab-capture-source-by-title=Checkout", "about:blank",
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
  async eval(expr, userGesture = false) {
    const r = await this.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, userGesture });
    if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  close() { this.ws.close(); }
}

class Held extends Error {}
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
  // the worker's extension APIs can lag its debug target by a moment
  for (let i = 0; i < 40 && !(await swc.eval(`typeof chrome.storage !== "undefined"`)); i++) await sleep(100);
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

  if (process.env.E2E_HOLD) {
    // keep browser + server running so a real MCP client can be pointed at them
    console.log(`READY mcp=${base}/mcp token=${TOKEN}`);
    await new Promise((r) => { process.on("SIGTERM", r); process.on("SIGINT", r); });
    throw new Held();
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
  check(snap.includes(`POST http://127.0.0.1:${SITE_PORT}/api/orders → 502`), "snapshot has the failing POST /api/orders 502");
  check(snap.includes('"x-request-id":"req-e2e-42"'), "snapshot has the x-request-id");
  check(snap.includes("Bad Gateway: upstream timeout"), "snapshot has the failed response body");
  check(snap.includes("console.error: Order submit failed: 502"), "snapshot has the console error");
  check(snap.includes("uncaught error: Uncaught Error: boom in render"), "snapshot has the uncaught error");
  check(snap.includes(`xhr GET http://127.0.0.1:${SITE_PORT}/api/coupons → 404`), "snapshot has the XHR 404");
  check(snap.includes('click button#submit "提交订单"'), "snapshot has the click");
  check(snap.includes(`POST http://127.0.0.1:${SITE_PORT}/api/coupon/apply → 200`) && snap.includes("biz_code=10023 biz_msg=库存不足"), "snapshot flags HTTP 200 with business code 10023");
  check(snap.includes("app-version: 3.4.1") && snap.includes("__APP_VERSION__: 3.4.1-e2e"), "snapshot has app version from meta + global");
  check(snap.includes("alert: 网络繁忙"), "snapshot outline has the on-screen alert");
  check(snap.includes("token=REDACTED") && !snap.includes("abc123"), "token query param is redacted");
  const shot = await mcp("get_screenshot");
  check(shot.type === "image" && shot.data.length > 1000, "screenshot returned as image");
  const kb = (await mcp("search_knowledge_base", { query: "提交订单 502 网络繁忙" })).text;
  check(kb.includes("下单接口 /api/orders 返回 502"), "knowledge base finds the known issue");
  const created = (await mcp("create_issue", {
    tracker: "github", title: "提交订单返回 502", summary: "结算页提交订单失败", steps: ["打开结算页", "点击提交订单"],
    expected: "下单成功", actual: "提示网络繁忙", severity: "major", environment: [`URL: http://127.0.0.1:${SITE_PORT}/`], evidence: ["POST /api/orders → 502 (x-request-id=req-e2e-42)"],
  })).text;
  check(created.includes("Created github issue 1"), "MCP create_issue filed issue #1");
  check(filed[0].auth === "Bearer gh-fake-token" && filed[0].body.includes("<details><summary>Page log"), "fake GitHub got the token and the page log");

  console.log("Side panel UI:");
  await sleep(500);
  check((await panel.eval(`document.getElementById("tab-report").textContent`)) === "Report", "UI defaults to English");
  check((await panel.eval(`document.getElementById("mcp-cmd").textContent`)).includes("e2e-••••") && !(await panel.eval(`document.getElementById("mcp-cmd").textContent`)).includes(TOKEN), "MCP command on screen hides the token");
  check((await panel.eval(`document.getElementById("conn-checks").innerText`)).includes("Claude (MCP)"), "connection check lists server, bridge and Claude");
  await panel.eval(`document.getElementById("conn-test").click()`);
  await sleep(600);
  check((await panel.eval(`document.querySelector("#conn-checks li:last-child").className`)) === "ok", "Test connection sees the MCP calls made above");
  console.log("    " + (await panel.eval(`document.getElementById("conn-checks").innerText`)).split("\n").join("\n    "));
  await panel.eval(`(() => { const s = document.getElementById("lang-select"); s.value = "zh-CN"; s.dispatchEvent(new Event("change")); })()`);
  await sleep(300);
  check((await panel.eval(`document.getElementById("tab-report").textContent`)) === "报告", "switching to 简体中文 relabels the panel");
  await panel.eval(`document.getElementById("tab-inspect").click()`);
  await sleep(800);
  const problems = await panel.eval(`[...document.querySelectorAll("#events .item .head")].map(l => l.innerText.replace(/\\s+/g, " ")).join("\\n")`);
  console.log("    " + problems.split("\n").join("\n    "));
  check(problems.includes("502") && problems.includes("服务器出错") && problems.includes("POST /api/orders"), "Inspect tab lists the 502 as one row, in plain words with the path under it");
  const firstProblem = await panel.eval(`document.querySelector("#events .item .head").innerText`);
  check(firstProblem.includes("/api/orders"), "problems are in the order they happened (the 502 first)");
  check((await panel.eval(`document.querySelectorAll("#events .item").length`)) === 5, "five distinct problems, no duplicate timeline");
  check((await panel.eval(`document.getElementById("f-problems").innerText`)).replace(/\s+/g, "") === "问题5", "the Problems filter shows its count");
  check(problems.includes("业务错误：库存不足"), "business code row says what went wrong");
  await panel.eval(`document.getElementById("f-network").click()`);
  await sleep(300);
  const net = await panel.eval(`[...document.querySelectorAll("#events .item")].map(l => l.innerText).join("\\n")`);
  check(net.includes("GET /api/cart"), "Network filter also lists the successful request");
  await panel.eval(`document.querySelector("#events .item details summary").click()`);
  await sleep(200);
  check((await panel.eval(`document.querySelector("#events details[open] pre").innerText`)).includes('"items": 1'), "expanding a 200 shows its response body (pretty JSON)");
  await panel.eval(`document.getElementById("f-problems").click()`);
  await panel.send("Page.enable");
  await panel.send("Emulation.setDeviceMetricsOverride", { width: 400, height: 900, deviceScaleFactor: 2, mobile: false });
  writeFileSync(path.join(shotDir, "panel-inspect.png"), Buffer.from((await panel.send("Page.captureScreenshot")).data, "base64"));

  await panel.eval(`document.getElementById("tab-ask").click()`);
  check(await panel.eval(`document.getElementById("ask-form").hidden && document.getElementById("chat").hidden`), "no API key: no chat box in the panel");
  check((await panel.eval(`document.getElementById("g-prompts").children.length`)) === 3, "no API key: shows prompts to paste into Claude Code");
  check((await panel.eval(`document.querySelectorAll("#flow li").length`)) === 4 && !(await panel.eval(`document.getElementById("flow-box").open`)), "Ask tab has the 4-step flow, folded");
  check(/正在记录|正在記錄|recording/i.test(await panel.eval(`document.getElementById("ask-hint-title").textContent`)), "status row says the page is being recorded");
  await panel.eval(`(() => { document.getElementById("kb-input").value = "上传图片 413 是什么意思"; document.getElementById("kb-form").requestSubmit(); })()`);
  await sleep(600);
  const askText = await panel.eval(`document.getElementById("kb-results").innerText`);
  check(askText.includes("为什么上传图片失败（413）"), "knowledge base search shows hits");
  check(!(await panel.eval(`document.getElementById("ask-hint").hidden`)), "Ask tab shows the MCP setup hint when no model is set");
  writeFileSync(path.join(shotDir, "panel-ask.png"), Buffer.from((await panel.send("Page.captureScreenshot")).data, "base64"));

  await panel.eval(`document.getElementById("r-notes").value = "提交订单一直提示网络繁忙"`);
  await panel.eval(`document.getElementById("tab-report").click()`);
  await sleep(1800);
  check(!(await panel.eval(`document.getElementById("r-draft").classList.contains("primary")`)), "step 3 drafts by itself; refresh is a small secondary button");
  check((await panel.eval(`document.getElementById("r-severity").value`)) === "critical", "an order that cannot be placed defaults to the top severity");
  const title = await panel.eval(`document.getElementById("r-title").value`);
  check(title === "提交订单一直提示网络繁忙", "Report tab drafts from notes");
  const evidence = await panel.eval(`document.getElementById("r-evidence").value`);
  check(evidence.includes("POST /api/orders → 502 (x-request-id=req-e2e-42)"), "draft evidence carries the trace id");
  check(evidence.includes('POST /api/coupon/apply → 200 code=10023 "库存不足"'), "draft evidence carries the business error code");
  check((await panel.eval(`document.getElementById("r-actual").value`)).includes("/api/orders → 502"), "draft 'actual' leads with the 502, not the 404");
  check((await panel.eval(`document.querySelectorAll("#m-gallery img").length`)) === 1, "drafting took a first screenshot");
  await panel.eval(`document.getElementById("m-shot").click()`);
  await sleep(800);
  check((await panel.eval(`document.querySelectorAll("#m-gallery img").length`)) === 2, "second screenshot added to the gallery");

  // recording: real tab capture needs a person to click the toolbar icon, so here
  // the screen picker is stood in by an animated canvas; everything after the
  // video source (MediaRecorder, preview, export, report) is the real code path.
  await panel.eval(`(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 640, height: 400 });
    const g = c.getContext("2d"); let n = 0;
    setInterval(() => { g.fillStyle = n % 2 ? "#2f6feb" : "#d64545"; g.fillRect(0, 0, 640, 400); g.fillStyle = "#fff"; g.font = "48px sans-serif"; g.fillText("frame " + n++, 40, 200); }, 66);
    navigator.mediaDevices.getDisplayMedia = async () => c.captureStream(15);
  })()`);
  await panel.eval(`document.getElementById("m-rec").click()`, true);
  await sleep(1500);
  const recStatus = await panel.eval(`document.getElementById("m-status").textContent + " | " + document.getElementById("m-rec").textContent`);
  console.log(`    recorder: ${recStatus}`);
  const recording = await panel.eval(`document.getElementById("m-rec").classList.contains("rec-on")`);
  if (recording) {
    await shop.eval(`document.getElementById("submit").click()`);
    await sleep(2500);
    await panel.eval(`document.getElementById("m-rec").click()`);
    await sleep(1000);
    check(!(await panel.eval(`document.getElementById("m-recording").hidden`)), "recording finished and is shown in the panel");
  } else {
    console.log("    (recording not available in this headless run; skipping recording checks)");
  }
  writeFileSync(path.join(shotDir, "panel-report.png"), Buffer.from((await panel.send("Page.captureScreenshot", { captureBeyondViewport: true })).data, "base64"));

  // export
  await panel.eval(`document.getElementById("r-export").click()`);
  let exported = [];
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const root = path.join(downloads, "bugadar");
    try {
      const dirs = readdirSync(root);
      if (dirs.length) {
        const dir = path.join(root, dirs[0]);
        exported = readdirSync(dir).filter((f) => !f.endsWith(".crdownload"));
        if (exported.includes("report.md") && exported.includes("page-snapshot.json") && (!recording || exported.includes("recording.webm"))) {
          var exportDir = dir;
          break;
        }
      }
    } catch {}
  }
  check(!!exportDir, `export saved files to Downloads/bugadar/<folder>: ${exported.join(", ")}`);
  check(exported.includes("screenshot-1.png") && exported.includes("screenshot-2.png"), "both screenshots exported");
  if (recording) check(statSync(path.join(exportDir, "recording.webm")).size > 1000, "recording.webm exported and not empty");
  const md = readFileSync(path.join(exportDir, "report.md"), "utf8");
  writeFileSync(path.join(shotDir, "report.md"), md);
  check(md.startsWith("# 提交订单一直提示网络繁忙"), "report.md has the title");
  check(/\| 请求 \| POST \/api\/orders \| HTTP 502 \| x-request-id: req-e2e-42 \|/.test(md), "report.md key messages: 502 with trace id");
  check(md.includes("HTTP 200 · code 10023") && md.includes("库存不足"), "report.md key messages: business code 10023");
  check(md.includes("Uncaught Error: boom in render"), "report.md includes the uncaught error");
  check(md.includes("](screenshot-1.png)") && md.includes("](screenshot-2.png)"), "report.md embeds both screenshots");
  if (recording) check(md.includes("[recording.webm](recording.webm)") && md.includes("录影期间发生的事件"), "report.md links the recording and lists events during it");
  check(!md.includes("abc123") && !md.includes("13812345678"), "report.md has no leaked token or phone number");

  await panel.eval(`(() => { const s = document.getElementById("lang-select"); s.value = "zh-TW"; s.dispatchEvent(new Event("change")); })()`);
  await sleep(300);
  check((await panel.eval(`document.getElementById("tab-report").textContent + "|" + document.getElementById("r-export").textContent`)) === "報告|匯出 Markdown", "繁體中文 is available");
  await panel.eval(`window.confirm = () => true; document.getElementById("r-form").requestSubmit()`);
  await sleep(1200);
  const result = await panel.eval(`document.getElementById("r-result").innerText`);
  check(result.includes("#2") && result.includes("https://github.example/acme/shop/issues/2"), "side panel filed issue #2 and shows the link");
  check(filed[1].title === "提交订单一直提示网络繁忙", "fake GitHub got the side panel's draft");

  ok = true;
  console.log(`\nAll checks passed. Screenshots: ${shotDir}`);
  if (process.env.E2E_KEEP) {
    // leave the windows open for a person to look at; MCP stays reachable
    console.log(`KEPT mcp=${base}/mcp downloads=${exportDir}`);
    await new Promise((r) => { process.on("SIGTERM", r); process.on("SIGINT", r); });
  }
  for (const c of [panel, shop, swc, browser]) c.close();
} catch (e) {
  if (e instanceof Held) {
    ok = true;
  } else {
    console.error(e.message);
    console.error("--- server log ---\n" + serverLog);
  }
} finally {
  chrome.kill();
  server.kill();
  site.close();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
  rmSync(downloads, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
}
