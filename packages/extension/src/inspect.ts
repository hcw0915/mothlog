import { isProblem, severityOf, type PageEvent } from "@bugadar/shared";

/** What the Inspect tab shows: one row per distinct thing, newest last. */
export type Filter = "problems" | "network" | "console" | "all";
export type Category = "http" | "biz" | "js" | "console" | "warn" | "request" | "click" | "nav" | "log";

export interface Row {
  key: string;
  category: Category;
  severity: "bad" | "warn" | "";
  /** short label in the colored pill: 502, 10023, JS, … */
  badge: string;
  title: string;
  /** one muted line under the title: body / message / trace id */
  sub: string;
  first: number;
  last: number;
  count: number;
  /** label → value pairs shown when the row is expanded */
  details: Array<[string, string]>;
  /** longer text (response body, stack) shown expanded in a code block */
  code?: string;
  /** what `code` is, for its heading */
  codeKind?: "response" | "stack";
  /** request payload, shown expanded */
  sent?: string;
  /** HTTP status of a request row (0 = never answered) */
  status?: number;
  /** business error message of a request row */
  bizMessage?: string;
  /** a file (image, script, style, font) the page could not load */
  resource?: boolean;
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

export function categoryOf(e: PageEvent): Category {
  switch (e.kind) {
    case "request":
      if (e.status === 0 || e.status >= 400) return "http";
      return e.bizCode ? "biz" : "request";
    case "error":
    case "rejection":
      return "js";
    case "console":
      return e.level === "error" ? "console" : e.level === "warn" ? "warn" : "log";
    case "click":
      return "click";
    case "navigation":
      return "nav";
  }
}

const one = (s: string, n = 160) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

function toRow(e: PageEvent, L: Labels): Row {
  const category = categoryOf(e);
  const base = { category, severity: severityOf(e), first: e.time, last: e.time, count: 1 } as const;
  switch (e.kind) {
    case "request": {
      const ids = Object.entries(e.traceIds ?? {});
      const badge = e.status === 0 ? L.failed : e.bizCode && e.status < 400 ? e.bizCode : String(e.status);
      const subParts = [e.bizMessage, e.error, !e.bizMessage && e.bodySnippet ? one(e.bodySnippet, 90) : "", ...ids.map(([, v]) => v)].filter(Boolean);
      const details: Array<[string, string]> = [
        ["URL", e.url],
        [L.status, `${e.status || L.failed}${e.bizCode ? ` · ${L.bizCode} ${e.bizCode}${e.bizMessage ? ` ${e.bizMessage}` : ""}` : ""}`],
        [L.duration, `${Math.round(e.durationMs)} ms`],
        ...ids.map(([k, v]): [string, string] => [k, v]),
      ];
      if (e.error) details.push([L.error, e.error]);
      return {
        ...base,
        key: `req|${e.method}|${pathOf(e.url)}|${e.status}|${e.bizCode ?? ""}`,
        badge,
        title: `${e.method} ${pathOf(e.url)}`,
        sub: subParts.join(" · "),
        details,
        code: e.bodySnippet,
        codeKind: "response",
        sent: e.requestBody,
        status: e.status,
        bizMessage: e.bizMessage,
      };
    }
    case "error":
    case "rejection": {
      const msg = e.message.replace(/^Uncaught\s+/, "");
      const res = /^Failed to load <(\w+)> (.*)$/.exec(msg);
      if (res) {
        const [, tag = "", url = ""] = res;
        return { ...base, key: `res|${url}`, badge: tag, title: url, sub: "", details: [["URL", url]], resource: true };
      }
      const where = e.kind === "error" && e.source ? `${pathOf(e.source)}:${e.line ?? "?"}:${e.col ?? "?"}` : "";
      return {
        ...base,
        key: `js|${msg}|${where}`,
        badge: "JS",
        title: e.kind === "rejection" ? `${L.rejection}: ${one(msg)}` : one(msg),
        sub: where,
        details: where ? [[L.source, e.kind === "error" ? `${e.source}:${e.line ?? "?"}:${e.col ?? "?"}` : where]] : [],
        code: e.stack,
        codeKind: "stack",
      };
    }
    case "console":
      return {
        ...base,
        key: `con|${e.level}|${e.message}`,
        badge: e.level === "error" ? "Console" : e.level === "warn" ? L.warn : e.level,
        title: one(e.message),
        sub: "",
        details: [],
        code: e.stack || (e.message.length > 160 ? e.message : undefined),
        codeKind: e.stack ? "stack" : undefined,
      };
    case "click":
      return { ...base, key: `click|${e.time}`, badge: L.click, title: one(e.target, 100), sub: "", details: [] };
    case "navigation":
      return { ...base, key: `nav|${e.time}`, badge: L.nav, title: pathOf(e.url), sub: "", details: [["URL", e.url]] };
  }
}

export interface Labels {
  failed: string;
  status: string;
  duration: string;
  bizCode: string;
  error: string;
  rejection: string;
  source: string;
  warn: string;
  click: string;
  nav: string;
}

function matches(e: PageEvent, f: Filter): boolean {
  switch (f) {
    case "problems":
      return isProblem(e);
    case "network":
      return e.kind === "request";
    case "console":
      return e.kind === "console" || e.kind === "error" || e.kind === "rejection";
    case "all":
      return true;
  }
}

/**
 * Rows for one filter, oldest first. Repeats of the same failure (same request
 * and result, same error) collapse into one row with a count, so pressing a
 * broken button five times is one line, not fifteen.
 */
export function buildRows(events: PageEvent[], filter: Filter, L: Labels): Row[] {
  const rows: Row[] = [];
  const byKey = new Map<string, Row>();
  for (const e of [...events].sort((a, b) => a.time - b.time)) {
    if (!matches(e, filter)) continue;
    const r = toRow(e, L);
    const seen = byKey.get(r.key);
    if (seen && r.category !== "request") {
      seen.count++;
      seen.last = e.time;
      continue;
    }
    byKey.set(r.key, r);
    rows.push(r);
  }
  return rows;
}

/** Counts of distinct problems by kind, for the summary chips. */
export function summarize(events: PageEvent[]): Record<"http" | "biz" | "js" | "console", number> {
  const keys = { http: new Set<string>(), biz: new Set<string>(), js: new Set<string>(), console: new Set<string>() };
  const L = { failed: "", status: "", duration: "", bizCode: "", error: "", rejection: "", source: "", warn: "", click: "", nav: "" };
  for (const e of events) {
    if (!isProblem(e)) continue;
    const r = toRow(e, L);
    if (r.category in keys) keys[r.category as keyof typeof keys].add(r.key);
  }
  return { http: keys.http.size, biz: keys.biz.size, js: keys.js.size, console: keys.console.size };
}
