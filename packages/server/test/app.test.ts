import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { CreatedIssue, IssueDraft } from "@bugadar/shared";
import { buildApp } from "../src/app";
import { ConfigSchema } from "../src/config";
import { MarkdownKb } from "../src/kb/markdown";
import { createServices } from "../src/services";
import type { Tracker } from "../src/trackers";
import { sampleSnapshot } from "../../shared/test/fixtures";

const TOKEN = "t".repeat(32);
const HOST = "127.0.0.1:8787";

class FakeTracker implements Tracker {
  readonly id = "fake";
  readonly label = "Fake";
  last?: { draft: IssueDraft; hasSnapshot: boolean; hasShot: boolean };
  async create(draft: IssueDraft, att: { snapshot?: unknown; screenshot?: unknown }): Promise<CreatedIssue> {
    this.last = { draft, hasSnapshot: !!att.snapshot, hasShot: !!att.screenshot };
    return { tracker: "fake", id: "1", url: "https://tracker.example/1", warnings: [] };
  }
}

function setup() {
  const config = ConfigSchema.parse({ server: { token: TOKEN }, dataDir: mkdtempSync(path.join(tmpdir(), "pm-data-")) });
  const tracker = new FakeTracker();
  const services = createServices(config, {
    kb: new MarkdownKb(path.resolve(__dirname, "../../../examples/kb")),
    llm: null,
    trackers: new Map([["fake", tracker]]),
  });
  const app = buildApp(services);
  const req = (p: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    app.request(p, { ...init, headers: { host: HOST, authorization: `Bearer ${TOKEN}`, ...(init.headers ?? {}) } });
  return { app, services, tracker, req };
}

/** Plays the side panel: answers bridge requests with a fixed snapshot. */
function fakeBrowser(services: ReturnType<typeof setup>["services"]) {
  return services.bridge.connect(async (r) => {
    queueMicrotask(() => {
      if (r.type === "snapshot") services.bridge.reply({ id: r.id, ok: true, snapshot: sampleSnapshot() });
      else if (r.type === "screenshot") services.bridge.reply({ id: r.id, ok: true, screenshot: { dataUrl: "data:image/png;base64,iVBORw0KGgo=", capturedAt: 1 } });
    });
  });
}

describe("security", () => {
  it("rejects missing or wrong tokens", async () => {
    const { app } = setup();
    expect((await app.request("/api/config", { headers: { host: HOST } })).status).toBe(401);
    expect((await app.request("/api/config", { headers: { host: HOST, authorization: "Bearer nope" } })).status).toBe(401);
  });

  it("rejects non-loopback hosts (DNS rebinding)", async () => {
    const { req } = setup();
    expect((await req("/api/config", { headers: { host: "evil.example:8787" } })).status).toBe(403);
  });

  it("rejects web-page origins but allows extension origins", async () => {
    const { req } = setup();
    expect((await req("/api/config", { headers: { origin: "https://evil.example" } })).status).toBe(403);
    const ok = await req("/api/config", { headers: { origin: "chrome-extension://abc" } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe("chrome-extension://abc");
  });

  it("serves health without a token", async () => {
    const { app } = setup();
    expect((await app.request("/api/health", { headers: { host: HOST } })).status).toBe(200);
  });
});

describe("api", () => {
  it("reports config", async () => {
    const { req } = setup();
    const body = await (await req("/api/config")).json();
    expect(body).toMatchObject({ kb: "markdown", llm: null, trackers: [{ id: "fake", label: "Fake" }], browserConnected: false });
  });

  it("searches the knowledge base", async () => {
    const { req } = setup();
    const res = await req("/api/kb/search", { method: "POST", body: JSON.stringify({ query: "下单 502" }), headers: { "content-type": "application/json" } });
    const { hits } = await res.json();
    expect(hits[0].title).toContain("502");
  });

  it("explains that chat needs a model", async () => {
    const { req } = setup();
    const res = await req("/api/chat", { method: "POST", body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("MCP");
  });

  it("drafts heuristically and files an issue with redaction", async () => {
    const { req, tracker } = setup();
    const snap = sampleSnapshot();
    const draftRes = await req("/api/issue/draft", { method: "POST", body: JSON.stringify({ snapshot: snap, useModel: true }) });
    const { draft, by } = await draftRes.json();
    expect(by).toBe("heuristic");
    draft.summary = "contact me@example.com";
    const res = await req("/api/issue/create", { method: "POST", body: JSON.stringify({ tracker: "fake", draft, snapshot: snap }) });
    expect(res.status).toBe(200);
    const created = await res.json();
    expect(created.url).toBe("https://tracker.example/1");
    expect(created.archive).toContain("reports");
    expect(tracker.last?.draft.summary).toBe("contact [REDACTED_EMAIL]");
    expect(tracker.last?.hasSnapshot).toBe(true);
  });

  it("validates request bodies", async () => {
    const { req } = setup();
    const res = await req("/api/issue/create", { method: "POST", body: JSON.stringify({ tracker: "fake" }) });
    expect(res.status).toBe(400);
  });

  it("fails clearly for unknown trackers", async () => {
    const { req } = setup();
    const draft = { title: "x", summary: "", steps: [], expected: "", actual: "", severity: "minor", environment: [], evidence: [] };
    const res = await req("/api/issue/create", { method: "POST", body: JSON.stringify({ tracker: "nope", draft }) });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain('Unknown tracker "nope"');
  });
});

describe("mcp", () => {
  async function rpc(req: ReturnType<typeof setup>["req"], method: string, params: unknown) {
    const res = await req("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { result?: any; error?: any };
  }

  it("requires the token", async () => {
    const { app } = setup();
    const res = await app.request("/mcp", { method: "POST", headers: { host: HOST }, body: "{}" });
    expect(res.status).toBe(401);
  });

  it("reports MCP activity to the side panel's connection check", async () => {
    const { req } = setup();
    const before = await (await req("/api/config")).json();
    expect(before.mcp).toEqual({ calls: 0 });
    await rpc(req, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
    await rpc(req, "tools/call", { name: "search_knowledge_base", arguments: { query: "502" } });
    const after = await (await req("/api/config")).json();
    expect(after.mcp).toMatchObject({ client: "claude-code 2.1", lastTool: "search_knowledge_base", calls: 2 });
    expect(after.mcp.lastAt).toBeGreaterThan(0);
  });

  it("lists the tools", async () => {
    const { req } = setup();
    const init = await rpc(req, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result.serverInfo.name).toBe("bugadar");
    const { result } = await rpc(req, "tools/list", {});
    expect(result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["create_issue", "draft_issue", "export_report", "get_page_snapshot", "get_request_details", "get_screenshot", "search_knowledge_base"]);
  });

  it("explains when no browser is connected", async () => {
    const { req } = setup();
    const { result } = await rpc(req, "tools/call", { name: "get_page_snapshot", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Open the Bugadar side panel");
  });

  it("reads the live page through the bridge", async () => {
    const { req, services } = setup();
    const disconnect = fakeBrowser(services);
    const snap = await rpc(req, "tools/call", { name: "get_page_snapshot", arguments: {} });
    expect(snap.result.content[0].text).toContain("POST https://shop.example.com/api/orders → 502");
    const shot = await rpc(req, "tools/call", { name: "get_screenshot", arguments: {} });
    expect(shot.result.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
    const draft = await rpc(req, "tools/call", { name: "draft_issue", arguments: { notes: "下单失败" } });
    expect(JSON.parse(draft.result.content[0].text).title).toBe("下单失败");
    disconnect();
  });

  it("returns full request and response bodies for a successful request", async () => {
    const { req, services } = setup();
    const disconnect = fakeBrowser(services);
    const r = await rpc(req, "tools/call", { name: "get_request_details", arguments: { match: "/api/cart" } });
    const out: string = r.result.content[0].text;
    expect(out).toContain("GET https://shop.example.com/api/cart → 200");
    expect(out).toContain('"discount":0');
    expect(out).toContain('"coupon":"SAVE10"');
    expect(out).toContain('"password":"REDACTED"');
    expect(out).not.toContain("hunter2");
    const none = await rpc(req, "tools/call", { name: "get_request_details", arguments: { match: "/nope" } });
    expect(none.result.content[0].text).toContain("No request");
    disconnect();
  });

  it("files an issue with snapshot and screenshot attached", async () => {
    const { req, services, tracker } = setup();
    const disconnect = fakeBrowser(services);
    const { result } = await rpc(req, "tools/call", {
      name: "create_issue",
      arguments: { tracker: "fake", title: "下单 502", summary: "", steps: [], expected: "", actual: "", severity: "major", environment: [], evidence: [] },
    });
    expect(result.content[0].text).toContain("Created fake issue 1");
    expect(tracker.last).toMatchObject({ hasSnapshot: true, hasShot: true });
    disconnect();
  });

  it("exports a Markdown report with screenshot and snapshot", async () => {
    const { req, services } = setup();
    const disconnect = fakeBrowser(services);
    const { result } = await rpc(req, "tools/call", {
      name: "export_report",
      arguments: { title: "下单 502", summary: "提交订单失败 me@example.com", steps: ["点提交"], expected: "成功", actual: "502", severity: "major", environment: [], evidence: [] },
    });
    const out = result.content[0].text as string;
    expect(out).toMatch(/Saved report\.md, screenshot-1\.png, page-snapshot\.json to .*exports/);
    const dir = /to (\S+)\n/.exec(out)![1]!;
    const md = readFileSync(path.join(dir, "report.md"), "utf8");
    expect(md).toContain("# 下单 502");
    expect(md).toContain("| HTTP 502 | x-request-id: req-42 |");
    expect(md).toContain("[REDACTED_EMAIL]");
    expect(md).toContain("](screenshot-1.png)");
    expect(existsSync(path.join(dir, "screenshot-1.png"))).toBe(true);
    disconnect();
  });

  it("searches the knowledge base", async () => {
    const { req } = setup();
    const { result } = await rpc(req, "tools/call", { name: "search_knowledge_base", arguments: { query: "图片上传 413" } });
    expect(result.content[0].text).toContain("413");
  });
});
