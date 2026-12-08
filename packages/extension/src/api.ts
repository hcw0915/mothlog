import type { ChatMessage, CreatedIssue, IssueDraft, KbHit, PageSnapshot, Screenshot } from "@mothlog/shared";
import { isLoopback, type Settings } from "./settings";
import { readSse } from "./sse";

export interface ServerInfo {
  /** missing on servers older than 0.1.1 */
  version?: string;
  appInfo: { meta: string[]; globals: string[] };
  kb: string;
  llm: { id: string; label: string } | null;
  trackers: Array<{ id: string; label: string }>;
  browserConnected: boolean;
  mcp?: { lastAt?: number; client?: string; lastTool?: string; calls: number };
}

export class Api {
  constructor(private s: Settings) {
    if (!isLoopback(s.serverUrl)) throw new Error("Server URL must be http://127.0.0.1 / localhost.");
  }

  get settings(): Settings {
    return this.s;
  }

  private headers(json = true): HeadersInit {
    return { authorization: `Bearer ${this.s.token}`, ...(json ? { "content-type": "application/json" } : {}) };
  }

  async request<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.s.serverUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: this.headers(body !== undefined),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(payload.error ?? `HTTP ${res.status}`);
    return payload as T;
  }

  info(): Promise<ServerInfo> {
    return this.request("/api/config");
  }

  async searchKb(query: string): Promise<KbHit[]> {
    return (await this.request<{ hits: KbHit[] }>("/api/kb/search", { query })).hits;
  }

  async draft(body: { snapshot?: PageSnapshot; screenshot?: Screenshot; notes?: string; conversation?: ChatMessage[]; useModel: boolean; lang?: string }) {
    return this.request<{ draft: IssueDraft; by: string }>("/api/issue/draft", body);
  }

  create(body: { tracker: string; draft: IssueDraft; snapshot?: PageSnapshot; screenshot?: Screenshot }) {
    return this.request<CreatedIssue & { archive: string }>("/api/issue/create", body);
  }

  async *chat(
    body: { messages: ChatMessage[]; snapshot?: PageSnapshot; screenshot?: Screenshot },
    signal?: AbortSignal,
  ): AsyncGenerator<{ type: "delta"; text: string } | { type: "kb"; hits: KbHit[] }> {
    const res = await fetch(`${this.s.serverUrl}/api/chat`, { method: "POST", headers: this.headers(), body: JSON.stringify(body), signal });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(payload.error ?? `HTTP ${res.status}`);
    }
    for await (const ev of readSse(res, signal)) {
      if (ev.event === "delta") yield { type: "delta", text: JSON.parse(ev.data) as string };
      else if (ev.event === "kb") yield { type: "kb", hits: JSON.parse(ev.data) as KbHit[] };
      else if (ev.event === "error") throw new Error(JSON.parse(ev.data) as string);
      else if (ev.event === "done") return;
    }
  }

  /** Opens the bridge stream; resolves when it closes. */
  async openBridge(onRequest: (data: string) => void, signal: AbortSignal): Promise<void> {
    const res = await fetch(`${this.s.serverUrl}/api/bridge`, { headers: this.headers(false), signal });
    if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`);
    for await (const ev of readSse(res, signal)) if (ev.event === "request") onRequest(ev.data);
  }

  async bridgeReply(reply: unknown): Promise<void> {
    await this.request("/api/bridge/reply", reply);
  }
}
