/**
 * A minimal knowledge-base MCP server over a folder of Markdown files.
 *
 * Bugadar's "mcp" knowledge base talks to whatever MCP server your team uses;
 * this one is for trying that out, and a template for writing your own. It has
 * one tool, `search`, that returns [{title, content, source, score}] as JSON.
 *
 *   node --import tsx src/kb-mcp-example.ts <folder>      (stdio)
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import path from "node:path";
import { z } from "zod";
import { MarkdownKb } from "./kb/markdown.js";

const dir = path.resolve(process.argv[2] ?? "../../examples/kb");
const kb = new MarkdownKb(dir);
const server = new McpServer({ name: "kb-markdown-example", version: "1" });

server.registerTool(
  "search",
  {
    description: "Search the team's known issues and runbooks. Returns matching sections.",
    inputSchema: { query: z.string(), limit: z.number().int().min(1).max(20).optional() },
  },
  async ({ query, limit }) => {
    const hits = await kb.search(query, limit ?? 5);
    return { content: [{ type: "text", text: JSON.stringify(hits) }] };
  },
);

await server.connect(new StdioServerTransport());
