import { environmentLines, isProblem, problemRank as rank, type IssueDraft, type PageEvent, type PageSnapshot, type ReportLang } from "@bugadar/shared";

/** The words the draft writes itself, in the language the panel shows. */
const W = {
  en: {
    returns: (where: string, req: string, what: string) => `${where}: ${req} returns ${what}`,
    netError: "network error",
    code: (c: string) => `code ${c}`,
    other: (where: string, what: string) => `${where}: ${what}`,
    generic: (where: string) => `${where}: problem report`,
    page: "page",
    open: (p: string) => `Open ${p}`,
    click: (t: string) => `Click ${t}`,
    times: (s: string, n: number) => `${s} (${n}×)`,
    summary: (n: number, where: string, total: number) => `${n} distinct problem(s) on ${where}${total > n ? ` (${total} occurrences)` : ""}.`,
  },
  "zh-CN": {
    returns: (where: string, req: string, what: string) => `${where}：${req} 返回 ${what}`,
    netError: "网络错误",
    code: (c: string) => `业务码 ${c}`,
    other: (where: string, what: string) => `${where}：${what}`,
    generic: (where: string) => `${where}：问题报告`,
    page: "页面",
    open: (p: string) => `打开 ${p}`,
    click: (t: string) => `点击 ${t}`,
    times: (s: string, n: number) => `${s}（${n} 次）`,
    summary: (n: number, where: string, total: number) => `${where} 上有 ${n} 个不同的问题${total > n ? `（共出现 ${total} 次）` : ""}。`,
  },
  "zh-TW": {
    returns: (where: string, req: string, what: string) => `${where}：${req} 回傳 ${what}`,
    netError: "網路錯誤",
    code: (c: string) => `業務碼 ${c}`,
    other: (where: string, what: string) => `${where}：${what}`,
    generic: (where: string) => `${where}：問題回報`,
    page: "頁面",
    open: (p: string) => `打開 ${p}`,
    click: (t: string) => `點擊 ${t}`,
    times: (s: string, n: number) => `${s}（${n} 次）`,
    summary: (n: number, where: string, total: number) => `${where} 上有 ${n} 個不同的問題${total > n ? `（共出現 ${total} 次）` : ""}。`,
  },
};

const WRITE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const sameCall = (a: PageEvent, b: PageEvent) =>
  a.kind === "request" && b.kind === "request" && a.method === b.method && pathOf(a.url) === pathOf(b.url);
const failedHard = (e: PageEvent) => e.kind === "request" && (e.status >= 500 || e.status === 0);

/**
 * critical: an action that saves something (a POST/PUT/PATCH/DELETE) failed on
 * the server or the network and never went through afterwards, so the person
 * has no way to finish (an order that cannot be placed).
 * major: other server/network failures and uncaught errors.
 * minor: everything else (4xx, business codes, console errors).
 */
export function severityFor(events: PageEvent[]): IssueDraft["severity"] {
  const blocked = events.some(
    (e, i) =>
      e.kind === "request" && WRITE.has(e.method.toUpperCase()) && failedHard(e) &&
      !events.slice(i + 1).some((later) => sameCall(later, e) && later.kind === "request" && later.status >= 200 && later.status < 400 && !later.bizCode),
  );
  if (blocked) return "critical";
  if (events.some((e) => failedHard(e) || e.kind === "error" || e.kind === "rejection")) return "major";
  return "minor";
}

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
export function heuristicDraft(snapshot: PageSnapshot | undefined, notes = "", lang: ReportLang = "en"): IssueDraft {
  const w = W[lang === "zh" ? "zh-CN" : lang] ?? W.en;
  const problems = snapshot ? snapshot.events.filter(isProblem) : [];
  // The most serious problem leads the report; ties go to the latest one.
  const first = problems.reduce<PageEvent | undefined>((best, e) => (!best || rank(e) >= rank(best) ? e : best), undefined);
  const where = snapshot ? (snapshot.title || pathOf(snapshot.url)) : w.page;
  const noteLine = notes.trim().split(/\r?\n/)[0]?.slice(0, 80);
  const title =
    noteLine ||
    (first?.kind === "request"
      ? w.returns(where, `${first.method} ${pathOf(first.url)}`, first.status >= 400 || !first.bizCode ? String(first.status || w.netError) : w.code(first.bizCode))
      : first
        ? w.other(where, describe(first).slice(0, 80))
        : w.generic(where));

  const raw = snapshot
    ? snapshot.events
        .filter((e) => e.kind === "navigation" || e.kind === "click")
        .map((e) => (e.kind === "navigation" ? w.open(pathOf(e.url)) : w.click(e.target)))
    : [];
  // the same click made again in a row is one step done several times
  const merged: Array<{ s: string; n: number }> = [];
  for (const s of raw) {
    const prev = merged[merged.length - 1];
    if (prev?.s === s) prev.n++;
    else merged.push({ s, n: 1 });
  }
  const steps = merged.slice(-8).map(({ s, n }) => (n > 1 ? w.times(s, n) : s));
  if (snapshot && !steps.length) steps.push(w.open(snapshot.url));

  // repeats of the same failure are one piece of evidence
  const evidence = [...new Set(problems.map(describe).filter(Boolean))];
  return {
    title,
    summary: notes.trim() || (evidence.length ? w.summary(evidence.length, where, problems.length) : ""),
    steps,
    expected: "",
    actual: first ? describe(first) : "",
    severity: snapshot ? severityFor([...snapshot.events].sort((a, b) => a.time - b.time)) : "minor",
    environment: snapshot ? environmentLines(snapshot) : [],
    evidence: evidence.slice(-10),
  };
}
