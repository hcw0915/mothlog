import { environmentLines, type IssueDraft, type PageEvent, type PageSnapshot } from "@pagemedic/shared";

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname;
  } catch {
    return url;
  }
}

function isProblem(e: PageEvent): boolean {
  return (
    e.kind === "error" ||
    e.kind === "rejection" ||
    (e.kind === "console" && e.level === "error") ||
    (e.kind === "request" && (e.status === 0 || e.status >= 400))
  );
}

/** Higher = more likely to be the real failure. */
function rank(e: PageEvent): number {
  if (e.kind === "request") return e.status >= 500 ? 5 : e.status === 0 ? 4 : 2;
  if (e.kind === "error" || e.kind === "rejection") return 3;
  return 1;
}

function describe(e: PageEvent): string {
  switch (e.kind) {
    case "request": {
      const ids = e.traceIds ? ` (${Object.entries(e.traceIds).map(([k, v]) => `${k}=${v}`).join(", ")})` : "";
      return `${e.method} ${pathOf(e.url)} → ${e.status || `failed${e.error ? `: ${e.error}` : ""}`}${ids}`;
    }
    case "console":
      return `console.${e.level}: ${e.message.slice(0, 300)}`;
    case "error":
      return `Uncaught error: ${e.message.slice(0, 300)}`;
    case "rejection":
      return `Unhandled rejection: ${e.message.slice(0, 300)}`;
    default:
      return "";
  }
}

/**
 * Model-free first draft: pulls the facts out of the snapshot so a person (or
 * Claude over MCP) only has to fill in intent. Used when no LLM is configured.
 */
export function heuristicDraft(snapshot: PageSnapshot | undefined, notes = ""): IssueDraft {
  const problems = snapshot ? snapshot.events.filter(isProblem) : [];
  // The most serious problem leads the report; ties go to the latest one.
  const first = problems.reduce<PageEvent | undefined>((best, e) => (!best || rank(e) >= rank(best) ? e : best), undefined);
  const where = snapshot ? (snapshot.title || pathOf(snapshot.url)) : "page";
  const noteLine = notes.trim().split(/\r?\n/)[0]?.slice(0, 80);
  const title =
    noteLine ||
    (first?.kind === "request"
      ? `${where}: ${first.method} ${pathOf(first.url)} returns ${first.status || "network error"}`
      : first
        ? `${where}: ${describe(first).slice(0, 80)}`
        : `${where}: problem report`);

  const steps = snapshot
    ? snapshot.events
        .filter((e) => e.kind === "navigation" || e.kind === "click")
        .slice(-8)
        .map((e) => (e.kind === "navigation" ? `Open ${pathOf(e.url)}` : `Click ${e.target}`))
    : [];
  if (snapshot && !steps.length) steps.push(`Open ${snapshot.url}`);

  const server5xx = problems.some((e) => e.kind === "request" && e.status >= 500);
  return {
    title,
    summary: notes.trim() || (problems.length ? `${problems.length} problem(s) captured on ${where}.` : ""),
    steps,
    expected: "",
    actual: first ? describe(first) : "",
    severity: server5xx ? "major" : "minor",
    environment: snapshot ? environmentLines(snapshot) : [],
    evidence: problems.slice(-10).map(describe).filter(Boolean),
  };
}
