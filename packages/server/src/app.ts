import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono, type Context, type Next } from "hono";
import { streamSSE } from "hono/streaming";
import { redactDeep, type BridgeReply, type ChatMessage, type IssueDraft, type PageSnapshot, type Screenshot } from "@mothlog/shared";
import { z } from "zod";
import { heuristicDraft } from "./drafting.js";
import { buildMcpServer } from "./mcp.js";
import type { Services } from "./services.js";

/** This server's version (packages/server/package.json); the side panel compares it with its own. */
export const VERSION: string = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const ChatBody = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).min(1),
  snapshot: z.any().optional(),
  screenshot: z.object({ dataUrl: z.string(), capturedAt: z.number() }).optional(),
});

const DraftBody = z.object({
  snapshot: z.any().optional(),
  screenshot: z.object({ dataUrl: z.string(), capturedAt: z.number() }).optional(),
  notes: z.string().optional(),
  conversation: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).optional(),
  useModel: z.boolean().optional(),
  lang: z.enum(["en", "zh-CN", "zh-TW", "zh"]).optional(),
});

const IssueDraftBody = z.object({
  title: z.string().min(1),
  summary: z.string(),
  steps: z.array(z.string()),
  expected: z.string(),
  actual: z.string(),
  severity: z.enum(["critical", "major", "minor", "trivial", "other"]),
  environment: z.array(z.string()),
  evidence: z.array(z.string()),
});

