import { describe, expect, it } from "vitest";
import { heuristicDraft } from "../src/drafting";
import { sampleSnapshot } from "../../shared/test/fixtures";

describe("heuristicDraft", () => {
  it("builds a draft from the failing request", () => {
    const d = heuristicDraft(sampleSnapshot());
    expect(d.title).toBe("Checkout: POST /api/orders returns 502");
    expect(d.severity).toBe("major");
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

  it("works without a snapshot", () => {
    const d = heuristicDraft(undefined, "");
    expect(d.title).toBe("page: problem report");
    expect(d.steps).toEqual([]);
  });
});
