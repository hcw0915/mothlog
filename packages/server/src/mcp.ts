import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { formatSnapshot, redactDeep, type IssueDraft } from "@pagemedic/shared";
import { z } from "zod";
import { heuristicDraft } from "./drafting.js";
import { writeExport } from "./exports.js";
import { resolvePath } from "./config.js";
import type { Services } from "./services.js";

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true });

/**
 * MCP tools for Claude Code / Claude desktop. With these, the person asks
 * Claude in its own app and Claude reads the live page through the side
 * panel; no model credentials are needed here.
 */
export function buildMcpServer(s: Services): McpServer {
  const server = new McpServer(
    { name: "pagemedic", version: "0.1.0" },
    {
      instructions:
        "pagemedic reads the web page the user has open in Chrome (via the pagemedic side panel). " +
        "Use get_page_snapshot first to see the URL, environment, on-screen outline and the recent console/network timeline; " +
        "use get_screenshot to see the page. Search the team knowledge base with search_knowledge_base before diagnosing. " +
        "To write up a problem: call draft_issue for a prefilled draft, improve it, then export_report to save a Markdown report (key messages, error codes, trace ids, screenshot) on this machine. " +
        "Only call create_issue (filing in a tracker) after the user has seen and confirmed the draft.",
    },
  );

  server.registerTool(
    "get_page_snapshot",
    {
      title: "Get current page state",
      description:
        "Read the page the user currently has open: URL, title, browser and app version, what is on screen, and a timeline of console messages, uncaught errors, network requests (with status, duration and trace ids) and clicks. Secrets are redacted.",
      inputSchema: { max_events: z.number().int().min(10).max(500).optional().describe("How many timeline events to include (default 120).") },
      annotations: { readOnlyHint: true },
    },
    async ({ max_events }) => {
      try {
        const snap = redactDeep(await s.bridge.snapshot());
        return text(formatSnapshot(snap, { maxEvents: max_events ?? 120 }));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "get_screenshot",
    {
      title: "Screenshot current page",
      description: "Capture the visible part of the page the user currently has open.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const shot = await s.bridge.screenshot();
        const data = shot.dataUrl.split(",", 2)[1] ?? "";
        return { content: [{ type: "image" as const, data, mimeType: "image/png" }] };
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "search_knowledge_base",
    {
      title: "Search knowledge base",
      description: "Search the team's knowledge base (FAQs, runbooks, known issues). Use the user's question or the error message as the query.",
      inputSchema: { query: z.string().min(1), top_k: z.number().int().min(1).max(20).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ query, top_k }) => {
      try {
        if (s.kb.kind === "none") return text("No knowledge base is configured.");
        const hits = await s.kb.search(query, top_k ?? 5);
        if (!hits.length) return text("No matching passages.");
        return text(hits.map((h, i) => `[${i + 1}] ${h.title}${h.source ? ` (${h.source})` : ""} score=${h.score}\n${h.content}`).join("\n\n---\n\n"));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    "draft_issue",
    {
      title: "Draft a defect report from the page",
      description:
        "Build a prefilled defect report (title, steps, expected/actual, severity, environment, evidence) from the live page. Returns JSON you should improve before create_issue.",
      inputSchema: { notes: z.string().optional().describe("What the user said went wrong.") },
      annotations: { readOnlyHint: true },
    },
    async ({ notes }) => {
      try {
        const snap = redactDeep(await s.bridge.snapshot());
        return text(JSON.stringify(heuristicDraft(snap, notes ?? ""), null, 2));
      } catch (e) {
        return fail(e);
      }
    },
  );

  const draftShape = {
    title: z.string().min(1),
    summary: z.string(),
    steps: z.array(z.string()),
    expected: z.string(),
    actual: z.string(),
    severity: z.enum(["critical", "major", "minor", "trivial"]),
    environment: z.array(z.string()),
    evidence: z.array(z.string()),
  };

  server.registerTool(
    "export_report",
    {
      title: "Export a Markdown report",
      description:
        "Save a Markdown report of the live page to this machine: your draft plus a table of key messages (errors, failed requests, HTTP status and business error codes, trace ids), request details with response bodies, stacks, a screenshot and the full timeline. Returns the folder path and the Markdown. (Screen recordings are made from the side panel, not here.)",
      inputSchema: { ...draftShape, attach_screenshot: z.boolean().optional().describe("Default true."), lang: z.enum(["zh", "en"]).optional().describe("Report language, default zh.") },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        const { attach_screenshot, lang, ...draft } = args;
        const snapshot = await s.bridge.snapshot().then(redactDeep).catch(() => undefined);
        const screenshot = attach_screenshot === false ? undefined : await s.bridge.screenshot().catch(() => undefined);
        const out = await writeExport(resolvePath(s.config.dataDir), { draft: redactDeep(draft as IssueDraft), snapshot, screenshot, lang });
        return text(`Saved ${out.files.join(", ")} to ${out.dir}\n\n${out.markdown}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  const trackerIds = () => [...s.trackers.keys()];
  server.registerTool(
    "create_issue",
    {
      title: "File a defect report",
      description:
        "Create the defect in the configured tracker, attaching a fresh page snapshot and (optionally) a screenshot. Only call this after the user has seen and confirmed the draft. " +
        `Configured trackers: ${trackerIds().join(", ") || "none"}.`,
      inputSchema: {
        tracker: z.string().describe(`One of: ${trackerIds().join(", ") || "(none configured)"}`),
        ...draftShape,
        attach_screenshot: z.boolean().optional().describe("Default true."),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      try {
        const { tracker, attach_screenshot, ...draft } = args;
        const snapshot = await s.bridge.snapshot().catch(() => undefined);
        const screenshot = attach_screenshot === false ? undefined : await s.bridge.screenshot().catch(() => undefined);
        const created = await s.fileIssue(tracker, draft as IssueDraft, { snapshot, screenshot });
        return text(
          [`Created ${created.tracker} issue ${created.id}`, created.url ? `URL: ${created.url}` : "", `Local archive: ${created.archive}`, ...created.warnings.map((w) => `Warning: ${w}`)]
            .filter(Boolean)
            .join("\n"),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}