const CreateBody = z.object({
  tracker: z.string(),
  draft: IssueDraftBody,
  snapshot: z.any().optional(),
  screenshot: z.object({ dataUrl: z.string(), capturedAt: z.number() }).optional(),
});

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function buildApp(s: Services): Hono {
  const app = new Hono();
  const { token, port } = s.config.server;
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);

  // 1) Only answer to loopback host names (blocks DNS-rebinding).
  // 2) Browsers: only extension pages may call us, never web pages.
  // 3) Everything except /api/health needs the shared token.
  app.use("*", async (c: Context, next: Next) => {
    const host = c.req.header("host") ?? "";
    if (!allowedHosts.has(host)) return c.text("Forbidden host", 403);
    const origin = c.req.header("origin");
    if (origin && !origin.startsWith("chrome-extension://")) return c.text("Forbidden origin", 403);
    if (origin) {
      c.header("access-control-allow-origin", origin);
      c.header("access-control-allow-headers", "authorization, content-type, mcp-session-id, mcp-protocol-version");
      c.header("access-control-allow-methods", "GET, POST, DELETE, OPTIONS");
      c.header("vary", "origin");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    if (c.req.path !== "/api/health") {
      const auth = c.req.header("authorization") ?? "";
      const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!given || !safeEqual(given, token)) return c.json({ error: "Missing or wrong token" }, 401);
    }
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true, name: "mothlog", version: VERSION }));

  app.get("/api/config", (c) =>
    c.json({
      version: VERSION,
      appInfo: s.config.appInfo,
      kb: s.kb.kind,
      llm: s.llm ? { id: s.llm.id, label: s.llm.label } : null,
      trackers: [...s.trackers.values()].map((t) => ({ id: t.id, label: t.label })),
      browserConnected: s.bridge.connected,
      mcp: s.mcp,
    }),
  );

  // Long-lived stream the side panel keeps open; the server pushes requests down it.
  app.get("/api/bridge", (c) =>
    streamSSE(c, async (stream) => {
      const disconnect = s.bridge.connect(async (req) => {
        await stream.writeSSE({ event: "request", data: JSON.stringify(req) });
      });
      stream.onAbort(disconnect);
      await stream.writeSSE({ event: "hello", data: "{}" });
      while (!stream.aborted && !stream.closed) {
        await stream.sleep(15_000);
        await stream.writeSSE({ event: "ping", data: "{}" }).catch(() => undefined);
      }
      disconnect();
    }),
  );

  app.post("/api/bridge/reply", async (c) => {
    const reply = (await c.req.json()) as BridgeReply;
    return c.json({ accepted: s.bridge.reply(reply) });
  });

  app.post("/api/kb/search", async (c) => {
    const body = z.object({ query: z.string().min(1), topK: z.number().int().min(1).max(20).optional() }).parse(await c.req.json());
    return c.json({ hits: await s.kb.search(body.query, body.topK ?? 5) });
  });

  app.post("/api/chat", async (c) => {
    if (!s.llm) {
      return c.json({ error: "No model is configured for the side panel. Use Mothlog from Claude Code / Claude desktop over MCP, or set llm in config." }, 400);
    }
    const body = ChatBody.parse(await c.req.json());
    const llm = s.llm;
    const messages = redactDeep(body.messages as ChatMessage[]);
    const snapshot = body.snapshot ? redactDeep(body.snapshot as PageSnapshot) : undefined;
    const question = messages.at(-1)?.content ?? "";
    return streamSSE(c, async (stream) => {
      const abort = new AbortController();
      stream.onAbort(() => abort.abort());
      try {
        const kbHits = s.kb.kind === "none" ? [] : await s.kb.search(question, 5).catch(() => []);
        if (kbHits.length) await stream.writeSSE({ event: "kb", data: JSON.stringify(kbHits) });
        for await (const chunk of llm.chat({ messages, snapshot, screenshot: body.screenshot as Screenshot | undefined, kbHits, signal: abort.signal })) {
          await stream.writeSSE({ event: "delta", data: JSON.stringify(chunk) });
        }
        await stream.writeSSE({ event: "done", data: "{}" });
      } catch (e) {
        await stream.writeSSE({ event: "error", data: JSON.stringify((e as Error).message) });
      }
    });
  });

  app.post("/api/issue/draft", async (c) => {
    const body = DraftBody.parse(await c.req.json());
    const snapshot = body.snapshot ? redactDeep(body.snapshot as PageSnapshot) : undefined;
    const base = heuristicDraft(snapshot, body.notes ?? "", body.lang);
    if (!body.useModel || !s.llm) return c.json({ draft: base, by: "heuristic" });
    const query = body.notes || base.title;
    const kbHits = s.kb.kind === "none" ? [] : await s.kb.search(query, 3).catch(() => []);
    const draft = await s.llm.draftIssue({
      snapshot,
      screenshot: body.screenshot as Screenshot | undefined,
      notes: body.notes,
      conversation: body.conversation ? redactDeep(body.conversation as ChatMessage[]) : undefined,
      kbHits,
    });
    return c.json({ draft, by: s.llm.id });
  });

  app.post("/api/issue/create", async (c) => {
    const body = CreateBody.parse(await c.req.json());
    const created = await s.fileIssue(body.tracker, body.draft as IssueDraft, {
      snapshot: body.snapshot as PageSnapshot | undefined,
      screenshot: body.screenshot as Screenshot | undefined,
    });
    return c.json(created);
  });

  // MCP over Streamable HTTP, stateless: one server + transport per request.
  app.all("/mcp", async (c) => {
    // remember who called, for the side panel's connection check (`pnpm doctor` marks itself)
    if (c.req.method === "POST" && !c.req.header("x-mothlog-doctor")) {
      const msg = (await c.req.raw.clone().json().catch(() => null)) as { method?: string; params?: { clientInfo?: { name?: string; version?: string }; name?: string } } | null;
      s.mcp.lastAt = Date.now();
      s.mcp.calls++;
      if (msg?.method === "initialize" && msg.params?.clientInfo?.name) s.mcp.client = [msg.params.clientInfo.name, msg.params.clientInfo.version].filter(Boolean).join(" ");
      if (msg?.method === "tools/call" && msg.params?.name) s.mcp.lastTool = msg.params.name;
    }
    const server = buildMcpServer(s);
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  });

  app.onError((err, c) => {
    if (err instanceof z.ZodError) return c.json({ error: z.prettifyError(err) }, 400);
    console.error(err);
    return c.json({ error: err.message }, 500);
  });

  return app;
}
