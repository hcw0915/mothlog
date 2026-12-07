import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { exportFolderName, reportMarkdown, type IssueDraft, type PageSnapshot, type ReportLang, type Screenshot } from "@pagemedic/shared";

/** Writes report.md (+ screenshot, raw snapshot) into <dataDir>/exports/<folder>/. */
export async function writeExport(
  dataDir: string,
  input: { draft: IssueDraft; snapshot?: PageSnapshot; screenshot?: Screenshot; lang?: ReportLang },
  now = Date.now(),
): Promise<{ dir: string; files: string[]; markdown: string }> {
  const dir = path.join(dataDir, "exports", exportFolderName(input.draft.title, now));
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  const screenshots: Array<{ file: string; capturedAt: number }> = [];
  if (input.screenshot) {
    const b64 = input.screenshot.dataUrl.split(",", 2)[1] ?? "";
    await writeFile(path.join(dir, "screenshot-1.png"), Buffer.from(b64, "base64"));
    screenshots.push({ file: "screenshot-1.png", capturedAt: input.screenshot.capturedAt });
    files.push("screenshot-1.png");
  }
  if (input.snapshot) {
    await writeFile(path.join(dir, "page-snapshot.json"), JSON.stringify(input.snapshot, null, 2));
    files.push("page-snapshot.json");
  }
  const markdown = reportMarkdown({ draft: input.draft, snapshot: input.snapshot, generatedAt: now, lang: input.lang ?? "zh", screenshots });
  await writeFile(path.join(dir, "report.md"), markdown);
  files.unshift("report.md");
  return { dir, files, markdown };
}
