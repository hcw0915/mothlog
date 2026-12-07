import type { CreatedIssue, IssueAttachments, IssueDraft } from "@pagemedic/shared";
import type { Config } from "../config.js";
import { GithubTracker } from "./github.js";
import { MeegleTracker } from "./meegle.js";

export interface Tracker {
  /** Stable id used by the API and MCP tools: "github", "meegle", … */
  readonly id: string;
  readonly label: string;
  create(draft: IssueDraft, attachments: IssueAttachments): Promise<CreatedIssue>;
}

export function createTrackers(cfg: Config["trackers"]): Map<string, Tracker> {
  const out = new Map<string, Tracker>();
  if (cfg.github) out.set("github", new GithubTracker(cfg.github));
  if (cfg.meegle) out.set("meegle", new MeegleTracker(cfg.meegle));
  return out;
}
