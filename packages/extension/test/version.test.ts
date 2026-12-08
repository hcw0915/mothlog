import { describe, expect, it } from "vitest";
import { compareVersions } from "../src/version";

describe("compareVersions", () => {
  it("orders dotted versions numerically", () => {
    expect(compareVersions("0.1.1", "0.1.0")).toBe(1);
    expect(compareVersions("0.1.0", "0.10.0")).toBe(-1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
  });
});
