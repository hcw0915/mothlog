import { describe, expect, it } from "vitest";
import { detectBizError, isProblem, severityOf } from "../src/events";

describe("detectBizError", () => {
  it.each([
    [{ code: 10023, msg: "库存不足" }, { code: "10023", message: "库存不足" }],
    [{ errcode: 40001, errmsg: "invalid credential" }, { code: "40001", message: "invalid credential" }],
    [{ success: false, message: "未登录" }, { code: "success=false", message: "未登录" }],
    [{ success: false, code: "AUTH_EXPIRED" }, { code: "AUTH_EXPIRED", message: undefined }],
    [{ code: "E_RATE_LIMIT" }, { code: "E_RATE_LIMIT", message: undefined }],
    [{ ret: -1, error: { message: "boom" } }, { code: "-1", message: "boom" }],
  ])("finds %j", (body, want) => {
    expect(detectBizError(body)).toEqual(want);
  });

  it.each([
    [{ code: 0, data: {} }],
    [{ code: 200, msg: "ok" }],
    [{ code: "SUCCESS" }],
    [{ status: 1 }],
    [{ items: [] }],
    [[1, 2]],
    ["text"],
    [null],
  ])("ignores %j", (body) => {
    expect(detectBizError(body)).toBeUndefined();
  });
});

describe("severityOf / isProblem", () => {
  const req = (status: number, bizCode?: string) => ({ kind: "request" as const, via: "fetch" as const, time: 0, method: "GET", url: "u", status, durationMs: 1, bizCode });
  it("grades requests", () => {
    expect(severityOf(req(502))).toBe("bad");
    expect(severityOf(req(0))).toBe("bad");
    expect(severityOf(req(404))).toBe("warn");
    expect(severityOf(req(200, "10023"))).toBe("warn");
    expect(severityOf(req(200))).toBe("");
    expect(isProblem(req(200, "10023"))).toBe(true);
  });
  it("does not count console warnings as problems", () => {
    const warn = { kind: "console" as const, level: "warn" as const, time: 0, message: "x" };
    expect(severityOf(warn)).toBe("warn");
    expect(isProblem(warn)).toBe(false);
  });
});
