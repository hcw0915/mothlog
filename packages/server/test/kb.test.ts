import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MarkdownKb, splitSections } from "../src/kb/markdown";
import { tokenize } from "../src/kb/tokenize";

describe("tokenize", () => {
  it("splits latin words and makes CJK bigrams", () => {
    expect(tokenize("下单接口 502 /api/orders")).toEqual(["下单", "单接", "接口", "502", "api", "orders"]);
  });
});

describe("splitSections", () => {
  it("splits at headings and keeps the title", () => {
    const s = splitSections("intro\n# A\nx\n## B\ny", "doc");
    expect(s.map((x) => x.title)).toEqual(["doc", "A", "B"]);
  });
});

describe("MarkdownKb", () => {
  it("ranks the matching section first", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "pm-kb-"));
    writeFileSync(path.join(dir, "a.md"), "# 登录白屏\n刷新缓存。\n\n# 下单接口返回 502\n网关超时，附上 x-request-id 交给订单服务。");
    writeFileSync(path.join(dir, "b.md"), "# 图片上传 413\n超过 10MB。");
    const kb = new MarkdownKb(dir);
    const hits = await kb.search("提交订单 502 网络繁忙");
    expect(hits[0]?.title).toBe("下单接口返回 502");
    expect(hits[0]?.source).toBe("a.md");
    expect(await kb.search("zzzz")).toEqual([]);
  });

  it("works on the bundled example knowledge base", async () => {
    const kb = new MarkdownKb(path.resolve(__dirname, "../../../examples/kb"));
    const hits = await kb.search("上传图片 413");
    expect(hits[0]?.title).toContain("413");
  });
});
