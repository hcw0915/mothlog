import { isProblem } from "./events.js";
import type { IssueDraft, PageEvent, PageSnapshot } from "./types.js";

const MAX_LINE = 400;

function clip(s: string, n = MAX_LINE): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

function ts(base: number, t: number): string {
  const d = Math.round((t - base) / 100) / 10;
  return `${d >= 0 ? "+" : ""}${d}s`;
}

export function formatEvent(e: PageEvent, base: number): string {
  const at = ts(base, e.time);
  switch (e.kind) {
    case "console":
      return `${at} console.${e.level}: ${clip(e.message)}`;
    case "error":
      return `${at} uncaught error: ${clip(e.message)}${e.source ? ` (${e.source}:${e.line ?? "?"}:${e.col ?? "?"})` : ""}`;
    case "rejection":
      return `${at} unhandled rejection: ${clip(e.message)}`;
    case "request": {
      const ids = e.traceIds ? ` ids=${JSON.stringify(e.traceIds)}` : "";
      const err = e.error ? ` error=${clip(e.error, 120)}` : "";
      const biz = e.bizCode ? ` biz_code=${e.bizCode}${e.bizMessage ? ` biz_msg=${clip(e.bizMessage, 160)}` : ""}` : "";
      const bad = e.status === 0 || e.status >= 400 || !!e.bizCode;
      const sent = e.requestBody ? `\n    sent: ${clip(e.requestBody, bad ? 300 : 160)}` : "";
      const body = e.bodySnippet ? `\n    body: ${clip(e.bodySnippet, bad ? 300 : 160)}` : "";
      return `${at} ${e.via} ${e.method} ${clip(e.url, 200)} → ${e.status || "FAILED"} (${Math.round(e.durationMs)}ms)${biz}${ids}${err}${sent}${body}`;
    }
    case "navigation":
      return `${at} navigated to ${clip(e.url, 200)}`;
    case "click":
      return `${at} click ${clip(e.target, 120)}`;
  }
}

/** Compact, model- and human-readable text version of a snapshot. */
export function formatSnapshot(s: PageSnapshot, opts: { maxEvents?: number } = {}): string {
  const max = opts.maxEvents ?? 120;
  const events = s.events.slice(-max);
  const problems = s.events.filter(isProblem);
  const lines = [
    `URL: ${s.url}`,
    `Title: ${s.title}`,
    `Captured: ${new Date(s.capturedAt).toISOString()}`,
    `Browser: ${s.env.userAgent}`,
    `Viewport: ${s.env.viewport.width}x${s.env.viewport.height} @${s.env.viewport.dpr}x, lang ${s.env.language}`,
  ];
  for (const [k, v] of Object.entries(s.env.appInfo)) lines.push(`${k}: ${v}`);
  if (s.selection) lines.push(`Selected text: ${clip(s.selection)}`);
  if (s.outline.length) lines.push("", "On screen:", ...s.outline.map((o) => `- ${clip(o, 160)}`));
  lines.push("", `Problems (${problems.length}):`);
  lines.push(...(problems.length ? problems.slice(-40).map((e) => formatEvent(e, s.capturedAt)) : ["(none captured)"]));
  lines.push("", `Timeline (last ${events.length} of ${s.events.length}, relative to capture time):`);
  lines.push(...events.map((e) => formatEvent(e, s.capturedAt)));
  return lines.join("\n");
}

/** Environment lines every draft should carry, derived from the snapshot. */
export function environmentLines(s: PageSnapshot): string[] {
  return [
    `URL: ${s.url}`,
    `Browser: ${s.env.userAgent}`,
    `Viewport: ${s.env.viewport.width}x${s.env.viewport.height} @${s.env.viewport.dpr}x`,
    ...Object.entries(s.env.appInfo).map(([k, v]) => `${k}: ${v}`),
    `Captured at: ${new Date(s.capturedAt).toISOString()}`,
  ];
}

/** Markdown body used by trackers that take markdown (GitHub) and as a fallback elsewhere. */
export function draftToMarkdown(d: IssueDraft): string {
  const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "- (none)");
  return [
    d.summary,
    "",
    "## Steps to reproduce",
    d.steps.length ? d.steps.map((x, i) => `${i + 1}. ${x}`).join("\n") : "1. (not recorded)",
    "",
    "## Expected",
    d.expected || "(not specified)",
    "",
    "## Actual",
    d.actual || "(not specified)",
    "",
    `**Severity:** ${d.severity}`,
    "",
    "## Environment",
    list(d.environment),
    "",
    "## Evidence",
    list(d.evidence),
  ].join("\n");
}
