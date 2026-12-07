import { describe, expect, it } from "vitest";
import { Bridge } from "../src/bridge";

describe("Bridge", () => {
  it("times out when the browser does not answer", async () => {
    const b = new Bridge(50);
    b.connect(async () => {});
    await expect(b.snapshot()).rejects.toThrow("did not answer");
  });

  it("propagates browser-side errors", async () => {
    const b = new Bridge();
    b.connect(async (r) => {
      queueMicrotask(() => b.reply({ id: r.id, ok: false, error: "This tab cannot be inspected" }));
    });
    await expect(b.snapshot()).rejects.toThrow("cannot be inspected");
  });

  it("uses the most recently connected panel and forgets disconnected ones", async () => {
    const b = new Bridge(50);
    const seen: string[] = [];
    const d1 = b.connect(async () => void seen.push("first"));
    const d2 = b.connect(async () => void seen.push("second"));
    await b.screenshot().catch(() => {});
    d2();
    await b.screenshot().catch(() => {});
    d1();
    expect(seen).toEqual(["second", "first"]);
    expect(b.connected).toBe(false);
    expect(b.reply({ id: "unknown", ok: true, pong: true })).toBe(false);
  });
});
