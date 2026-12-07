import { describe, expect, it } from "vitest";
import { AnthropicProvider } from "../src/llm/anthropic";
import { sampleSnapshot } from "../../shared/test/fixtures";

const cfg = { type: "anthropic" as const, model: "claude-opus-5-5", effort: "medium" as const, apiKey: "sk-test" };

function sse(events: Array<[string, unknown]>): Response {
  const body = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

const message = (content: unknown[], stop = "end_turn") => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content,
  stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 5 },
});

describe("AnthropicProvider (mocked API)", () => {
  it("streams chat with page context, KB, fallbacks and caching", async () => {
    let sent: any;
    let headers: Headers | undefined;
    const fetchMock = async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      headers = new Headers(init.headers);
      return sse([
        ["message_start", { type: "message_start", message: message([]) }],
        ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "这是已知问题" } }],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "：订单网关超时。" } }],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 9 } }],
        ["message_stop", { type: "message_stop" }],
      ]);
    };
    const p = new AnthropicProvider(cfg, { fetch: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    let out = "";
    for await (const chunk of p.chat({
      messages: [{ role: "user", content: "为什么下单失败？" }],
      snapshot: sampleSnapshot(),
      screenshot: { dataUrl: "data:image/png;base64,iVBORw0KGgo=", capturedAt: 1 },
      kbHits: [{ title: "下单接口 502", content: "网关超时", score: 1 }],
    })) out += chunk;

    expect(out).toBe("这是已知问题：订单网关超时。");
    expect(sent.model).toBe("claude-opus-5-5");
    expect(sent.fallbacks).toBe("default");
    expect(headers?.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    // the configured key is what authenticates the request
    expect(`${headers?.get("x-api-key") ?? ""} ${headers?.get("authorization") ?? ""}`).toContain("sk-test");
    expect(sent.output_config).toEqual({ effort: "medium" });
    expect(sent.cache_control).toEqual({ type: "ephemeral" });
    expect(sent.thinking).toBeUndefined();
    const content = sent.messages[0].content;
    expect(content[0].text).toContain("<page_snapshot>");
    expect(content[0].text).toContain("<knowledge_base>");
    expect(content[1]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
    expect(content[2]).toEqual({ type: "text", text: "为什么下单失败？" });
  });

  it("drafts a structured issue", async () => {
    let sent: any;
    const draft = { title: "下单 502", summary: "s", steps: ["a"], expected: "e", actual: "x", severity: "major", environment: ["URL: u"], evidence: ["POST /api/orders → 502"] };
    const fetchMock = async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return Response.json(message([{ type: "text", text: JSON.stringify(draft) }]));
    };
    const p = new AnthropicProvider(cfg, { fetch: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    const out = await p.draftIssue({ snapshot: sampleSnapshot(), notes: "下单失败", kbHits: [] });
    expect(out).toEqual(draft);
    expect(sent.output_config.effort).toBe("low");
    expect(sent.output_config.format.type).toBe("json_schema");
    expect(sent.messages[0].content.at(-1).text).toContain("<user_notes>\n下单失败");
  });

  it("reports refusals", async () => {
    const fetchMock = async () => Response.json(message([], "refusal"));
    const p = new AnthropicProvider(cfg, { fetch: fetchMock as unknown as typeof fetch, maxRetries: 0 });
    await expect(p.draftIssue({ kbHits: [] })).rejects.toThrow("declined");
  });
});
