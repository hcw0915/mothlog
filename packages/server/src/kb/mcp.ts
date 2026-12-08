import type { KbHit } from "@mothlog/shared";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { secret } from "../config.js";
import type { KnowledgeBase } from "./index.js";

export interface McpKbOptions {
  command?: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  url?: string;
  headers: Record<string, string>;
  tool?: string;
  queryArg: string;
  topKArg?: string;
  extraArgs: Record<string, unknown>;
}

/**
 * The team's own knowledge-base MCP server. Mothlog is its client: it starts
 * the server (stdio) or connects to it (HTTP), and calls its search tool.
 *
 * Results are read leniently, since every team's server answers differently:
 *  - structuredContent or a JSON text block holding an array of hits, or
 *    {results|hits|items|documents: [...]}, each with title/content-like fields
 *  - otherwise each text block is one hit: first line = title, rest = content
 */
export class McpKb implements KnowledgeBase {
  readonly kind = "mcp";
  private client?: Promise<{ client: Client; tool: string }>;

  constructor(private o: McpKbOptions) {}

  private connect(): Promise<{ client: Client; tool: string }> {
    this.client ??= (async () => {
      const client = new Client({ name: "mothlog", version: "1" });
      const transport = this.o.url
        ? new StreamableHTTPClientTransport(new URL(this.o.url), {
            requestInit: { headers: Object.fromEntries(Object.entries(this.o.headers).map(([k, v]) => [k, secret(v)])) },
          })
        : new StdioClientTransport({
            command: this.o.command!,
            args: this.o.args,
            cwd: this.o.cwd,
            env: { ...getDefaultEnvironment(), ...Object.fromEntries(Object.entries(this.o.env).map(([k, v]) => [k, secret(v)])) },
            stderr: "ignore",
          });
      transport.onclose = () => (this.client = undefined);
      await client.connect(transport, { timeout: 20_000 });
      const { tools } = await client.listTools();
      const tool = this.o.tool ?? tools.find((t) => /search/i.test(t.name))?.name ?? (tools.length === 1 ? tools[0]?.name : undefined);
      if (!tool || !tools.some((t) => t.name === tool)) {
        await client.close().catch(() => {});
        const names = tools.map((t) => t.name).join(", ") || "none";
        throw new Error(`Knowledge base MCP has no ${this.o.tool ? `tool "${this.o.tool}"` : "search tool"} (tools: ${names}). Set "tool" in the kb config.`);
      }
      return { client, tool };
    })();
    this.client.catch(() => (this.client = undefined));
    return this.client;
  }

  async search(query: string, topK = 5): Promise<KbHit[]> {
    const { client, tool } = await this.connect();
    const args: Record<string, unknown> = { ...this.o.extraArgs, [this.o.queryArg]: query };
    if (this.o.topKArg) args[this.o.topKArg] = topK;
    const res = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 20_000 });
    if (res.isError) throw new Error(`Knowledge base MCP error: ${textOf(res.content).slice(0, 300)}`);
    return toHits(res.structuredContent, res.content).slice(0, topK);
  }

  async close(): Promise<void> {
    const c = await this.client?.catch(() => undefined);
    await c?.client.close().catch(() => {});
  }
}

type Block = { type: string; text?: string; resource?: { uri?: string; text?: string } };

function textOf(content: unknown): string {
  return (Array.isArray(content) ? (content as Block[]) : [])
    .map((b) => b.text ?? b.resource?.text ?? "")
    .join("\n");
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) if (o[k] != null && o[k] !== "") return o[k];
  return undefined;
};

function listIn(v: unknown): unknown[] | undefined {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") {
    const l = pick(v as Record<string, unknown>, ["results", "hits", "items", "documents", "matches", "data"]);
    if (Array.isArray(l)) return l;
  }
  return undefined;
}

function fromObject(r: unknown, i: number): KbHit {
  if (typeof r === "string") return fromText(r, i);
  const o = (r ?? {}) as Record<string, unknown>;
  const content = pick(o, ["content", "text", "snippet", "body", "excerpt", "answer", "summary"]);
  const score = pick(o, ["score", "relevance", "similarity"]);
  const source = pick(o, ["source", "url", "path", "uri", "file", "link"]);
  return {
    title: String(pick(o, ["title", "name", "heading", "question"]) ?? `Result ${i + 1}`),
    content: typeof content === "string" ? content : content == null ? "" : JSON.stringify(content),
    source: source == null ? undefined : String(source),
    score: typeof score === "number" ? score : 0,
  };
}

function fromText(text: string, i: number): KbHit {
  const t = text.trim();
  const nl = t.indexOf("\n");
  const first = (nl < 0 ? t : t.slice(0, nl)).replace(/^#+\s*/, "").trim();
  return nl < 0 || first.length > 120
    ? { title: `Result ${i + 1}`, content: t, score: 0 }
    : { title: first, content: t.slice(nl + 1).trim(), score: 0 };
}

export function toHits(structured: unknown, content: unknown): KbHit[] {
  const fromStructured = listIn(structured);
  if (fromStructured) return fromStructured.map(fromObject);
  const blocks = (Array.isArray(content) ? (content as Block[]) : []).filter((b) => b.type === "text" || b.type === "resource");
  const hits: KbHit[] = [];
  for (const b of blocks) {
    const text = b.text ?? b.resource?.text ?? "";
    if (!text.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const list = listIn(parsed);
    if (list) hits.push(...list.map((r, i) => fromObject(r, hits.length + i)));
    else if (parsed && typeof parsed === "object") hits.push(fromObject(parsed, hits.length));
    else {
      const h = fromText(text, hits.length);
      if (b.resource?.uri) h.source = b.resource.uri;
      hits.push(h);
    }
  }
  return hits;
}
