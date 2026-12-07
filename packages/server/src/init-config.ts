import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_CONFIG_PATH, REPO_ROOT } from "./config.js";

const target = process.env.PAGEMEDIC_CONFIG ?? DEFAULT_CONFIG_PATH;
if (existsSync(target)) {
  console.log(`${target} already exists; leaving it alone.`);
} else {
  copyFileSync(path.join(REPO_ROOT, "config.example.json"), target);
  const cfg = JSON.parse(readFileSync(target, "utf8"));
  cfg.server.token = randomBytes(24).toString("base64url");
  writeFileSync(target, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
  console.log(`Created ${target} with a fresh token.`);
}
const cfg = JSON.parse(readFileSync(target, "utf8"));
const url = `http://127.0.0.1:${cfg.server.port}`;
console.log(`
Next:
  1. Edit ${path.basename(target)} (knowledge base, trackers, optional model).
  2. pnpm server
  3. Load packages/extension/dist in chrome://extensions (Developer mode → Load unpacked),
     open its options, and paste:
       Server URL: ${url}
       Token:      ${cfg.server.token}
  4. Optional – use it from Claude Code (no API key needed):
       claude mcp add --transport http pagemedic ${url}/mcp --header "Authorization: Bearer ${cfg.server.token}"
`);
