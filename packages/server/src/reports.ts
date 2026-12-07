import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CreatedIssue, IssueAttachments, IssueDraft } from "@pagemedic/shared";

/** Keeps a local copy of every filed report, including what trackers can't hold. */
export async function archiveReport(
  dataDir: string,
  draft: IssueDraft,
  att: IssueAttachments,
  created: CreatedIssue,
): Promise<string> {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = path.join(dataDir, "reports", `${stamp}-${created.tracker}-${created.id}`.replace(/[^\w.-]/g, "_"));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "issue.json"), JSON.stringify({ created, draft }, null, 2));
  if (att.snapshot) await writeFile(path.join(dir, "snapshot.json"), JSON.stringify(att.snapshot, null, 2));
  if (att.screenshot) {
    const b64 = att.screenshot.dataUrl.split(",", 2)[1] ?? "";
    await writeFile(path.join(dir, "screenshot.png"), Buffer.from(b64, "base64"));
  }
  return dir;
}
