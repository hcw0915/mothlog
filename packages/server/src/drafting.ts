import { environmentLines, isProblem, problemRank as rank, type IssueDraft, type PageEvent, type PageSnapshot } from "@bugadar/shared";

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname;
  } catch {
    return url;
  }
}

function describe(e: PageEvent): string {
  switch (e.kind) {
    case "request": {
      const ids = e.traceIds ? ` (${Object.entries(e.traceIds).map(([k, v]) => `${k}=${v}`).join(", ")})` : "";
      const biz = e.bizCode ? ` code=${e.bizCode}${e.bizMessage ? ` "${e.bizMessage}"` : ""}` : "";
      return `${e.method} ${pathOf(e.url)} → ${e.status || `failed${e.error ? `: ${e.error}` : ""}`}${biz}${ids}`;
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
      ? `${where}: ${first.method} ${pathOf(first.url)} returns ${first.status >= 400 || !first.bizCode ? first.status || "network error" : `code ${first.bizCode}`}`
      : first
        ? `${where}: ${describe(first).slice(0, 80)}`
        : `${where}: problem report`);

  const raw = snapshot
    ? snapshot.events
        .filter((e) => e.kind === "navigation" || e.kind === "click")
        .map((e) => (e.kind === "navigation" ? `Open ${pathOf(e.url)}` : `Click ${e.target}`))
    : [];
  // the same click made again in a row is one step done several times
  const merged: Array<{ s: string; n: number }> = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (prev?.s === s) prev.n++;
    else merged.push({ s, n: 1 });
  }
  const steps = merged.slice(-8).map(({ s, n }) => (n > 1 ? `${s} (${n}×)` : s));
  if (snapshot && !steps.length) steps.push(`Open ${snapshot.url}`);

  // repeats of the same failure are one piece of evidence
  const evidence = [...new Set(problems.map(describe).filter(Boolean))];
  const server5xx = problems.some((e) => e.kind === "request" && e.status >= 500);
  return {
    title,
    summary: notes.trim() || (evidence.length ? `${evidence.length} distinct problem(s) on ${where}${problems.length > evidence.length ? ` (${problems.length} occurrences)` : ""}.` : ""),
    steps,
    expected: "",
    actual: first ? describe(first) : "",
    severity: server5xx ? "major" : "minor",
    environment: snapshot ? environmentLines(snapshot) : [],
    evidence: evidence.slice(-10),
  };
}
