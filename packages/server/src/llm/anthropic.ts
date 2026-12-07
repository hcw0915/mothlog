import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { environmentLines, formatSnapshot, type IssueDraft, type Screenshot } from "@pagemedic/shared";
import { secret, type LlmConfig } from "../config.js";
import type { ChatInput, DraftInput, LlmProvider } from "./index.js";
import { CHAT_SYSTEM, DRAFT_SYSTEM, contextBlock } from "./prompts.js";
import { IssueDraftSchema } from "./schema.js";

type AnthropicConfig = Extract<LlmConfig, { type: "anthropic" }>;

// Server-side refusal fallback: if the model declines, the API re-runs the
// request on a fallback model inside the same call.
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

function imageBlock(s: Screenshot): Anthropic.Beta.BetaImageBlockParam | null {
  const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/s.exec(s.dataUrl);
  if (!m) return null;
  return {
    type: "image",
    source: { type: "base64", media_type: m[1] as "image/png" | "image/jpeg" | "image/webp" | "image/gif", data: m[2]! },
  };
}

export class AnthropicProvider implements LlmProvider {
  readonly id = "anthropic";
  readonly label: string;
  private client: Anthropic;

  constructor(
    private cfg: AnthropicConfig,
    clientOptions: ConstructorParameters<typeof Anthropic>[0] = {},
  ) {
    // Without an explicit key the SDK resolves ANTHROPIC_API_KEY,
    // ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile on its own.
    this.client = new Anthropic({ ...(cfg.apiKey ? { apiKey: secret(cfg.apiKey) } : {}), ...clientOptions });
    this.label = `Claude (${cfg.model})`;
  }

  async *chat(input: ChatInput): AsyncIterable<string> {
    const history = input.messages.slice(0, -1);
    const last = input.messages.at(-1);
    if (!last || last.role !== "user") throw new Error("The last message must come from the user.");

    // Page context rides on the latest user turn, after the cached prefix.
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    const ctx = contextBlock(input.snapshot, input.kbHits);
    if (ctx) content.push({ type: "text", text: ctx });
    const img = input.screenshot ? imageBlock(input.screenshot) : null;
    if (img) content.push(img);
    content.push({ type: "text", text: last.content });

    const stream = this.client.beta.messages.stream(
      {
        model: this.cfg.model,
        max_tokens: 16000,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        output_config: { effort: this.cfg.effort },
        cache_control: { type: "ephemeral" },
        system: CHAT_SYSTEM,
        messages: [...history.map((m) => ({ role: m.role, content: m.content })), { role: "user", content }],
      },
      { signal: input.signal },
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
    }
    const final = await stream.finalMessage();
    if (final.stop_reason === "refusal") yield "\n\n(The model declined to answer this request.)";
    if (final.stop_reason === "max_tokens") yield "\n\n(Answer cut off at the length limit.)";
  }

  async draftIssue(input: DraftInput): Promise<IssueDraft> {
    const parts: Anthropic.Beta.BetaContentBlockParam[] = [];
    const lines: string[] = [];
    if (input.snapshot) {
      lines.push(`<environment>\n${environmentLines(input.snapshot).join("\n")}\n</environment>`);
      lines.push(`<page_snapshot>\n${formatSnapshot(input.snapshot)}\n</page_snapshot>`);
    }
    if (input.kbHits.length) {
      lines.push(`<knowledge_base>\n${input.kbHits.map((h) => `- ${h.title}: ${h.content.slice(0, 400)}`).join("\n")}\n</knowledge_base>`);
    }
    if (input.conversation?.length) {
      lines.push(`<conversation>\n${input.conversation.map((m) => `${m.role}: ${m.content}`).join("\n\n")}\n</conversation>`);
    }
    lines.push(`<user_notes>\n${input.notes?.trim() || "(none)"}\n</user_notes>`);
    lines.push("Write the defect report.");
    parts.push({ type: "text", text: lines.join("\n\n") });
    const img = input.screenshot ? imageBlock(input.screenshot) : null;
    if (img) parts.unshift(img);

    const response = await this.client.beta.messages.parse({
      model: this.cfg.model,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(IssueDraftSchema) },
      system: DRAFT_SYSTEM,
      messages: [{ role: "user", content: parts }],
    });
    if (response.stop_reason === "refusal") throw new Error("The model declined to draft this report.");
    if (!response.parsed_output) throw new Error("The model did not return a valid report.");
    return response.parsed_output;
  }
}
