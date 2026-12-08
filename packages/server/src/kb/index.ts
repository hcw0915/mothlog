import type { KbHit } from "@mothlog/shared";
import { resolvePath, type KbConfig } from "../config.js";
import { MarkdownKb } from "./markdown.js";
import { HttpKb } from "./http.js";
import { McpKb } from "./mcp.js";

export interface KnowledgeBase {
  readonly kind: string;
  search(query: string, topK?: number): Promise<KbHit[]>;
}

export class NoKb implements KnowledgeBase {
  readonly kind = "none";
  async search(): Promise<KbHit[]> {
    return [];
  }
}

export function createKb(cfg: KbConfig): KnowledgeBase {
  switch (cfg.type) {
    case "none":
      return new NoKb();
    case "markdown":
      return new MarkdownKb(resolvePath(cfg.dir));
    case "http":
      return new HttpKb(cfg.url, cfg.headers);
    case "mcp":
      return new McpKb({ ...cfg, cwd: cfg.cwd ? resolvePath(cfg.cwd) : undefined });
  }
}
