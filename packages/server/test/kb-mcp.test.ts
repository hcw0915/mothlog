import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { McpKb, toHits } from "../src/kb/mcp";

describe("toHits", () => {
  it("reads a JSON array in a text block", () => {
    const hits = toHits(undefined, [{ type: "text", text: JSON.stringify([{ title: "A", content: "x", url: "u", score: 2 }]) }]);
    expect(hits).toEqual([{ title: "A", content: "x", source: "u", score: 2 }]);
  });
  it("reads structuredContent {results}", () => {
    expect(toHits({ results: [{ name: "B", snippet: "y" }] }, [])[0]).toMatchObject({ title: "B", content: "y" });
  });
  it("treats plain text blocks as one hit each", () => {
    const hits = toHits(undefined, [
      { type: "text", text: "## 下单 502\n网关超时" },
      { type: "resource", resource: { uri: "kb://faq/413", text: "上传 413\n超过 10MB" } },
    ]);
    expect(hits.map((h) => [h.title, h.content, h.source])).toEqual([
      ["下单 502", "网关超时", undefined],
      ["上传 413", "超过 10MB", "kb://faq/413"],
    ]);
  });
});

describe("McpKb over stdio", () => {
  const server = path.resolve(__dirname, "..");
  const kb = new McpKb({
    command: process.execPath,
    args: ["--import", "tsx", "src/kb-mcp-example.ts", "../../examples/kb"],
    cwd: server,
    env: {},
    headers: {},
    queryArg: "query",
    topKArg: "limit",
    extraArgs: {},
  });
  afterAll(() => kb.close());

  it("finds the tool by name and returns hits", async () => {
    const hits = await kb.search("上传图片 413", 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(3);
    expect(hits[0]?.title).toContain("413");
  }, 30_000);

  it("reports a missing tool clearly", async () => {
    const bad = new McpKb({ ...(kb as unknown as { o: object }).o, tool: "nope" } as never);
    await expect(bad.search("x")).rejects.toThrow(/no tool "nope".*search/);
  }, 30_000);
});
