# pagemedic

A self-hosted Chrome side panel for triaging problems on live web pages.

While you look at a broken page you can, without leaving it:

- **Inspect**: see the console errors, uncaught exceptions and failed requests
  (with status, response body and trace ids such as `x-request-id`) the page
  produced, plus your clicks and navigation, in time order.
- **Ask**: search your team's knowledge base (FAQs, runbooks, known issues), or
  chat with a model about the current page.
- **Report**: get a prefilled defect report (steps, expected / actual,
  environment, evidence, screenshot) and file it in **Meegle / Feishu Project**
  or **GitHub Issues**.

Everything runs on your machine. The extension talks only to a small server on
`127.0.0.1` that holds all credentials. Nothing is published to a web store.

[中文说明](#中文说明)

## How it fits together

```
Chrome page ──(content script: console / fetch / XHR / errors / clicks)──┐
                                                                         ▼
Side panel (Ask · Inspect · Report) ◀──bridge stream──▶ pagemedic server (127.0.0.1)
                                                          ├─ knowledge base adapter (markdown folder | HTTP)
                                                          ├─ tracker adapters (Meegle | GitHub)
                                                          ├─ model provider (none | Claude API | …)
                                                          └─ MCP endpoint /mcp ◀── Claude Code / Claude desktop
```

There are two ways to get AI help, and you can use either or both:

| | MCP mode (default) | Side-panel model |
|---|---|---|
| Where you chat | Claude Code or Claude desktop | the side panel itself |
| Credentials needed in pagemedic | none | an API key (or `ant auth login`) |
| What the model can do | read the live page, take screenshots, search the knowledge base, draft and file issues (it asks you first) | answer about the page, draft issues |

In **MCP mode** you use Claude in Anthropic's own app with your own account, and
Claude reads the page you have open through the pagemedic tools.
pagemedic never handles Claude.ai logins or session tokens, and it does not
route requests through anyone's subscription.

## Quick start

Requirements: Node 20+, pnpm, Chrome 116+.

```bash
pnpm install
pnpm init-config     # writes config.local.json with a fresh token and prints next steps
pnpm build           # builds packages/extension/dist
pnpm server          # starts the local server on http://127.0.0.1:8787
```

1. Open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked**, and choose `packages/extension/dist`.
2. The options page opens. Paste the server URL and token that `pnpm init-config` printed.
3. Click the pagemedic toolbar icon on any page to open the side panel.

### Use it from Claude Code (no API key)

```bash
claude mcp add --transport http pagemedic http://127.0.0.1:8787/mcp --header "Authorization: Bearer <token>"
```

Keep the side panel open on the page you are looking at, then ask Claude
something like "What's wrong with the page I have open? File a bug if it's ours."
Tools: `get_page_snapshot`, `get_screenshot`, `search_knowledge_base`,
`draft_issue`, `create_issue`.

For Claude desktop, add the same URL and header as a custom connector or MCP server in its settings.

### Use a model inside the side panel (API key)

Merge this into `config.local.json`:

```json
{ "llm": { "type": "anthropic", "model": "claude-opus-5-5", "effort": "medium", "apiKey": "env:ANTHROPIC_API_KEY" } }
```

Leave `apiKey` out to let the SDK find credentials itself (`ANTHROPIC_API_KEY`,
or a Claude Console sign-in via `ant auth login`).
Other vendors: implement `LlmProvider` in `packages/server/src/llm/` (one file)
and add it to `createLlm()`.

## Configuration

`config.local.json` is git-ignored. Any secret can be written as `"env:NAME"`
to read it from the environment instead of the file. See
[`config.example.json`](config.example.json) and [`examples/`](examples).

| Key | What it does |
|---|---|
| `server.port`, `server.token` | Where the server listens (always loopback) and the shared token. |
| `appInfo.meta` / `appInfo.globals` | `<meta name>` tags and `window` globals (dotted paths allowed) to record as app version / release. |
| `kb` | `{"type":"markdown","dir":"…"}` (BM25 over a folder of .md files, Chinese and English), `{"type":"http","url":"…"}`, or `{"type":"none"}`. |
| `llm` | `{"type":"none"}` (default) or `{"type":"anthropic", …}`. |
| `trackers.github` | `repo`, `token` (fine-grained PAT with Issues: write), `labels`. |
| `trackers.meegle` | See [docs/meegle.md](docs/meegle.md). |
| `dataDir` | Every filed report is archived here (draft, snapshot, screenshot). |

### HTTP knowledge base contract

`POST <url>` with `{"query": "…", "topK": 5}`, answer
`{"results": [{"title": "…", "content": "…", "source": "…", "score": 0.8}]}`.

## Privacy and security

- The server binds to `127.0.0.1`, rejects non-loopback `Host` headers (DNS
  rebinding), rejects requests from web-page origins, and requires the token on
  every route except `/api/health`.
- The extension only accepts a loopback server URL.
- Before anything leaves the page, and again on the server, pagemedic redacts
  sensitive query parameters (`token`, `key`, `session`, …), `Authorization` / `Cookie`
  values, JWTs, common API key formats, e-mail addresses, mainland China mobile numbers,
  ID numbers and card-like digit runs.
  Redaction is best effort. Review reports before you file them.
- Request **bodies you send** are never recorded. Response bodies are kept only for
  failed requests (the first 2 KB). Values typed into password fields are never recorded.
- Only pages you open with the extension installed are observed. Nothing is
  sent anywhere until you ask (side panel action, or a Claude tool call).

## Development

```bash
pnpm test          # unit tests (vitest)
pnpm typecheck
pnpm --filter @pagemedic/extension watch
CHROMIUM=/path/to/Chromium pnpm e2e   # real browser end-to-end run
```

The end-to-end run loads the built extension into Chromium, opens a test shop
page that produces a 502, a console error, an uncaught error and an XHR 404,
then checks the MCP tools and the side panel UI against a fake GitHub API.
Branded Google Chrome ignores `--load-extension`, so use Chromium or Chrome
for Testing (for example `npx playwright install chromium`).

Layout:

```
packages/shared     types, redaction, formatting (used by both sides)
packages/server     Hono server, MCP endpoint, adapters (kb/, trackers/, llm/)
packages/extension  MV3 extension: page hook, content script, side panel, options
e2e/                real-browser end-to-end check
examples/           sample knowledge base and config fragments
```

## License

MIT

---

## 中文说明

pagemedic 是一个**自托管**的 Chrome 侧边栏，用来排查线上页面的问题。打开出问题的页面后，不用切换窗口就能：

- **排查**：查看这个页面的 Console 报错、未捕获的异常、失败的请求（包括状态码、响应内容、`x-request-id` 等追踪 ID），以及你的点击和跳转，全部按发生时间排列。
- **提问**：搜索团队知识库（FAQ、运维手册、已知问题），或者跟模型讨论当前页面。
- **建单**：自动生成缺陷单草稿（复现步骤、预期和实际结果、环境、证据、截图），一键建到 **Meegle / 飞书项目**或 **GitHub Issues**。

所有东西都跑在你自己的电脑上：扩展只连 `127.0.0.1` 上的本机服务，所有密钥都放在服务端，不需要上架商店。

### 两种使用 AI 的方式

- **MCP 模式（默认，不需要 API key）**：在 Claude Code 或 Claude 桌面版里，用你自己的账号提问。Claude 会通过 pagemedic 的工具读取你当下打开的页面、截图、查知识库，并且在你确认后帮你建单。pagemedic 不经手 Claude.ai 的登录或 token，也不会借用任何人的订阅额度。
- **侧边栏内建模型（需要 API key）**：在 `config.local.json` 设置 `llm`（见上文），就能直接在侧边栏对话。以后要接其他模型，在 `packages/server/src/llm/` 新增一个 provider 就行。

### 快速开始

```bash
pnpm install
pnpm init-config
pnpm build
pnpm server
```

接着在 `chrome://extensions` 打开开发者模式，选择“加载已解压的扩展”，指向 `packages/extension/dist`，然后在设置页贴上服务地址和 token。Meegle 的设置方式见 [docs/meegle.md](docs/meegle.md)。
