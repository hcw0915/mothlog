import { randomUUID } from "node:crypto";
import type { BridgeReply, BridgeRequest, PageSnapshot, Screenshot } from "@pagemedic/shared";

type Send = (req: BridgeRequest) => Promise<void>;

interface Client {
  id: string;
  send: Send;
  connectedAt: number;
}

interface Pending {
  resolve: (r: BridgeReply) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * The side panel keeps one streaming connection open to the server. MCP tools
 * and HTTP routes use it to ask the browser for the current page state.
 * The most recently connected panel wins (one person, one browser).
 */
export class Bridge {
  private clients: Client[] = [];
  private pending = new Map<string, Pending>();

  constructor(private timeoutMs = 15_000) {}

  connect(send: Send): () => void {
    const client: Client = { id: randomUUID(), send, connectedAt: Date.now() };
    this.clients.push(client);
    return () => {
      this.clients = this.clients.filter((c) => c.id !== client.id);
    };
  }

  get connected(): boolean {
    return this.clients.length > 0;
  }

  reply(r: BridgeReply): boolean {
    const p = this.pending.get(r.id);
    if (!p) return false;
    clearTimeout(p.timer);
    this.pending.delete(r.id);
    p.resolve(r);
    return true;
  }

  private async request(type: BridgeRequest["type"]): Promise<BridgeReply> {
    const client = this.clients.at(-1);
    if (!client) {
      throw new Error(
        "No browser connected. Open the pagemedic side panel on the page you want to inspect (Chrome toolbar → pagemedic).",
      );
    }
    const id = randomUUID();
    const result = new Promise<BridgeReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`The browser did not answer "${type}" within ${this.timeoutMs / 1000}s.`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    await client.send({ id, type });
    return result;
  }

  async snapshot(): Promise<PageSnapshot> {
    const r = await this.request("snapshot");
    if (!r.ok) throw new Error(r.error);
    if (!("snapshot" in r)) throw new Error("Unexpected bridge reply");
    return r.snapshot;
  }

  async screenshot(): Promise<Screenshot> {
    const r = await this.request("screenshot");
    if (!r.ok) throw new Error(r.error);
    if (!("screenshot" in r)) throw new Error("Unexpected bridge reply");
    return r.screenshot;
  }
}
