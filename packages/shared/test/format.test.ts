import { describe, expect, it } from "vitest";
import { draftToMarkdown, environmentLines, formatSnapshot } from "../src/format";
import { sampleSnapshot } from "./fixtures";

describe("formatSnapshot", () => {
  it("lists problems first with trace ids and relative times", () => {
    const out = formatSnapshot(sampleSnapshot());
    expect(out).toContain("URL: https://shop.example.com/checkout");
    expect(out).toContain("app-version: 3.4.1");
    expect(out).toMatch(/Problems \(2\)/);
    expect(out).toContain('POST https://shop.example.com/api/orders → 502');
    expect(out).toContain('"x-request-id":"req-42"');
    expect(out).toContain("-4.9s");
    expect(out).toContain("alert: 网络繁忙");
  });

  it("caps the timeline", () => {
    const out = formatSnapshot(sampleSnapshot(), { maxEvents: 2 });
    expect(out).toContain("Timeline (last 2 of 7");
  });
});

describe("draftToMarkdown", () => {
  it("renders all sections", () => {
    const md = draftToMarkdown({
      title: "t",
      summary: "s",
      steps: ["a", "b"],
      expected: "e",
      actual: "x",
      severity: "major",
      environment: environmentLines(sampleSnapshot()),
      evidence: [],
    });
    expect(md).toContain("1. a\n2. b");
    expect(md).toContain("**Severity:** major");
    expect(md).toContain("- Viewport: 1280x800 @2x");
    expect(md).toContain("## Evidence\n- (none)");
  });
});
