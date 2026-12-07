import { redactDeep, type CreatedIssue, type IssueAttachments, type IssueDraft } from "@bugadar/shared";
import { Bridge } from "./bridge.js";
import { resolvePath, type Config } from "./config.js";
import { createKb, type KnowledgeBase } from "./kb/index.js";
import { createLlm, type LlmProvider } from "./llm/index.js";
import { archiveReport } from "./reports.js";
import { createTrackers, type Tracker } from "./trackers/index.js";

/** Everything the HTTP routes and the MCP server share. */
/** When an MCP client (Claude Code, Claude desktop…) last talked to this server; shown in the side panel's connection check. */
export interface McpActivity {
  lastAt?: number;
  client?: string;
  lastTool?: string;
  calls: number;
}

export interface Services {
  config: Config;
  mcp: McpActivity;
  bridge: Bridge;
  kb: KnowledgeBase;
  llm: LlmProvider | null;
  trackers: Map<string, Tracker>;
  fileIssue(trackerId: string, draft: IssueDraft, att: IssueAttachments): Promise<CreatedIssue & { archive: string }>;
}

export function createServices(config: Config, overrides: Partial<Omit<Services, "fileIssue" | "config">> = {}): Services {
  const bridge = overrides.bridge ?? new Bridge();
  const kb = overrides.kb ?? createKb(config.kb);
  const llm = overrides.llm !== undefined ? overrides.llm : createLlm(config.llm);
  const trackers = overrides.trackers ?? createTrackers(config.trackers);
  return {
    config,
    mcp: { calls: 0 },
    bridge,
    kb,
    llm,
    trackers,
    async fileIssue(trackerId, draft, att) {
      const tracker = trackers.get(trackerId);
      if (!tracker) {
        throw new Error(`Unknown tracker "${trackerId}". Configured: ${[...trackers.keys()].join(", ") || "none"}.`);
      }
      // Redact again server-side: the extension may be outdated or bypassed.
      const safeDraft = redactDeep(draft);
      const safeAtt: IssueAttachments = { ...att, snapshot: att.snapshot ? redactDeep(att.snapshot) : undefined };
      const created = await tracker.create(safeDraft, safeAtt);
      const archive = await archiveReport(resolvePath(config.dataDir), safeDraft, safeAtt, created);
      return { ...created, archive };
    },
  };
}
