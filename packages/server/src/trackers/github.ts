import { draftToMarkdown, formatSnapshot, type CreatedIssue, type IssueAttachments, type IssueDraft } from "@pagemedic/shared";
import { secret, type GithubConfig } from "../config.js";
import type { Tracker } from "./index.js";

/**
 * GitHub Issues. The REST API cannot upload images, so the page log goes into
 * a collapsed block and the screenshot stays in the local report archive.
 */
export class GithubTracker implements Tracker {
  readonly id = "github";
  readonly label: string;

  constructor(private cfg: GithubConfig) {
    this.label = `GitHub ${cfg.repo}`;
  }

  buildBody(draft: IssueDraft, att: IssueAttachments): string {
    const parts = [draftToMarkdown(draft)];
    if (att.snapshot) {
      const log = formatSnapshot(att.snapshot, { maxEvents: 80 }).replaceAll("```", "ʼʼʼ");
      parts.push("", "<details><summary>Page log captured by pagemedic</summary>", "", "```text", log.slice(0, 50_000), "```", "", "</details>");
    }
    if (att.screenshot) parts.push("", "_A screenshot was captured and saved with the local pagemedic report._");
    return parts.join("\n");
  }

  async create(draft: IssueDraft, att: IssueAttachments): Promise<CreatedIssue> {
    const res = await fetch(`${this.cfg.apiBase}/repos/${this.cfg.repo}/issues`, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${secret(this.cfg.token)}`,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "pagemedic",
      },
      body: JSON.stringify({ title: draft.title, body: this.buildBody(draft, att), labels: this.cfg.labels }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`GitHub returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    }
    const issue = (await res.json()) as { number: number; html_url: string };
    return {
      tracker: this.id,
      id: String(issue.number),
      url: issue.html_url,
      warnings: att.screenshot ? ["GitHub's API cannot attach images; the screenshot is in the local report archive."] : [],
    };
  }
}
