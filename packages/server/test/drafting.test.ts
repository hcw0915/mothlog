import { describe, expect, it } from "vitest";
import { heuristicDraft, severityFor } from "../src/drafting";
import { sampleSnapshot } from "../../shared/test/fixtures";

describe("heuristicDraft", () => {
  it("builds a draft from the failing request", () => {
    const d = heuristicDraft(sampleSnapshot());
    expect(d.title).toBe("Checkout: POST /api/orders returns 502");
    expect(d.severity).toBe("critical");
    expect(d.steps).toEqual(["Open /cart", 'Click button.checkout "去结算"', "Open /checkout", 'Click button "提交订单"']);
    expect(d.evidence[0]).toBe("POST /api/orders → 502 (x-request-id=req-42)");
    expect(d.environment).toContain("app-version: 3.4.1");
  });

  it("leads with the most serious problem, not the first one", () => {
    const s = sampleSnapshot();
    s.events.push({ kind: "request", via: "xhr", time: s.capturedAt, method: "GET", url: "https://shop.example.com/api/coupons", status: 404, durationMs: 3 });
    expect(heuristicDraft(s).actual).toBe("POST /api/orders → 502 (x-request-id=req-42)");
  });

  it("prefers the user's notes for the title", () => {
    expect(heuristicDraft(sampleSnapshot(), "提交订单一直失败\n更多细节").title).toBe("提交订单一直失败");
  });

  it("merges repeated clicks and repeated failures", () => {
    const s = sampleSnapshot();
    const again = s.events.filter((e) => e.kind === "click" || e.kind === "request").slice(-2).map((e) => ({ ...e, time: e.time + 5000 }));
    s.events.push(...again);
    const d = heuristicDraft(s);
    expect(d.steps.at(-1)).toBe('Click button "提交订单" (2×)');
    expect(new Set(d.evidence).size).toBe(d.evidence.length);
    expect(d.summary).toMatch(/distinct problem\(s\) on Checkout \(\d+ occurrences\)/);
  });

  it("writes the title, summary and steps in the panel's language", () => {
    const cn = heuristicDraft(sampleSnapshot(), "", "zh-CN");
    expect(cn.title).toBe("Checkout：POST /api/orders 返回 502");
    expect(cn.steps[0]).toBe("打开 /cart");
    expect(cn.summary).toMatch(/^Checkout 上有 \d+ 个不同的问题/);
    const tw = heuristicDraft(sampleSnapshot(), "", "zh-TW");
    expect(tw.title).toBe("Checkout：POST /api/orders 回傳 502");
    expect(tw.steps.at(-1)).toBe('點擊 button "提交订单"');
    expect(heuristicDraft(undefined, "", "zh-TW").title).toBe("頁面：問題回報");
  });

  it("is critical when an order cannot be placed at all, major when it went through later", () => {
    const s = sampleSnapshot();
    expect(severityFor(s.events)).toBe("critical");
    const order = s.events.find((e) => e.kind === "request" && e.url.endsWith("/api/orders"))!;
    const retry = { ...order, time: order.time + 3000, status: 201 } as typeof order;
    expect(severityFor([...s.events, retry])).toBe("major");
    expect(severityFor(s.events.filter((e) => e.kind !== "request" || e.method === "GET").filter((e) => e.kind !== "error"))).toBe("minor");
  });

  it("works without a snapshot", () => {
    const d = heuristicDraft(undefined, "");
    expect(d.title).toBe("page: problem report");
    expect(d.steps).toEqual([]);
  });
});
