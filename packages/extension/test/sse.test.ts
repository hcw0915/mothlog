import { describe, expect, it } from "vitest";
import { readSse } from "../src/sse";
import { renderMarkdown } from "../src/md";

function streamOf(chunks: string[]): Response {
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(new TextEncoder().encode(ch));
      c.close();
    },
  });
  return new Response(body);
}

describe("readSse", () => {
  it("parses events split across chunks", async () => {
    const res = streamOf(["event: delta\nda", 'ta: "he"\n\nevent: del', 'ta\ndata: "llo"\n\n', "event: done\ndata: {}\n\n"]);
    const out: Array<{ event: string; data: string }> = [];
    for await (const e of readSse(res)) out.push(e);
    expect(out).toEqual([
      { event: "delta", data: '"he"' },
      { event: "delta", data: '"llo"' },
      { event: "done", data: "{}" },
    ]);
  });
});

describe("renderMarkdown", () => {
  it("escapes HTML and renders a small subset", () => {
    const html = renderMarkdown("**bold** <img src=x onerror=alert(1)>\n- a\n- `b`\n```\n<x>\n```");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<ul><li>a</li><li><code>b</code></li></ul>");
    expect(html).toContain("<pre><code>&lt;x&gt;</code></pre>");
  });
});
