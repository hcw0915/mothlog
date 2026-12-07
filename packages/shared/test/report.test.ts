import { describe, expect, it } from "vitest";
import { exportFolderName, formatBytes, reportMarkdown } from "../src/report";
import { sampleSnapshot } from "./fixtures";

const draft = {
  title: "提交订单 502",
  summary: "结算页提交订单失败",
  steps: ["打开结算页", "点击提交订单"],
  expected: "下单成功",
  actual: "提示网络繁忙",
  severity: "major" as const,
  environment: ["Browser: test"],
  evidence: ["POST /api/orders → 502"],
};

describe("reportMarkdown", () => {
  it("puts key messages, request details, files and the timeline in one document", () => {
    const s = sampleSnapshot();
    s.events.push({ kind: "request", via: "fetch", time: s.capturedAt - 100, method: "POST", url: "https://shop.example.com/api/coupon/apply", status: 200, durationMs: 40, bizCode: "10023", bizMessage: "库存不足" });
    s.events.push({ kind: "error", time: s.capturedAt - 50, message: "Uncaught TypeError: x is undefined", source: "https://shop.example.com/app.js", line: 10, col: 5, stack: "TypeError: x is undefined\n    at render (app.js:10:5)" });
    const md = reportMarkdown({
      draft,
      snapshot: s,
      generatedAt: s.capturedAt,
      screenshots: [{ file: "screenshot-1.png", capturedAt: s.capturedAt }],
      recording: { file: "recording.webm", startedAt: s.capturedAt - 6000, endedAt: s.capturedAt, bytes: 2_500_000 },
      lang: "zh-CN",
    });
    expect(md).toMatch(/^# 提交订单 502\n/);
    expect(md).toContain("- **app-version:** 3.4.1");
    expect(md).toContain("## 关键讯息");
    expect(md).toMatch(/\| 请求 \| POST \/api\/orders \| HTTP 502 \| x-request-id: req-42 \|/);
    expect(md).toMatch(/\| 请求 \| POST \/api\/coupon\/apply — 库存不足 \| HTTP 200 · code 10023 \|/);
    expect(md).toContain("### POST /api/orders → 502");
    expect(md).toContain("- x-request-id: `req-42`");
    expect(md).toContain("```text\nBad Gateway\n```");
    expect(md).toContain("## 错误与堆栈");
    expect(md).toContain("at render (app.js:10:5)");
    expect(md).toContain("![截图 1 · ");
    expect(md).toContain("](screenshot-1.png)");
    expect(md).toContain("[recording.webm](recording.webm) · 时长 0:06");
    expect(md).toContain("2.4 MB"); // 2_500_000 bytes in MiB
    expect(formatBytes(39_660)).toBe("39 KB");
    expect(md).toContain("录影期间发生的事件");
    expect(md).toContain("🔴 fetch POST https://shop.example.com/api/orders → 502");
    expect(md).toContain("<summary>9 events</summary>");
    expect(md).toContain("1. 打开结算页\n2. 点击提交订单");
  });

  it("has an English variant and handles an empty page", () => {
    const md = reportMarkdown({ draft: { ...draft, steps: [] }, generatedAt: 0, screenshots: [], lang: "en" });
    expect(md).toContain("No errors or failed requests were captured.");
    expect(md).toContain("## Steps to reproduce\n\n(not specified)");
  });

  it("keeps code fences intact when bodies contain backticks", () => {
    const s = sampleSnapshot();
    (s.events[5] as { bodySnippet?: string }).bodySnippet = "```oops```";
    const md = reportMarkdown({ draft, snapshot: s, generatedAt: 0, screenshots: [] });
    expect(md).toContain("````text\n```oops```\n````");
  });
});

describe("report languages", () => {
  it("defaults to English and offers Traditional Chinese", () => {
    const s = sampleSnapshot();
    expect(reportMarkdown({ draft, snapshot: s, generatedAt: 0, screenshots: [] })).toContain("## Key messages");
    const tw = reportMarkdown({ draft, snapshot: s, generatedAt: 0, screenshots: [], lang: "zh-TW" });
    expect(tw).toContain("## 關鍵訊息");
    expect(tw).toContain("## 重現步驟");
    expect(reportMarkdown({ draft, snapshot: s, generatedAt: 0, screenshots: [], lang: "zh" })).toContain("## 关键讯息");
  });
});

describe("exportFolderName", () => {
  it("is filesystem safe and keeps Chinese", () => {
    const name = exportFolderName("提交订单 / 502: 失败?", new Date(2026, 11, 7, 21, 5, 9).getTime());
    expect(name).toBe("2026-12-07_210509_提交订单-502-失败");
  });
});
