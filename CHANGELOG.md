# Changelog

## 0.1.1 — 2026-12-08

- The side panel and settings page show the version, with links to GitHub and
  a prefilled **Report a problem** issue.
- The side panel warns when the extension and the local server versions differ,
  and says which one to update. `pnpm check` checks it too.
- Severity has an **Other** option, for reports that fit none of the four levels.
- The **Inspect** tab is gone. The page is still recorded; what Inspect showed is
  in the exported report, and Claude reads it over MCP.
- New icon: a line-drawn moth on an orange tile.
- [Privacy notes](docs/privacy.md): what is recorded, where it goes, and why
  each permission is needed.
- `pnpm pack-extension` builds a zip of the extension for a release.

## 0.1.0 — 2026-12-08

First version.

- Chrome side panel with **Ask** (knowledge base search, or chat when a model
  API key is set) and **Report** (screenshots, whole-window recording, a
  prefilled report, export to Markdown, filing in Meegle / Feishu Project or
  GitHub Issues).
- Local server on `127.0.0.1` with an MCP endpoint, so Claude Code and Claude
  desktop can read the page, search the knowledge base and write reports.
- Knowledge base through your team's own MCP server, a Markdown folder, or an
  HTTP search service.
- UI in English, 简体中文 and 繁體中文.
