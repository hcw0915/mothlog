import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../..");
export const DEFAULT_CONFIG_PATH = path.join(REPO_ROOT, "config.local.json");

/**
 * A secret value: either a literal string, or "env:NAME" to read it from the
 * environment. Prefer env: so the config file can be shared without secrets.
 */
const Secret = z.string().min(1);

const KbConfig = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("markdown"),
    /** Folder of .md files, relative to the repo root or absolute. */
    dir: z.string(),
  }),
  z.object({
    type: z.literal("http"),
    /** POST {query, topK} → {results: [{title, content, source?, score?}]} */
    url: z.string().url(),
    headers: z.record(z.string(), z.string()).default({}),
  }),
  z
    .object({
      /**
       * The team's own knowledge-base MCP server. Mothlog connects to it and
       * calls its search tool, for the side panel and for Claude alike.
       * Either start it locally (command + args, stdio) or reach it at url.
       */
      type: z.literal("mcp"),
      command: z.string().optional(),
      args: z.array(z.string()).default([]),
      /** extra environment for the command; values may use "env:NAME" */
      env: z.record(z.string(), z.string()).default({}),
      cwd: z.string().optional(),
      /** Streamable HTTP endpoint, instead of command */
      url: z.string().url().optional(),
      /** values may use "env:NAME" */
      headers: z.record(z.string(), z.string()).default({}),
      /** tool to call; default: the first tool whose name contains "search" */
      tool: z.string().optional(),
      /** argument that carries the search text */
      queryArg: z.string().default("query"),
      /** argument for the number of results, if the tool takes one */
      topKArg: z.string().optional(),
      /** fixed arguments sent on every call */
      extraArgs: z.record(z.string(), z.unknown()).default({}),
    })
    .refine((c) => Boolean(c.command) !== Boolean(c.url), { message: 'kb type "mcp" needs either "command" or "url"' }),
]);

const LlmConfig = z.discriminatedUnion("type", [
  /** No model in the side panel. Use the MCP endpoint from Claude Code / Claude desktop instead. */
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("anthropic"),
    model: z.string().default("claude-opus-5-5"),
    effort: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
    /**
     * Optional. When omitted, the SDK resolves credentials itself:
     * ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile.
     */
    apiKey: Secret.optional(),
  }),
]);

const GithubConfig = z.object({
  /** "owner/name" */
  repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/),
  token: Secret,
  labels: z.array(z.string()).default(["bug"]),
  apiBase: z.string().url().default("https://api.github.com"),
});

const MeegleConfig = z.object({
  /** https://project.feishu.cn for Feishu Project, or your Meegle / private host. */
  baseUrl: z.string().url().default("https://project.feishu.cn"),
  pluginId: Secret,
  pluginSecret: Secret,
  /** The user_key the work items are created as (avatar → double-click to copy). */
  userKey: Secret,
  projectKey: z.string(),
  /** Work item type for defects, e.g. "issue". */
  workItemTypeKey: z.string().default("issue"),
  templateId: z.number().int().optional(),
  /** Field keys in your space. Leave a key out to skip that field. */
  fields: z
    .object({
      description: z.string().optional().default("description"),
      severity: z.string().optional(),
      attachment: z.string().optional(),
    })
    .default({ description: "description" }),
  /** Map our severity → your option value for the severity field. */
  severityOptions: z.record(z.string(), z.string()).default({}),
  /** Extra field_value_pairs sent as-is on every create (e.g. a fixed module). */
  extraFields: z.array(z.object({ field_key: z.string(), field_value: z.unknown() })).default([]),
});

export const ConfigSchema = z.object({
  server: z.object({
    host: z.string().default("127.0.0.1"),
    port: z.number().int().default(8787),
    /** Shared secret the extension and MCP clients send as a Bearer token. */
    token: z.string().min(24),
  }),
  /** Where created reports (draft, snapshot, screenshot) are archived. */
  dataDir: z.string().default("data"),
  /** What the extension reads from each page as "app info" (version, release, …). */
  appInfo: z
    .object({
      meta: z.array(z.string()).default([]),
      globals: z.array(z.string()).default([]),
    })
    .default({ meta: [], globals: [] }),
  kb: KbConfig.default({ type: "none" }),
  llm: LlmConfig.default({ type: "none" }),
  trackers: z
    .object({
      github: GithubConfig.optional(),
      meegle: MeegleConfig.optional(),
    })
    .default({}),
});

export type Config = z.infer<typeof ConfigSchema>;
export type GithubConfig = z.infer<typeof GithubConfig>;
export type MeegleConfig = z.infer<typeof MeegleConfig>;
export type KbConfig = z.infer<typeof KbConfig>;
export type LlmConfig = z.infer<typeof LlmConfig>;

/** Resolve "env:NAME" references. Throws with a clear message when unset. */
export function secret(value: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!value.startsWith("env:")) return value;
  const name = value.slice(4);
  const v = env[name];
  if (!v) throw new Error(`Environment variable ${name} is not set (referenced from config).`);
  return v;
}

export function resolvePath(p: string): string {
  return path.isAbsolute(p) ? p : path.join(REPO_ROOT, p);
}

export function loadConfig(file = process.env.MOTHLOG_CONFIG ?? DEFAULT_CONFIG_PATH): Config {
  if (!existsSync(file)) {
    throw new Error(`No config at ${file}. Run \`pnpm init-config\` first.`);
  }
  const raw = JSON.parse(readFileSync(file, "utf8"));
  const parsed = ConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid config ${file}:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
