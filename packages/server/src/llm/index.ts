import type { ChatMessage, IssueDraft, KbHit, PageSnapshot, Screenshot } from "@pagemedic/shared";
import type { LlmConfig } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";

export interface ChatInput {
  messages: ChatMessage[];
  snapshot?: PageSnapshot;
  screenshot?: Screenshot;
  kbHits: KbHit[];
  signal?: AbortSignal;
}

export interface DraftInput {
  snapshot?: PageSnapshot;
  screenshot?: Screenshot;
  notes?: string;
  conversation?: ChatMessage[];
  kbHits: KbHit[];
}

/**
 * A model provider for the side panel's own chat. Add one file per vendor
 * (OpenAI-compatible, local models, …) and register it in createLlm().
 */
export interface LlmProvider {
  readonly id: string;
  readonly label: string;
  /** Stream the assistant's reply as text chunks. */
  chat(input: ChatInput): AsyncIterable<string>;
  /** Turn page evidence + notes into a structured defect report. */
  draftIssue(input: DraftInput): Promise<IssueDraft>;
}

export function createLlm(cfg: LlmConfig): LlmProvider | null {
  switch (cfg.type) {
    case "none":
      return null;
    case "anthropic":
      return new AnthropicProvider(cfg);
  }
}
