import { exportFolderName, reportMarkdown, type IssueDraft, type PageSnapshot, type Screenshot } from "@pagemedic/shared";
import type { Recording } from "./recorder";

export interface ExportInput {
  draft: IssueDraft;
  snapshot?: PageSnapshot;
  screenshots: Screenshot[];
  recording?: Recording;
}

export interface Exported {
  folder: string;
  files: string[];
  markdown: string;
}

const lang = () => (navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en");

export function buildExport(input: ExportInput, now = Date.now()): { folder: string; markdown: string; names: { shots: string[]; recording?: string } } {
  const folder = exportFolderName(input.draft.title, now);
  const shots = input.screenshots.map((_, i) => `screenshot-${i + 1}.png`);
  const recording = input.recording ? "recording.webm" : undefined;
  const markdown = reportMarkdown({
    draft: input.draft,
    snapshot: input.snapshot,
    generatedAt: now,
    lang: lang(),
    screenshots: input.screenshots.map((s, i) => ({ file: shots[i]!, capturedAt: s.capturedAt })),
    recording: input.recording && recording ? { file: recording, startedAt: input.recording.startedAt, endedAt: input.recording.endedAt, bytes: input.recording.blob.size } : undefined,
  });
  return { folder, markdown, names: { shots, recording } };
}

async function save(url: string, filename: string): Promise<void> {
  await chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
}

/** Saves report.md + screenshots + recording + raw snapshot into Downloads/pagemedic/<folder>/. */
export async function exportToDownloads(input: ExportInput): Promise<Exported> {
  const { folder, markdown, names } = buildExport(input);
  const dir = `pagemedic/${folder}`;
  const urls: string[] = [];
  const blobUrl = (b: Blob) => {
    const u = URL.createObjectURL(b);
    urls.push(u);
    return u;
  };
  const files: string[] = [];
  try {
    await save(blobUrl(new Blob([markdown], { type: "text/markdown;charset=utf-8" })), `${dir}/report.md`);
    files.push("report.md");
    for (const [i, s] of input.screenshots.entries()) {
      await save(s.dataUrl, `${dir}/${names.shots[i]}`);
      files.push(names.shots[i]!);
    }
    if (input.recording && names.recording) {
      await save(blobUrl(input.recording.blob), `${dir}/${names.recording}`);
      files.push(names.recording);
    }
    if (input.snapshot) {
      await save(blobUrl(new Blob([JSON.stringify(input.snapshot, null, 2)], { type: "application/json" })), `${dir}/page-snapshot.json`);
      files.push("page-snapshot.json");
    }
  } finally {
    // downloads read the blob asynchronously; give them time before revoking
    setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 60_000);
  }
  return { folder: dir, files, markdown };
}
