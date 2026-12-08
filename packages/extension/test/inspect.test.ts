import type { PageEvent } from "@mothlog/shared";
import { describe, expect, it } from "vitest";
import { buildRows, summarize, type Labels } from "../src/inspect";

const L: Labels = { failed: "失败", status: "状态", duration: "耗时", bizCode: "业务码", error: "错误", rejection: "Promise", source: "位置", warn: "警告", click: "点击", nav: "跳转" };
const t0 = 1_700_000_000_000;
const press = (t: number): PageEvent[] => [
  { kind: "click", time: t, target: 'button#submit "提交订单"' },
  { kind: "request", via: "fetch", time: t + 1, method: "POST", url: "https://shop.test/api/orders", status: 502, durationMs: 4, traceIds: { "x-request-id": "req-42" }, bodySnippet: "Bad Gateway" },
  { kind: "console", level: "error", time: t + 2, message: "Order submit failed: 502" },
  { kind: "request", via: "fetch", time: t + 3, method: "POST", url: "https://shop.test/api/coupon/apply", status: 200, durationMs: 1, bizCode: "10023", bizMessage: "库存不足" },
  { kind: "error", time: t + 4, message: "Uncaught Error: boom", source: "https://shop.test/app.js", line: 10, col: 2 },
];
const events: PageEvent[] = [
  { kind: "navigation", time: t0, url: "https://shop.test/checkout" },
  { kind: "request", via: "fetch", time: t0 + 10, method: "GET", url: "https://shop.test/api/cart?x=1", status: 200, durationMs: 9, requestBody: "", bodySnippet: '{"total":499}' },
  ...press(t0 + 1000),
  ...press(t0 + 3000),
];

describe("inspect rows", () => {
  it("collapses repeated problems into one row with a count, in order", () => {
    const rows = buildRows(events, "problems", L);
    expect(rows.map((r) => `${r.badge} ${r.title} ×${r.count}`)).toEqual([
      "502 POST /api/orders ×2",
      "Console Order submit failed: 502 ×2",
      "10023 POST /api/coupon/apply ×2",
      "JS Error: boom ×2",
    ]);
    expect(rows[0]!.sub).toBe("Bad Gateway · req-42");
    expect(rows[0]!.last).toBe(t0 + 3001);
    expect(rows[2]!.sub).toBe("库存不足");
  });

  it("network shows every request (repeated failures merged), successful ones with their response", () => {
    const rows = buildRows(events, "network", L);
    expect(rows.map((r) => `${r.title} ×${r.count}`)).toEqual(["GET /api/cart?x=1 ×1", "POST /api/orders ×2", "POST /api/coupon/apply ×2"]);
    expect(rows[0]).toMatchObject({ title: "GET /api/cart?x=1", severity: "", code: '{"total":499}', codeKind: "response" });
  });

  it("all keeps clicks and navigation as their own rows", () => {
    const rows = buildRows(events, "all", L);
    expect(rows.filter((r) => r.category === "click")).toHaveLength(2);
    expect(rows[0]!.category).toBe("nav");
  });

  it("summarizes distinct problems by kind", () => {
    expect(summarize(events)).toEqual({ http: 1, biz: 1, js: 1, console: 1 });
  });
  it("tells a file that failed to load apart from a script error", () => {
    const rows = buildRows([{ kind: "error", time: 1, message: "Failed to load <img> https://cdn.example.com/a.png" }], "problems", L);
    expect(rows[0]).toMatchObject({ resource: true, badge: "img", title: "https://cdn.example.com/a.png" });
  });
});
