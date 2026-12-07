import { serve } from "@hono/node-server";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createServices } from "./services.js";

const config = loadConfig();
const services = createServices(config);
const app = buildApp(services);
const { host, port } = config.server;

serve({ fetch: app.fetch, hostname: host, port }, () => {
  const base = `http://127.0.0.1:${port}`;
  console.log(`pagemedic server on ${base}`);
  console.log(`  knowledge base: ${services.kb.kind}`);
  console.log(`  side-panel model: ${services.llm ? services.llm.label : "none (use MCP from Claude Code / Claude desktop)"}`);
  console.log(`  trackers: ${[...services.trackers.keys()].join(", ") || "none"}`);
  console.log(`  MCP endpoint: ${base}/mcp`);
});
