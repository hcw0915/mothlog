# Mothlog

[GitHub](https://github.com/hcw0915/mothlog) · [Report a problem](https://github.com/hcw0915/mothlog/issues/new/choose)

A self-hosted Chrome side panel for triaging problems on live web pages.

While you look at a broken page you can, without leaving it:

- **Ask**: search your team's knowledge base (FAQs, runbooks, known issues), or
  chat with a model about the current page.
- **Report**: take screenshots, record the tab, get a prefilled report (steps,
  expected / actual, environment, evidence), then **export it as Markdown**:
  `report.md` + screenshots + `recording.webm` + the raw page snapshot, saved to
  `Downloads/mothlog/<date>_<title>/`. Optionally file it in
  **Meegle / Feishu Project** or **GitHub Issues**.

While the panel is open it records what the page does: console errors,
uncaught exceptions, every request (status, payload, response body, trace ids
such as `x-request-id`), your clicks and navigation. Responses that are HTTP 200
but carry an application error (`{"code": 10023, "msg": "…"}`) count as
failures, since DevTools shows those as successes. All of it goes into the
report, and Claude reads it over MCP (`get_page_snapshot`,
`get_request_details`), so to look at one endpoint, export the report or ask
Claude about it.

<p>
  <img src="docs/images/panel-ask.png" width="360" alt="Ask tab: connection check, knowledge base search, prompts for Claude Code">
  <img src="docs/images/panel-report.png" width="360" alt="Report tab: screenshots, recording, a prefilled report, export">
</p>

See [a sample report](examples/sample-report/report.md). Claude Code wrote it
through MCP from a test page.

Everything runs on your machine. The extension talks only to a small server on
`127.0.0.1` that holds all credentials. Nothing is published to a web store.

[中文说明](#中文说明)

## How it fits together

```
Chrome page ──(content script: console / fetch / XHR / errors / clicks)──┐
                                                                         ▼
Side panel (Ask · Report) ◀──bridge stream──▶ Mothlog server (127.0.0.1)
                                                          ├─ knowledge base adapter (your KB MCP | markdown | HTTP)
                                                          ├─ tracker adapters (Meegle | GitHub)
                                                          ├─ model provider (none | Claude API | …)
                                                          └─ MCP endpoint /mcp ◀── Claude Code / Claude desktop
```

There are two ways to get AI help, and you can use either or both:

| | MCP mode (default) | Side-panel model |
|---|---|---|
| Where you chat | Claude Code or Claude desktop | the side panel itself |
| Credentials needed in Mothlog | none | an API key (or `ant auth login`) |
| What the model can do | read the live page, take screenshots, search the knowledge base, draft and file issues (it asks you first) | answer about the page, draft issues |

In **MCP mode** you use Claude in Anthropic's own app with your own account, and
Claude reads the page you have open through the Mothlog tools.
Mothlog never handles Claude.ai logins or session tokens, and it does not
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
3. Click the Mothlog toolbar icon on any page to open the side panel.

No build tools for the extension? Each [release](https://github.com/hcw0915/mothlog/releases)
has it as a zip: unzip it and choose that folder in step 1. The server still
runs from this repo.

### Use it from Claude Code (no API key)

```bash
claude mcp add --transport http mothlog http://127.0.0.1:8787/mcp --header "Authorization: Bearer <token>"
```

Keep the side panel open on the page you are looking at, then ask Claude
something like "What's wrong with the page I have open? File a bug if it's ours."
Tools: `get_page_snapshot`, `get_request_details` (full request and response, for "the API says 200 but the page is wrong"), `get_screenshot`, `search_knowledge_base`,
`draft_issue`, `export_report` (writes `report.md` + screenshot to
`dataDir/exports/`), `create_issue`.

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

## Recording

**Start recording** records the inspected tab to WebM using Chrome's tab capture.
No picker appears and no macOS permission is needed. Chrome only allows this
after you invoke the extension on that page, so click the Mothlog toolbar icon
on the page (or press **Alt+Shift+P**) before you press Start recording. If tab
capture is not allowed, Mothlog falls back to the browser's screen-share
picker. On macOS that picker needs Screen Recording permission for Chrome.

Exported reports list the events that happened during the recording, with
offsets from its start, so you can line the video up with the requests and errors.

## Configuration

`config.local.json` is git-ignored. Any secret can be written as `"env:NAME"`
to read it from the environment instead of the file. See
[`config.example.json`](config.example.json) and [`examples/`](examples).

| Key | What it does |
|---|---|
| `server.port`, `server.token` | Where the server listens (always loopback) and the shared token. |
| `appInfo.meta` / `appInfo.globals` | `<meta name>` tags and `window` globals (dotted paths allowed) to record as app version / release. |
| `kb` | `{"type":"mcp","command":"…","args":[…]}` or `{"type":"mcp","url":"…"}` (your team's knowledge-base MCP server; Mothlog calls its search tool for the side panel and for Claude, see below), `{"type":"markdown","dir":"…"}` (BM25 over a folder of .md files, Chinese and English), `{"type":"http","url":"…"}`, or `{"type":"none"}`. |
| `llm` | `{"type":"none"}` (default) or `{"type":"anthropic", …}`. |
| `trackers.github` | `repo`, `token` (fine-grained PAT with Issues: write), `labels`. |
| `trackers.meegle` | See [docs/meegle.md](docs/meegle.md). |
| `dataDir` | Every filed report is archived here (draft, snapshot, screenshot). |

### MCP knowledge base

Mothlog acts as an MCP client of your knowledge-base server (stdio via
`command`/`args`/`env`/`cwd`, or Streamable HTTP via `url`/`headers`). It calls
`tool` (default: the first tool whose name contains `search`) with
`{ [queryArg]: query, [topKArg]: topK, ...extraArgs }` (`queryArg` defaults to
`query`). Results may be JSON (an array, or `{results|hits|items: [...]}` with
title/content/source/score-like fields) or plain text blocks (first line is the
title). `packages/server/src/kb-mcp-example.ts` is a minimal server to try it with.

### HTTP knowledge base contract

`POST <url>` with `{"query": "…", "topK": 5}`, answer
`{"results": [{"title": "…", "content": "…", "source": "…", "score": 0.8}]}`.

## Privacy and security

What Mothlog records, where it goes and why it needs each permission:
[docs/privacy.md](docs/privacy.md).


- The server binds to `127.0.0.1`, rejects non-loopback `Host` headers (DNS
  rebinding), rejects requests from web-page origins, and requires the token on
  every route except `/api/health`.
- The extension only accepts a loopback server URL.
- Before anything leaves the page, and again on the server, Mothlog redacts
  sensitive query parameters (`token`, `key`, `session`, …), `Authorization` / `Cookie`
  values, JWTs, common API key formats, e-mail addresses, mainland China mobile numbers,
  ID numbers and card-like digit runs.
  Redaction is best effort. Review reports before you file them.
- Requests are recorded with the payload they sent (first 2,000 characters) and
  the response body (first 4,000 characters). What you type is never recorded,
  and password fields not at all.
- Events stay in the tab's memory (the last 1,000). Nothing is sent anywhere
  until you ask (side panel action, or a Claude tool call).
- Recordings capture whatever is visible in the tab, and redaction does not
  apply to video. Check a recording before you share it.

## Development

```bash
pnpm test          # unit tests (vitest)
pnpm typecheck
pnpm --filter @mothlog/extension watch
CHROMIUM=/path/to/Chromium pnpm e2e   # real browser end-to-end run
```

The end-to-end run loads the built extension into Chromium and opens a test shop
page that produces a 502, an HTTP 200 with business code 10023, a console error,
an uncaught error and an XHR 404. It then checks the MCP tools and the side panel
UI (inspect, screenshots, recording, Markdown export to Downloads, filing an issue
against a fake GitHub API). `E2E_HOLD=1` keeps the browser and server running,
so you can point a real MCP client such as Claude Code at it.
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

## Feedback

Found a problem or have an idea? [Open an issue](https://github.com/hcw0915/mothlog/issues/new/choose).
The **Report a problem** link at the bottom of the side panel (and the settings
page) opens one with your Mothlog version, Chrome version and mode filled in.
Pasting the output of `pnpm check` helps a lot. Leave out tokens and internal
hostnames: issues are public.

## License

MIT

---

## 中文说明

Mothlog 是一个**自托管**的 Chrome 侧边栏，用来排查线上页面的问题。打开出问题的页面后，不用切换窗口就能：

- **提问**：搜索团队知识库（FAQ、运维手册、已知问题），或者跟模型讨论当前页面。
- **报告**：截图、录影，自动生成草稿（复现步骤、预期和实际结果、环境、证据），**一键导出 Markdown**：`report.md`、截图、`recording.webm` 和页面原始资料，存到 `下载/mothlog/<日期>_<标题>/`。报告里有一张「关键讯息」表，列出状态码、业务码和追踪 ID，还附上请求详情、错误堆栈，以及录影期间发生的事件。也可以选择建单到 Meegle / 飞书项目或 GitHub Issues。

<p>
  <img src="docs/images/panel-ask.png" width="360" alt="提问：连线检查、知识库搜索、贴给 Claude Code 的问法">
  <img src="docs/images/panel-report.png" width="360" alt="报告：截图、录影、自动写好的报告、导出">
</p>

范例：[Claude Code 通过 MCP 生成的报告](examples/sample-report/report.md)。

**页面纪录**：侧边栏开着时，会记下页面的 Console 报错、未捕获的异常、每个请求（状态码、请求参数、响应内容、`x-request-id` 等追踪 ID），以及你的点击和跳转。**HTTP 200 但业务码不为 0**（例如 `{"code":10023,"msg":"库存不足"}`）的请求也算失败，这类问题在 DevTools 里看起来是成功的。这些都会写进报告，Claude 也能通过 MCP（`get_page_snapshot`、`get_request_details`）读到。想看某个接口完整的请求和返回，导出报告，或直接问 Claude；接口回 200、页面却不对时，Claude 会比对接口实际回了什么、页面显示了什么。

**录影**：先在要录的页面上点一下工具栏的 Mothlog 图标（或按 **Alt+Shift+P**），再按「开始录影」。默认录「整个窗口」：上方是浏览器框和网址列，右边是跟影片同步的 DevTools 面板（Network / Console），错误会标红。用 `pnpm browser` 开的专用窗口不需要先点图标。这样会直接录那个分页，不会弹出选择器，也不需要 macOS 的屏幕录制权限。

所有东西都跑在你自己的电脑上：扩展只连 `127.0.0.1` 上的本机服务，所有密钥都放在服务端，不需要上架商店。会记录什么、传到哪里、为什么要那些权限，见[隐私说明](docs/privacy.md#中文)。

### 两种使用 AI 的方式

- **MCP 模式（默认，不需要 API key）**：在 Claude Code 或 Claude 桌面版里，用你自己的账号提问。Claude 会通过 Mothlog 的工具读取你当下打开的页面、截图、查知识库、导出 Markdown 报告（`export_report`），并且在你确认后帮你建单。Mothlog 不经手 Claude.ai 的登录或 token，也不会借用任何人的订阅额度。
- **侧边栏内建模型（需要 API key）**：在 `config.local.json` 设置 `llm`（见上文），就能直接在侧边栏对话。以后要接其他模型，在 `packages/server/src/llm/` 新增一个 provider 就行。

### 快速开始

```bash
pnpm install
pnpm init-config
pnpm build
pnpm server
```

接着在 `chrome://extensions` 打开开发者模式，选择“加载已解压的扩展”，指向 `packages/extension/dist`，然后在设置页贴上服务地址和 token。Meegle 的设置方式见 [docs/meegle.md](docs/meegle.md)。

不想自己构建扩展的话，每个 [Release](https://github.com/hcw0915/mothlog/releases) 都附了扩展的 zip，解压后加载那个文件夹就好；本机服务还是要从这个仓库启动。

## 连不上时

```bash
pnpm check
```

逐项检查：设定档、本机服务、token、侧边栏、MCP 端点、Claude Code 注册、Claude 最近一次调用。哪项坏了就给出修法。（不叫 `pnpm doctor`，因为那是 pnpm 内建命令。）

没填 API key（MCP 模式）时，提问页没有对话框：Claude 在 Claude Code 里回答，页面上列出可以直接复制的问法，另有一个搜知识库的框。在设定里填了 Anthropic API key，提问页才会变成和 Claude 的对话框。

### 知识库

知识库是团队整理好的问题和解法：FAQ、已知问题、处理手册。由架设 Mothlog 的人接一次，侧边栏的搜索框和 Claude（通过 MCP 的 `search_knowledge_base`）用的是同一份，一般使用者不用设置。

在 `config.local.json` 的 `kb` 里选一种：

1. **团队的知识库 MCP**（推荐）。Mothlog 当它的客户端：侧边栏搜索时，Mothlog 去调用那个 MCP 的搜索工具，把结果列出来；Claude 查知识库也走同一个。每个团队的知识库放在哪里（飞书、Confluence、Notion、内部服务）都没关系，只要有 MCP 就能接。

   本机启动（stdio）：

   ```json
   "kb": { "type": "mcp", "command": "pnpm", "args": ["dlx", "your-kb-mcp"], "env": { "KB_TOKEN": "env:KB_TOKEN" } }
   ```

   或连到已在运行的 MCP（Streamable HTTP）：

   ```json
   "kb": { "type": "mcp", "url": "http://127.0.0.1:9000/mcp", "headers": { "Authorization": "env:KB_TOKEN" } }
   ```

   其他选项：
   - `tool`：要调用的工具名。不填时用名字里有 `search` 的第一个工具。
   - `queryArg`：放搜索文字的参数名，默认 `query`。
   - `topKArg`：放结果数量的参数名（工具有这个参数才填）。
   - `extraArgs`：每次都带上的固定参数，例如 `{ "space": "support" }`。
   - `env` 和 `headers` 的值可以写成 `env:变量名`，token 就不用写进设置文件。

   工具返回的结果会尽量读懂：JSON 数组或 `{results: [...]}`（每项有 title / content / source / score 之类的字段），或者一段段文字（第一行当标题）。

   想先试一下：`packages/server/src/kb-mcp-example.ts` 是一个最小的知识库 MCP，搜索一个 Markdown 文件夹，也可以当成自己写的范本：

   ```json
   "kb": { "type": "mcp", "command": "node", "args": ["--import", "tsx", "src/kb-mcp-example.ts", "../../examples/kb"], "cwd": "packages/server", "topKArg": "limit" }
   ```

2. **Markdown 文件夹**（没有 MCP 时最简单）。每个 `##` 标题算一条，标题里写上接口路径、错误码或画面上的提示文字，最容易搜到。范例见 `examples/kb/known-issues.md`。

   ```json
   "kb": { "type": "markdown", "dir": "/path/to/team-kb" }
   ```

3. **HTTP 搜索服务**。接口格式见上面的 *HTTP knowledge base contract*。

改完重启服务（`pnpm server`），再跑 `pnpm check` 确认。

## 回报问题

遇到问题或有想法，到 [GitHub 开 issue](https://github.com/hcw0915/mothlog/issues/new/choose)。侧边栏和设置页最下面的「回报问题」会直接打开新 issue，并帮你填好 Mothlog 版本、Chrome 版本和使用模式。附上 `pnpm check` 的结果会很有帮助。issue 是公开的，别贴 token 或内部网址。
