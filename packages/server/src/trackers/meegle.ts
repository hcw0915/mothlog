import { draftToMarkdown, formatSnapshot, type CreatedIssue, type IssueAttachments, type IssueDraft } from "@pagemedic/shared";
import { secret, type MeegleConfig } from "../config.js";
import type { Tracker } from "./index.js";

interface MeegleResponse<T> {
  err_code?: number;
  err_msg?: string;
  error?: { code?: number; msg?: string };
  data?: T;
}

/**
 * Meegle / Feishu Project OpenAPI.
 * Auth: plugin_token (from plugin_id + plugin_secret) + X-USER-KEY.
 * Endpoints follow the public OpenAPI docs; field keys differ per space, so
 * they all come from config. Verify them against your space before relying
 * on this (see docs/meegle.md).
 */
export class MeegleTracker implements Tracker {
  readonly id = "meegle";
  readonly label: string;
  private token?: { value: string; expiresAt: number };

  constructor(
    private cfg: MeegleConfig,
    private fetchImpl: typeof fetch = fetch,
  ) {
    this.label = `Meegle ${cfg.projectKey}`;
  }

  private url(p: string): string {
    return `${this.cfg.baseUrl.replace(/\/$/, "")}/open_api${p}`;
  }

  private check<T>(body: MeegleResponse<T>, what: string): T | undefined {
    const code = body.err_code ?? body.error?.code ?? 0;
    if (code !== 0) throw new Error(`Meegle ${what} failed (${code}): ${body.err_msg ?? body.error?.msg ?? "unknown error"}`);
    return body.data;
  }

  async pluginToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const res = await this.fetchImpl(this.url("/authen/plugin_token"), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plugin_id: secret(this.cfg.pluginId), plugin_secret: secret(this.cfg.pluginSecret), type: 0 }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Meegle token request returned HTTP ${res.status}`);
    const data = this.check(
      (await res.json()) as MeegleResponse<{ token: string; expire_time?: number }>,
      "plugin_token",
    );
    if (!data?.token) throw new Error("Meegle plugin_token response had no token");
    // expire_time is in seconds; default to 1h if absent
    this.token = { value: data.token, expiresAt: Date.now() + (data.expire_time ?? 3600) * 1000 };
    return data.token;
  }

  private async headers(json = true): Promise<Record<string, string>> {
    const h: Record<string, string> = {
      "X-PLUGIN-TOKEN": await this.pluginToken(),
      "X-USER-KEY": secret(this.cfg.userKey),
    };
    if (json) h["content-type"] = "application/json";
    return h;
  }

  buildFields(draft: IssueDraft): Array<{ field_key: string; field_value: unknown }> {
    const pairs: Array<{ field_key: string; field_value: unknown }> = [];
    const f = this.cfg.fields;
    if (f.description) pairs.push({ field_key: f.description, field_value: draftToMarkdown(draft) });
    if (f.severity) {
      const option = this.cfg.severityOptions[draft.severity];
      if (option) pairs.push({ field_key: f.severity, field_value: { value: option } });
    }
    pairs.push(...this.cfg.extraFields);
    return pairs;
  }

  async create(draft: IssueDraft, att: IssueAttachments): Promise<CreatedIssue> {
    const { projectKey, workItemTypeKey } = this.cfg;
    const res = await this.fetchImpl(this.url(`/${projectKey}/work_item/create`), {
      method: "POST",
      headers: await this.headers(),
      body: JSON.stringify({
        work_item_type_key: workItemTypeKey,
        name: draft.title,
        ...(this.cfg.templateId ? { template_id: this.cfg.templateId } : {}),
        field_value_pairs: this.buildFields(draft),
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Meegle create returned HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const id = this.check((await res.json()) as MeegleResponse<number | string>, "work_item/create");
    if (id === undefined || id === null) throw new Error("Meegle create response had no work item id");

    const warnings: string[] = [];
    const field = this.cfg.fields.attachment;
    if (field) {
      const files: Array<[Blob, string]> = [];
      if (att.screenshot) files.push([dataUrlToBlob(att.screenshot.dataUrl), "screenshot.png"]);
      if (att.snapshot) {
        files.push([new Blob([formatSnapshot(att.snapshot, { maxEvents: 500 })], { type: "text/plain" }), "page-log.txt"]);
        files.push([new Blob([JSON.stringify(att.snapshot, null, 2)], { type: "application/json" }), "page-snapshot.json"]);
      }
      for (const [blob, name] of files) {
        try {
          await this.upload(String(id), field, blob, name);
        } catch (e) {
          warnings.push(`Could not attach ${name}: ${(e as Error).message}`);
        }
      }
    } else if (att.screenshot || att.snapshot) {
      warnings.push("No attachment field configured (trackers.meegle.fields.attachment); files kept in the local report archive.");
    }

    return {
      tracker: this.id,
      id: String(id),
      url: `${this.cfg.baseUrl.replace(/\/$/, "")}/${projectKey}/${workItemTypeKey}/detail/${id}`,
      warnings,
    };
  }

  private async upload(id: string, fieldKey: string, blob: Blob, name: string): Promise<void> {
    const form = new FormData();
    form.append("file", blob, name);
    form.append("field_key", fieldKey);
    const res = await this.fetchImpl(
      this.url(`/${this.cfg.projectKey}/work_item/${this.cfg.workItemTypeKey}/${id}/file/upload`),
      { method: "POST", headers: await this.headers(false), body: form, signal: AbortSignal.timeout(30_000) },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    this.check((await res.json()) as MeegleResponse<unknown>, "file/upload");
  }
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error("Invalid data URL");
  const bytes = m[2] ? Buffer.from(m[3]!, "base64") : Buffer.from(decodeURIComponent(m[3]!));
  return new Blob([bytes], { type: m[1] });
}
