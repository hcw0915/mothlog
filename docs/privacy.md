# Privacy

[中文](#中文)

Mothlog has no backend of its own. The extension talks only to the Mothlog
server you run on your own machine (`127.0.0.1`). Nothing goes to the people
who make Mothlog.

## What it records

On every `http` / `https` page, while the extension is installed:

| What | Limits |
|---|---|
| Console errors and warnings, uncaught exceptions, files that failed to load | stacks up to 2,000 characters |
| Requests (`fetch` / `XMLHttpRequest`): method, URL, status, time taken, trace ids such as `x-request-id` | |
| The payload a request sent | first 2,000 characters; uploaded files by name only |
| The response body | first 4,000 characters, for failed and successful requests |
| Your clicks (a short description of the element) and page navigation | never what you type; nothing at all on password fields |

It keeps the last 1,000 events per tab, in that tab's memory. Closing or
reloading the tab drops them.

Before an event is stored, Mothlog masks sensitive query parameters and JSON
fields (`token`, `password`, `session`, `key`, …), `Authorization` and `Cookie`
values, JWTs, common API key formats, e-mail addresses, phone numbers, ID
numbers and card-like numbers. The server masks again. This is best effort:
read a report before you share it.

**Screenshots and recordings** are taken only when you press the button. They
show whatever is on screen, and masking does not apply to images or video.

## Where it goes

Recorded events leave the tab only when you use the side panel or Claude calls
a Mothlog tool. They go to your local server, and from there only where you
point them:

- **Claude** (Claude Code / Claude desktop over MCP), when it reads the page.
- **The model API you configured** (for example Anthropic), if you set an API
  key and chat in the side panel.
- **Your knowledge base**, which receives the search text you type.
- **Meegle / Feishu Project or GitHub**, when you press *Create issue*.

## What is saved on disk

- *Export* saves a folder to `Downloads/mothlog/`: the report, screenshots,
  the recording and the page snapshot.
- The server keeps a copy of every report it files under `data/reports/`, and
  exports made through Claude under `data/exports/`.
- Settings (server URL, token, language) are stored in Chrome's extension
  storage.

## Permissions it asks for

| Permission | Why |
|---|---|
| Read and change data on all websites | to record what pages do, on whatever site you are troubleshooting |
| Side panel | the Mothlog panel |
| Tabs, scripting | to know which page is open and to read it |
| Tab capture | screenshots and recordings |
| Downloads | to save exported reports |
| Storage | your settings |

---

## 中文

Mothlog 没有自己的后端。扩展只跟你在自己电脑上跑的 Mothlog 服务（`127.0.0.1`）通信，不会把任何东西传给 Mothlog 的开发者。

### 会记录什么

装着扩展时，在每个 `http` / `https` 页面上：

| 内容 | 限制 |
|---|---|
| Console 报错和警告、未捕获的异常、没加载成功的文件 | 堆栈最多 2,000 字 |
| 请求（`fetch` / `XMLHttpRequest`）：方法、网址、状态码、耗时、`x-request-id` 等追踪 ID | |
| 请求送出的参数 | 前 2,000 字；上传的文件只记文件名 |
| 响应内容 | 前 4,000 字，失败和成功的请求都记 |
| 你的点击（元素的简短描述）和页面跳转 | 不记你输入的文字；密码栏完全不记 |

每个分页只留最近 1,000 笔，存在那个分页的内存里，关掉或重新整理分页就没了。

存下之前，Mothlog 会遮掉敏感的网址参数和 JSON 字段（`token`、`password`、`session`、`key` 等）、`Authorization` 和 `Cookie`、JWT、常见的 API key、邮箱、手机号、身份证号和像卡号的数字，服务端会再遮一次。遮蔽是尽力而为，分享报告前请自己看一遍。

**截图和录影**只在你按下按钮时才会拍。画面上有什么就录到什么，图片和影片不会遮蔽。

### 会传到哪里

记下的内容只有在你使用侧边栏，或 Claude 调用 Mothlog 工具时，才会离开分页。它们先送到你本机的服务，再只送到你指定的地方：

- **Claude**（通过 MCP 的 Claude Code / Claude 桌面版）读取页面时。
- **你设置的模型 API**（例如 Anthropic），前提是你填了 API key 并在侧边栏对话。
- **你的知识库**，只收到你输入的搜索文字。
- **飞书项目或 GitHub**，在你按「建单」时。

### 会存在电脑上的东西

- 「导出」会在 `下载/mothlog/` 存一个文件夹：报告、截图、录影和页面原始资料。
- 服务会把每张建过的单在 `data/reports/` 留一份；通过 Claude 导出的报告存在 `data/exports/`。
- 设置（服务网址、token、语言）存在 Chrome 的扩展存储里。

### 要求的权限

| 权限 | 用途 |
|---|---|
| 读取和更改所有网站上的数据 | 不管你排查哪个网站，都要记下页面做了什么 |
| 侧边栏 | Mothlog 面板 |
| 分页、脚本 | 知道现在开着哪个页面、读取页面 |
| 分页截取 | 截图和录影 |
| 下载 | 存导出的报告 |
| 存储 | 你的设置 |
