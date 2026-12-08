import { isProblem, severityOf } from "./events.js";
import { formatEvent } from "./format.js";
import type { IssueDraft, PageEvent, PageSnapshot } from "./types.js";

/** "zh" is kept as an alias of "zh-CN". */
export type ReportLang = "en" | "zh-CN" | "zh-TW" | "zh";

export interface ReportFiles {
  screenshots: Array<{ file: string; capturedAt: number }>;
  recording?: { file: string; startedAt: number; endedAt: number; bytes?: number };
}

export interface ReportInput extends ReportFiles {
  draft: IssueDraft;
  snapshot?: PageSnapshot;
  generatedAt: number;
  lang?: ReportLang;
}

const L = {
  "zh-CN": {
    generated: "生成时间", page: "页面", overview: "概述", key: "关键讯息", none: "没有捕获到错误或失败的请求。",
    time: "时间", type: "类型", detail: "内容", code: "状态 / 代码", trace: "追踪 ID",
    requests: "请求详情", errors: "错误与堆栈", steps: "复现步骤", expected: "预期", actual: "实际", severity: "严重程度",
    env: "环境", evidence: "证据", shots: "截图", rec: "录影", duration: "时长", during: "录影期间发生的事件",
    timeline: "完整时间线", url: "URL", took: "耗时", biz: "业务码", body: "响应内容",
    kinds: { request: "请求", console: "Console", error: "未捕获错误", rejection: "未处理的 Promise", navigation: "跳转", click: "点击" },
    notSpecified: "（未填写）",
    sev: { critical: "很严重", major: "严重", minor: "一般", trivial: "轻微", other: "其他" },
  },
  en: {
    generated: "Generated", page: "Page", overview: "Summary", key: "Key messages", none: "No errors or failed requests were captured.",
    time: "Time", type: "Type", detail: "Detail", code: "Status / code", trace: "Trace IDs",
    requests: "Requests", errors: "Errors and stacks", steps: "Steps to reproduce", expected: "Expected", actual: "Actual", severity: "Severity",
    env: "Environment", evidence: "Evidence", shots: "Screenshots", rec: "Recording", duration: "Duration", during: "Events during the recording",
    timeline: "Full timeline", url: "URL", took: "Took", biz: "Business code", body: "Response body",
    kinds: { request: "Request", console: "Console", error: "Uncaught error", rejection: "Unhandled rejection", navigation: "Navigation", click: "Click" },
    notSpecified: "(not specified)",
    sev: { critical: "Critical", major: "Major", minor: "Minor", trivial: "Trivial", other: "Other" },
  },
  "zh-TW": {
    generated: "產生時間", page: "頁面", overview: "概述", key: "關鍵訊息", none: "沒有捕捉到錯誤或失敗的請求。",
    time: "時間", type: "類型", detail: "內容", code: "狀態 / 代碼", trace: "追蹤 ID",
    requests: "請求詳情", errors: "錯誤與堆疊", steps: "重現步驟", expected: "預期", actual: "實際", severity: "嚴重程度",
    env: "環境", evidence: "證據", shots: "截圖", rec: "錄影", duration: "時長", during: "錄影期間發生的事件",
    timeline: "完整時間線", url: "URL", took: "耗時", biz: "業務碼", body: "回應內容",
    kinds: { request: "請求", console: "Console", error: "未捕捉的錯誤", rejection: "未處理的 Promise", navigation: "跳轉", click: "點擊" },
    notSpecified: "（未填寫）",
    sev: { critical: "很嚴重", major: "嚴重", minor: "一般", trivial: "輕微", other: "其他" },
  },
} as const;

