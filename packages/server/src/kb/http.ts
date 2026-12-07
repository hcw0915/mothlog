import type { KbHit } from "@pagemedic/shared";
import { secret } from "../config.js";
import type { KnowledgeBase } from "./index.js";

/**
 * Generic adapter for any retrieval service.
 * Request:  POST url  {"query": "...", "topK": 5}
 * Response: {"results": [{"title": "...", "content": "...", "source": "...", "score": 0.8}]}
 * Header values may use "env:NAME".
 */
export class HttpKb implements KnowledgeBase {
  readonly kind = "http";
  constructor(
    private url: string,
    private headers: Record<string, string>,
  ) {}

  async search(query: string, topK = 5): Promise<KbHit[]> {
    const headers: Record<string, string> = { "content-type": "application/json" };
    for (const [k, v] of Object.entries(this.headers)) headers[k] = secret(v);
    const res = await fetch(this.url, {
      method: "POST",
      headers,
      body: JSON.stringify({ query, topK }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Knowledge base returned HTTP ${res.status}`);
    const body = (await res.json()) as { results?: Array<Partial<KbHit>> };
    return (body.results ?? []).slice(0, topK).map((r, i) => ({
      title: String(r.title ?? `Result ${i + 1}`),
      content: String(r.content ?? ""),
      source: r.source ? String(r.source) : undefined,
      score: typeof r.score === "number" ? r.score : 0,
    }));
  }
}
