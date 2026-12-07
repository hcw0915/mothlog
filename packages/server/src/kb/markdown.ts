import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { KbHit } from "@pagemedic/shared";
import type { KnowledgeBase } from "./index.js";
import { tokenize } from "./tokenize.js";

interface Chunk {
  title: string;
  content: string;
  source: string;
  tf: Map<string, number>;
  len: number;
}

/** Split a markdown document into sections at headings (# … ######). */
export function splitSections(doc: string, fallbackTitle: string): Array<{ title: string; content: string }> {
  const out: Array<{ title: string; content: string }> = [];
  let title = fallbackTitle;
  let buf: string[] = [];
  const flush = () => {
    const content = buf.join("\n").trim();
    if (content) out.push({ title, content });
    buf = [];
  };
  for (const line of doc.split(/\r?\n/)) {
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    if (h) {
      flush();
      title = h[1]!.trim();
    } else {
      buf.push(line);
    }
  }
  flush();
  return out;
}

/**
 * Zero-dependency knowledge base over a folder of markdown files, ranked with
 * BM25. Good enough for FAQs, runbooks and known-issue lists; swap in the
 * http adapter for a real retrieval service.
 */
export class MarkdownKb implements KnowledgeBase {
  readonly kind = "markdown";
  private chunks: Chunk[] = [];
  private df = new Map<string, number>();
  private avgLen = 1;
  private loadedAt = 0;
  private dirMtime = 0;

  constructor(private dir: string) {}

  private async files(dir: string): Promise<string[]> {
    const entries = await readdir(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) out.push(...(await this.files(p)));
      else if (/\.(md|markdown|txt)$/i.test(e.name)) out.push(p);
    }
    return out;
  }

  private async load(): Promise<void> {
    const files = await this.files(this.dir);
    let newest = 0;
    for (const f of files) newest = Math.max(newest, (await stat(f)).mtimeMs);
    // reload when files changed, or at most once a minute
    if (this.loadedAt && newest <= this.dirMtime && Date.now() - this.loadedAt < 60_000) return;
    const chunks: Chunk[] = [];
    for (const f of files) {
      const rel = path.relative(this.dir, f);
      const doc = await readFile(f, "utf8");
      for (const s of splitSections(doc, path.basename(f).replace(/\.\w+$/, ""))) {
        const tokens = tokenize(`${s.title} ${s.title} ${s.content}`);
        const tf = new Map<string, number>();
        for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
        chunks.push({ title: s.title, content: s.content, source: rel, tf, len: tokens.length });
      }
    }
    const df = new Map<string, number>();
    for (const c of chunks) for (const t of c.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    this.chunks = chunks;
    this.df = df;
    this.avgLen = chunks.reduce((a, c) => a + c.len, 0) / Math.max(chunks.length, 1);
    this.loadedAt = Date.now();
    this.dirMtime = newest;
  }

  async search(query: string, topK = 5): Promise<KbHit[]> {
    await this.load();
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const N = this.chunks.length;
    const k1 = 1.2;
    const b = 0.75;
    const scored = this.chunks.map((c) => {
      let score = 0;
      for (const t of q) {
        const f = c.tf.get(t);
        if (!f) continue;
        const n = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
        score += (idf * (f * (k1 + 1))) / (f + k1 * (1 - b + (b * c.len) / this.avgLen));
      }
      return { c, score };
    });
    return scored
      .filter((s) => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(({ c, score }) => ({
        title: c.title,
        content: c.content.length > 1500 ? `${c.content.slice(0, 1500)}…` : c.content,
        source: c.source,
        score: Math.round(score * 100) / 100,
      }));
  }
}