const pad = (n: number) => String(n).padStart(2, "0");
export function clock(t: number): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")}`;
}
function stamp(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
const fence = (s: string) => {
  const longest = Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const f = "`".repeat(longest + 1);
  return `${f}text\n${s}\n${f}`;
};
const pathOf = (url: string) => {
  try {
    const u = new URL(url);
    return u.pathname + (u.search.length > 80 ? `${u.search.slice(0, 80)}…` : u.search);
  } catch {
    return url;
  }
};
const ids = (t?: Record<string, string>) => (t ? Object.entries(t).map(([k, v]) => `${k}: ${v}`).join("<br>") : "");

function keyRow(e: PageEvent, l: (typeof L)[keyof typeof L]): string {
  const time = clock(e.time);
  switch (e.kind) {
    case "request": {
      const code = [e.status ? `HTTP ${e.status}` : "network error", e.bizCode ? `code ${e.bizCode}` : ""].filter(Boolean).join(" · ");
      const detail = `${e.method} ${pathOf(e.url)}${e.bizMessage ? ` — ${e.bizMessage}` : ""}${e.error ? ` — ${e.error}` : ""}`;
      return `| ${time} | ${l.kinds.request} | ${cell(detail)} | ${cell(code)} | ${cell(ids(e.traceIds))} |`;
    }
    case "console":
      return `| ${time} | ${l.kinds.console}.${e.level} | ${cell(e.message.slice(0, 300))} | | |`;
    case "error":
      return `| ${time} | ${l.kinds.error} | ${cell(e.message.slice(0, 300))} | ${cell(e.source ? `${pathOf(e.source)}:${e.line ?? "?"}` : "")} | |`;
    case "rejection":
      return `| ${time} | ${l.kinds.rejection} | ${cell(e.message.slice(0, 300))} | | |`;
    default:
      return "";
  }
}

/** A self-contained Markdown report; images and the recording are referenced by relative file name. */
export function reportMarkdown(input: ReportInput): string {
  const l = L[input.lang === "zh" ? "zh-CN" : input.lang ?? "en"];
  const { draft: d, snapshot: s } = input;
  const out: string[] = [`# ${d.title || "Report"}`, ""];
  out.push(`- **${l.generated}:** ${stamp(input.generatedAt)}`);
  if (s) {
    out.push(`- **${l.page}:** ${s.title ? `${s.title} — ` : ""}${s.url}`);
    for (const [k, v] of Object.entries(s.env.appInfo)) out.push(`- **${k}:** ${v}`);
  }
  out.push(`- **${l.severity}:** ${l.sev[d.severity] ?? d.severity}`, "");
  if (d.summary) out.push(`## ${l.overview}`, "", d.summary, "");

  const problems = s ? s.events.filter(isProblem) : [];
  out.push(`## ${l.key}`, "");
  if (problems.length) {
    out.push(`| ${l.time} | ${l.type} | ${l.detail} | ${l.code} | ${l.trace} |`, "|---|---|---|---|---|");
    out.push(...problems.map((e) => keyRow(e, l)).filter(Boolean));
  } else {
    out.push(l.none);
  }
  out.push("");

  const failed = problems.filter((e): e is Extract<PageEvent, { kind: "request" }> => e.kind === "request");
  if (failed.length) {
    out.push(`## ${l.requests}`, "");
    for (const r of failed) {
      out.push(`### ${r.method} ${pathOf(r.url)} → ${r.status || "network error"}${r.bizCode ? ` · code ${r.bizCode}` : ""}`, "");
      out.push(`- ${l.time}: ${clock(r.time)}`, `- ${l.url}: ${r.url}`, `- ${l.took}: ${Math.round(r.durationMs)} ms`);
      if (r.bizCode) out.push(`- ${l.biz}: \`${r.bizCode}\`${r.bizMessage ? ` ${r.bizMessage}` : ""}`);
      if (r.traceIds) for (const [k, v] of Object.entries(r.traceIds)) out.push(`- ${k}: \`${v}\``);
      if (r.error) out.push(`- error: ${r.error}`);
      if (r.bodySnippet) out.push("", `${l.body}:`, "", fence(r.bodySnippet));
      out.push("");
    }
  }

  const errs = problems.filter((e) => e.kind === "error" || e.kind === "rejection" || (e.kind === "console" && e.stack));
  if (errs.length) {
    out.push(`## ${l.errors}`, "");
    for (const e of errs) {
      if (e.kind !== "error" && e.kind !== "rejection" && e.kind !== "console") continue;
      out.push(`### ${clock(e.time)} ${cell(e.message.slice(0, 160))}`, "");
      if (e.kind === "error" && e.source) out.push(`${e.source}:${e.line ?? "?"}:${e.col ?? "?"}`, "");
      if (e.stack) out.push(fence(e.stack), "");
    }
  }

  out.push(`## ${l.steps}`, "");
  out.push(d.steps.length ? d.steps.map((x, i) => `${i + 1}. ${x}`).join("\n") : l.notSpecified, "");
  out.push(`## ${l.expected}`, "", d.expected || l.notSpecified, "", `## ${l.actual}`, "", d.actual || l.notSpecified, "");
  if (d.evidence.length) out.push(`## ${l.evidence}`, "", ...d.evidence.map((x) => `- ${x}`), "");
  if (d.environment.length) out.push(`## ${l.env}`, "", ...d.environment.map((x) => `- ${x}`), "");

  if (input.screenshots.length) {
    out.push(`## ${l.shots}`, "");
    input.screenshots.forEach((sh, i) => out.push(`![${l.shots} ${i + 1} · ${clock(sh.capturedAt)}](${encodeURI(sh.file)})`, ""));
  }

  if (input.recording) {
    const r = input.recording;
    const secs = Math.max(0, Math.round((r.endedAt - r.startedAt) / 1000));
    const size = r.bytes ? ` · ${formatBytes(r.bytes)}` : "";
    out.push(`## ${l.rec}`, "", `[${r.file}](${encodeURI(r.file)}) · ${l.duration} ${Math.floor(secs / 60)}:${pad(secs % 60)} · ${clock(r.startedAt)} – ${clock(r.endedAt)}${size}`, "");
    const during = s ? s.events.filter((e) => e.time >= r.startedAt && e.time <= r.endedAt) : [];
    if (during.length) {
      out.push(`${l.during}:`, "");
      for (const e of during) {
        const offset = Math.round((e.time - r.startedAt) / 100) / 10;
        const flag = severityOf(e) === "bad" ? "🔴 " : severityOf(e) === "warn" ? "🟠 " : "";
        out.push(`- \`+${offset.toFixed(1)}s\` ${flag}${cell(formatEvent(e, e.time).replace(/^\+?-?0s /, ""))}`);
      }
      out.push("");
    }
  }

  if (s?.events.length) {
    out.push(`## ${l.timeline}`, "", "<details>", `<summary>${s.events.length} events</summary>`, "", fence(s.events.map((e) => `${clock(e.time)} ${formatEvent(e, e.time).replace(/^\+?-?0s /, "")}`).join("\n")), "", "</details>", "");
  }
  return out.join("\n");
}

/** Folder-safe name for an export: 2026-12-07_2115_checkout-502 */
export function exportFolderName(title: string, t: number): string {
  const d = new Date(t);
  const slug = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}${slug ? `_${slug}` : ""}`;
}

/** 39660 → "39 KB", 2_500_000 → "2.4 MB" (binary units). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
