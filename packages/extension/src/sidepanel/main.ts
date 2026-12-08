import { formatBytes, formatSnapshot, type BridgeRequest, type ChatMessage, type IssueDraft, type KbHit, type PageEvent, type PageSnapshot, type Screenshot } from "@mothlog/shared";
import { Api, type ServerInfo } from "../api";
import { renderMarkdown } from "../md";
import { initLang, isLang, lang, LANGS, setLang, t } from "../i18n";
import { activeTab, takeScreenshot, takeSnapshot } from "../page";
import { Recorder, type Recording } from "../recorder";
import { composeWithDevtools } from "../devtools-overlay";
import { buildRows, type Filter, type Labels, type Row } from "../inspect";
import { buildExport, exportToDownloads } from "../exporter";
import { loadSettings } from "../settings";
import { renderAbout, version } from "../links";
import { compareVersions } from "../version";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const text = (id: string, v: string) => ($(id).textContent = v);

let api: Api | null = null;
let info: ServerInfo | null = null;
const history: ChatMessage[] = [];
let chatAbort: AbortController | null = null;
let lastSnapshot: PageSnapshot | null = null;
const shots: Screenshot[] = [];
let recording: Recording | undefined;
const recorder = new Recorder();
let recTimer: ReturnType<typeof setInterval> | undefined;

// ---------- static labels ----------
function labels() {
  text("tab-ask", t("tabAsk"));
  text("tab-inspect", t("tabInspect"));
  text("tab-report", t("tabReport"));
  text("setup-text", t("notConfigured"));
  text("setup-open", t("openOptions"));
  $<HTMLTextAreaElement>("ask-input").placeholder = t("askPlaceholder");
  text("ask-send", t("send"));
  text("g-title", t("gTitle"));
  text("g-text", t("gText"));
  text("k-title", t("kTitle"));
  text("k-why", t("kWhy"));
  text("flow-title", t("flowTitle"));
  text("faq-title", t("faqTitle"));
  for (const [id, q, ans] of [["kb", "qKb", "aKb"], ["kinds", "qKinds", "aKinds"], ["export", "qExport", "aExport"], ["auto", "qAuto", "aAuto"]] as const) {
    text(`q-${id}`, t(q));
    text(`a-${id}`, t(ans));
  }
  text("g-key-open", t("openOptions"));
  renderAbout($("about"), { github: t("aboutGithub"), report: t("reportBug") }, info ? (info.llm ? "model" : "MCP") : "unknown");
  $<HTMLInputElement>("kb-input").placeholder = t("kbPh");
  const noKb = info?.kb === "none";
  text("kb-hint", noKb ? t("kbNone") : "");
  $("kb-hint").hidden = !noKb;
  $<HTMLInputElement>("kb-input").disabled = noKb;
  $<HTMLButtonElement>("kb-send").disabled = noKb;
  text("kb-send", t("search"));
  renderPrompts();
  renderFlow();
  text("ask-page-label", t("attachPage"));
  text("ask-shot-label", t("attachShot"));
  text("ask-hint-text", `${t("kbOnlyHint")} ${t("newSession")}`);
  text("conn-test", t("connTest"));
  text("mcp-copy", t("copy"));
  text("inspect-refresh", t("refresh"));
  text("inspect-copy", t("copyLog"));
  text("f-problems", t("fProblems"));
  text("f-network", t("fNetwork"));
  text("f-console", t("fConsole"));
  text("f-all", t("fAll"));
  text("h-step1", t("step1"));
  text("l-notes", t("notes"));
  $<HTMLTextAreaElement>("r-notes").placeholder = t("notesPh");
  $<HTMLTextAreaElement>("r-expected").placeholder = t("expectedPh");
  text("m-hint", t("mHint"));
  text("h-step3", t("step3"));
  text("r-form-hint", t("formHint"));
  text("r-auto", t("autoFilled"));
  text("r-auto-hint", t("autoHint"));
  text("t-steps", t("stepsHint"));
  text("t-actual", t("actualHint"));
  text("t-evidence", t("evidenceHint"));
  text("t-environment", t("envHint"));
  text("o-critical", t("sevCritical"));
  text("o-major", t("sevMajor"));
  text("o-minor", t("sevMinor"));
  text("o-trivial", t("sevTrivial"));
  text("o-other", t("sevOther"));
  text("r-draft-ai", t("makeDraftAi"));
  for (const k of ["title", "summary", "steps", "expected", "actual", "severity", "environment", "evidence", "tracker"] as const) text(`l-${k}`, t(k));
  text("h-media", t("media"));
  text("m-shot", t("shot"));
  text("m-rec", t("recStart"));
  text("r-export", t("exportMd"));
  text("r-copy", t("copyMd"));
  text("r-create", t("create"));
}

// ---------- tabs ----------
function selectTab(name: string) {
  for (const b of document.querySelectorAll<HTMLButtonElement>(".tabs button")) b.setAttribute("aria-selected", String(b.dataset.tab === name));
  for (const p of ["ask", "inspect", "report"]) $(`pane-${p}`).hidden = p !== name;
  if (name === "inspect") void refreshInspect();
  // step 3 is always a fresh draft of what the page shows now; nothing to press
  if (name === "report") void makeDraft(false);
}

// ---------- connection ----------
function setStatus(ok: boolean, msg: string) {
  const el = $("status");
  el.className = `status ${ok ? "ok" : "bad"}`;
  el.title = msg;
}

async function connect() {
  const settings = await loadSettings();
  if (!settings.token) {
    $("setup").hidden = false;
    setStatus(false, t("notConfigured"));
    return;
  }
  try {
    api = new Api(settings);
    info = await api.info();
    $("setup").hidden = true;
    setStatus(true, `${t("serverOk")} · ${t("claudeLinked")}`);
    applyInfo();
    void runBridge();
    // info above was read before this panel's bridge opened; read it again once it has
    setTimeout(() => void testConnection(), 800);
  } catch (e) {
    api = null;
    $("setup").hidden = false;
    text("setup-text", `${t("serverDown")}: ${(e as Error).message}`);
    setStatus(false, t("serverDown"));
    setTimeout(connect, 5000);
  }
}

function applyInfo() {
  if (!info || !api) return;
  const hasModel = !!info.llm;
  // without a key the panel cannot ask Claude: show how to ask it in Claude Code instead of a chat box
  $("ask-hint").hidden = hasModel;
  $("mcp-mode").hidden = hasModel;
  $("pane-ask").classList.toggle("chat-mode", hasModel);
  labels(); // the knowledge base hint depends on info
  $("chat").hidden = !hasModel;
  $("ask-form").hidden = !hasModel;
  $("r-draft-ai").hidden = !hasModel;
  for (const el of document.querySelectorAll<HTMLElement>(".model-only")) el.hidden = !hasModel;
  const s = api.settings;
  // the token stays out of screenshots and recordings; Copy puts the real one on the clipboard
  $("mcp-cmd").replaceChildren(...highlightShell(mcpCommand(s.serverUrl, `${s.token.slice(0, 4)}••••••••`)));
  renderConn();
  renderVersionWarn();
  const sel = $<HTMLSelectElement>("r-tracker");
  sel.replaceChildren(...info.trackers.map((tr) => new Option(tr.label, tr.id)));
  $("r-tracker-row").hidden = info.trackers.length === 0;
}

/** The extension and the server are updated separately; say which one is behind. */
function renderVersionWarn() {
  const el = $("version-warn");
  const ext = version();
  const srv = info?.version;
  const cmp = srv ? compareVersions(ext, srv) : 1;
  el.hidden = cmp === 0;
  if (cmp !== 0) el.textContent = t(cmp > 0 ? "verServerOld" : "verExtOld", { ext, srv: srv ? ` v${srv}` : t("verUnknown") });
}

const mcpCommand = (url: string, token: string) => `claude mcp add --scope user --transport http mothlog ${url}/mcp --header "Authorization: Bearer ${token}"`;

function ago(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return t("agoS", { n: String(s) });
  if (s < 3600) return t("agoM", { n: String(Math.round(s / 60)) });
  return t("agoH", { n: String(Math.round(s / 3600)) });
}

/** The three links that have to work for Claude to see this page. */
/** Colours a shell command: the program and subcommands, --flags, URLs, "quoted values". */
function highlightShell(cmd: string): Node[] {
  let words = 0;
  return (cmd.match(/"[^"]*"|\s+|\S+/g) ?? []).map((tok) => {
    if (/^\s+$/.test(tok)) return document.createTextNode(tok);
    const cls = tok.startsWith('"') ? "s" : tok.startsWith("--") ? "f" : /^https?:\/\//.test(tok) ? "u" : words < 3 ? "k" : "v";
    if (!tok.startsWith("--") && !tok.startsWith('"')) words++;
    return el("span", cls, tok);
  });
}

function renderConn(serverOk = true) {
  const m = info?.mcp;
  const linked = !!m?.lastAt;
  const checks: Array<[boolean, string, string]> = [
    [serverOk, t("connServer"), api?.settings.serverUrl ?? ""],
    [serverOk && !!info?.browserConnected, t("connBridge"), ""],
    [linked, t("connMcp"), linked ? t("connMcpSeen", { ago: ago(Date.now() - m!.lastAt!), client: m!.client ?? "MCP", tool: m!.lastTool ? ` · ${m!.lastTool}` : "" }) : t("connMcpNever")],
  ];
  $("conn-checks").replaceChildren(
    ...checks.map(([ok, label, note]) => {
      const li = document.createElement("li");
      li.className = ok ? "ok" : "bad";
      li.append(Object.assign(document.createElement("span"), { className: "mark", textContent: ok ? "✓" : "✗" }), document.createTextNode(` ${label}`));
      if (note) li.append(Object.assign(document.createElement("span"), { className: "muted", textContent: ` — ${note}` }));
      return li;
    }),
  );
  renderFlow();
  const bridged = serverOk && !!info?.browserConnected;
  text("ask-hint-title", !bridged ? t("sNotRecording") : linked ? t("hintLinked", { ago: ago(Date.now() - m!.lastAt!) }) : t("hintNotLinked"));
  // the add command is always here: for another computer, or to add it again
  text("ask-hint-text", linked ? t("mcpAgain") : `${t("kbOnlyHint")} ${t("newSession")}`);
  const d = $<HTMLDetailsElement>("ask-hint");
  if (!d.dataset.touched) d.open = !linked;
}

async function testConnection() {
  if (!api) return;
  const btn = $<HTMLButtonElement>("conn-test");
  btn.disabled = true;
  try {
    info = await api.info();
    renderConn(true);
  } catch {
    renderConn(false);
  } finally {
    btn.disabled = false;
    text("conn-meta", t("connChecked", { time: new Date().toLocaleTimeString([], { hour12: false }) }));
  }
}

/** Keeps the bridge stream open so the server (and Claude over MCP) can read this page. */
async function runBridge() {
  let delay = 1000;
  for (;;) {
    if (!api) return;
    const abort = new AbortController();
    try {
      await api.openBridge((data) => void handleBridge(JSON.parse(data) as BridgeRequest), abort.signal);
      delay = 1000;
    } catch {
      setStatus(false, t("serverDown"));
    }
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 2, 30_000);
    try {
      info = await api.info();
      setStatus(true, `${t("serverOk")} · ${t("claudeLinked")}`);
    } catch {
      /* keep retrying */
    }
  }
}

async function handleBridge(req: BridgeRequest) {
  if (!api || !info) return;
  try {
    if (req.type === "snapshot") {
      const snapshot = await takeSnapshot(info.appInfo);
      lastSnapshot = snapshot;
      await api.bridgeReply({ id: req.id, ok: true, snapshot });
    } else if (req.type === "screenshot") {
      await api.bridgeReply({ id: req.id, ok: true, screenshot: await takeScreenshot() });
    } else {
      await api.bridgeReply({ id: req.id, ok: true, pong: true });
    }
  } catch (e) {
    await api.bridgeReply({ id: req.id, ok: false, error: (e as Error).message }).catch(() => undefined);
  }
}

async function showActivePage() {
  try {
    const tab = await activeTab();
    text("page", tab.title || tab.url || "");
    $("page").title = tab.url ?? "";
  } catch {
    text("page", "");
  }
}

// ---------- ask ----------
function addMessage(role: "user" | "assistant" | "error", content = ""): HTMLDivElement {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  if (role === "assistant") div.innerHTML = renderMarkdown(content);
  else div.textContent = content;
  $("chat").append(div);
  div.scrollIntoView({ block: "end" });
  return div;
}

function addKb(hits: KbHit[], into: HTMLElement = $("chat")) {
  const box = document.createElement("div");
  box.className = "kb";
  const h = document.createElement("h4");
  h.textContent = t("kbHits");
  box.append(h);
  if (!hits.length) {
    const p = document.createElement("div");
    p.className = "muted";
    p.textContent = t("noHits");
    box.append(p);
  }
  for (const hit of hits) {
    const d = document.createElement("details");
    const s = document.createElement("summary");
    s.textContent = hit.title;
    const src = document.createElement("div");
    src.className = "src";
    src.textContent = hit.source ?? "";
    const body = document.createElement("div");
    body.className = "body";
    body.textContent = hit.content;
    d.append(s, src, body);
    box.append(d);
  }
  into.append(box);
  box.scrollIntoView({ block: "end" });
}

/** The Ask tab's diagram of how MCP mode works, with live state on the steps that can fail. */
function renderFlow() {
  const steps: Array<{ place: "chrome" | "cc" | "auto"; title: string; you?: boolean }> = [
    { place: "chrome", title: t("f1T") },
    { place: "cc", title: t("f2T"), you: true },
    { place: "auto", title: t("f3T") },
    { place: "cc", title: t("f4T") },
  ];
  const placeLabel = { chrome: t("pChrome"), cc: t("pCc"), auto: t("pAuto") };
  $("flow").replaceChildren(
    ...steps.map((st, i) => {
      const li = document.createElement("li");
      if (st.you) li.className = "you";
      const head = Object.assign(document.createElement("div"), { className: "head" });
      head.append(
        Object.assign(document.createElement("span"), { className: "t", textContent: st.title }),
        Object.assign(document.createElement("span"), { className: `place ${st.place}`, textContent: placeLabel[st.place] }),
      );
      li.append(Object.assign(document.createElement("span"), { className: "num", textContent: String(i + 1) }), head);
      return li;
    }),
  );
}

function renderPrompts() {
  const short = (p: string) => p.replace(/^用 Mothlog\s*/, "").replace(/^Use Mothlog to\s*(\w)/, (_, c: string) => c.toUpperCase());
  $("g-prompts").replaceChildren(
    ...(["gP1", "gP2", "gP3"] as const).map((k) => {
      const li = Object.assign(document.createElement("li"), { tabIndex: 0, title: t(k) });
      li.setAttribute("role", "button");
      const mark = Object.assign(document.createElement("span"), { className: "copy-mark", textContent: t("copy") });
      const copy = () =>
        void navigator.clipboard.writeText(t(k)).then(() => {
          mark.textContent = t("copied");
          li.classList.add("done");
          setTimeout(() => {
            mark.textContent = t("copy");
            li.classList.remove("done");
          }, 1500);
        });
      li.addEventListener("click", copy);
      li.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          copy();
        }
      });
      li.append(Object.assign(document.createElement("span"), { className: "p", textContent: short(t(k)) }), mark);
      return li;
    }),
  );
}

async function searchKb(q: string) {
  if (!api) return;
  const out = $("kb-results");
  try {
    out.replaceChildren();
    addKb(await api.searchKb(q), out);
  } catch (e) {
    out.textContent = (e as Error).message;
  }
}

async function ask(question: string) {
  if (!api || !info) return;
  addMessage("user", question);
  if (!info.llm) return; // no chat box without a model (see applyInfo)
  history.push({ role: "user", content: question });
  const withPage = $<HTMLInputElement>("ask-page").checked;
  const withShot = $<HTMLInputElement>("ask-shot").checked;
  const send = $<HTMLButtonElement>("ask-send");
  chatAbort = new AbortController();
  send.textContent = t("stop");
  const out = addMessage("assistant", t("working"));
  let answer = "";
  try {
    const snapshot = withPage ? await takeSnapshot(info.appInfo).catch(() => undefined) : undefined;
    if (snapshot) lastSnapshot = snapshot;
    const screenshot = withShot ? await takeScreenshot().catch(() => undefined) : undefined;
    for await (const ev of api.chat({ messages: history, snapshot, screenshot }, chatAbort.signal)) {
      if (ev.type === "kb") {
        out.remove();
        addKb(ev.hits);
        $("chat").append(out);
      } else {
        answer += ev.text;
        out.innerHTML = renderMarkdown(answer);
        out.scrollIntoView({ block: "end" });
      }
    }
    history.push({ role: "assistant", content: answer });
  } catch (e) {
    if (!chatAbort.signal.aborted) {
      out.remove();
      addMessage("error", (e as Error).message);
      history.pop();
    } else if (answer) {
      history.push({ role: "assistant", content: answer });
    } else {
      history.pop();
    }
  } finally {
    chatAbort = null;
    send.textContent = t("send");
  }
}

// ---------- inspect ----------
let inspectFilter: Filter = "problems";

const labelsFor = (): Labels => ({
  failed: t("lFailed"), status: t("lStatus"), duration: t("lDuration"), bizCode: t("lBizCode"), error: t("lError"),
  rejection: t("lRejection"), source: t("lSource"), warn: t("lWarn"), click: t("lClick"), nav: t("lNav"),
});

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour12: false });

function pretty(s: string): string {
  try {
    return JSON.stringify(JSON.parse(s), null, 2);
  } catch {
    return s;
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, txt?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (txt !== undefined) n.textContent = txt;
  return n;
}

/** What a failure means, in words a non-engineer can read; the method and path go underneath. */
function plainOf(r: Row): string {
  if (r.resource) return t("pResource");
  if (r.status === undefined || r.category === "request") return "";
  if (r.category === "biz") return r.bizMessage ? `${t("pBiz")}：${r.bizMessage}` : t("pBiz");
  const st = r.status;
  if (st === 0) return t("pNoConn");
  if (st >= 500) return t("pServer");
  if (st === 404) return t("pNotFound");
  if (st === 401 || st === 403) return t("pAuth");
  if (st === 413) return t("pTooLarge");
  return t("pRejected");
}

function rowNode(r: Row): HTMLLIElement {
  const li = el("li", `item ${r.severity ? `sev-${r.severity}` : ""} cat-${r.category}`);
  const expandable = r.details.length > 0 || !!r.code || !!r.sent;
  const head = el("div", "head");
  const plain = plainOf(r);
  head.append(el("span", "time", clock(r.first)), el("span", "badge", r.badge), el("span", plain ? "title plain" : "title", plain || r.title));
  if (r.count > 1) {
    const c = el("span", "count", t("nTimes", { n: String(r.count) }));
    c.title = t("nTimesTip", { n: String(r.count) });
    head.append(c);
  }
  // the technical line sits under the text, in the same column
  // the business message is already in the plain title; don't say it twice
  const rest = r.sub.split(" · ").filter((x) => x && x !== r.bizMessage).join(" · ");
  const sub = r.resource ? "" : plain ? [r.title, rest].filter(Boolean).join(" · ") : r.sub;
  if (sub) head.append(el("span", "sub", sub));
  const top = el("div", "main");
  top.append(head);
  if (!expandable) {
    li.append(top);
    return li;
  }
  const d = el("details");
  const sum = el("summary");
  sum.append(top);
  d.append(sum);
  const body = el("div", "detail");
  if (r.details.length) {
    const dl = el("dl");
    for (const [k, v] of r.details) dl.append(el("dt", "", k), el("dd", "", v));
    body.append(dl);
  }
  if (r.count > 1) body.append(el("div", "muted", `${t("nTimes", { n: String(r.count) })} · ${clock(r.first)} – ${clock(r.last)}`));
  if (r.sent) body.append(el("div", "label", t("lSent")), el("pre", "code", pretty(r.sent)));
  if (r.code) {
    if (r.codeKind) body.append(el("div", "label", r.codeKind === "response" ? t("lResponse") : t("lStack")));
    body.append(el("pre", "code", pretty(r.code)));
  }
  d.append(body);
  li.append(d);
  return li;
}

function renderInspect(s: PageSnapshot) {
  const L = labelsFor();
  for (const [f, key] of [["problems", "fProblems"], ["network", "fNetwork"], ["console", "fConsole"], ["all", "fAll"]] as const) {
    const n = buildRows(s.events, f, L).length;
    const b = $(`f-${f}`);
    b.replaceChildren(document.createTextNode(t(key)), el("span", f === "problems" && n ? "n bad" : "n", String(n)));
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>("#i-filter button")) b.setAttribute("aria-selected", String(b.dataset.f === inspectFilter));
  const rows = buildRows(s.events, inspectFilter, labelsFor());
  const ul = $("events");
  if (!rows.length) {
    ul.replaceChildren(el("li", "empty muted", inspectFilter === "problems" ? t("noProblems") : t("nothing")));
    return;
  }
  ul.replaceChildren(...rows.map(rowNode));
}

async function refreshInspect() {
  if (!info) return;
  try {
    const s = await takeSnapshot(info.appInfo);
    lastSnapshot = s;
    text("inspect-meta", `${t("nEvents", { n: String(s.events.length) })} · ${t("updatedAt", { time: clock(s.capturedAt) })}`);
    renderInspect(s);
  } catch (e) {
    text("inspect-meta", (e as Error).message);
  }
}

// ---------- report ----------
const lines = (id: string) => $<HTMLTextAreaElement>(id).value.split("\n").map((l) => l.trim()).filter(Boolean);

// what the person changed by hand survives a re-draft
const edited = new Set<string>();
for (const id of ["r-title", "r-severity", "r-summary", "r-steps", "r-actual", "r-evidence", "r-environment"]) {
  $(id).addEventListener("input", () => edited.add(id));
  $(id).addEventListener("change", () => edited.add(id));
}
const put = (id: string, v: string) => {
  if (!edited.has(id)) ($(id) as HTMLInputElement).value = v;
};

function fillDraft(d: IssueDraft) {
  put("r-title", d.title);
  put("r-summary", d.summary);
  put("r-steps", d.steps.join("\n"));
  // "expected" is asked up top in the user's own words; keep theirs unless the model wrote one
  if (d.expected) $<HTMLTextAreaElement>("r-expected").value = d.expected;
  text("r-form-hint", t("formHint"));
  put("r-actual", d.actual);
  put("r-severity", d.severity);
  put("r-environment", d.environment.join("\n"));
  put("r-evidence", d.evidence.join("\n"));
}

function readDraft(): IssueDraft {
  return {
    title: $<HTMLInputElement>("r-title").value.trim(),
    summary: $<HTMLTextAreaElement>("r-summary").value.trim(),
    steps: lines("r-steps"),
    expected: $<HTMLTextAreaElement>("r-expected").value.trim(),
    actual: $<HTMLTextAreaElement>("r-actual").value.trim(),
    severity: $<HTMLSelectElement>("r-severity").value as IssueDraft["severity"],
    environment: lines("r-environment"),
    evidence: lines("r-evidence"),
  };
}

// ---------- screenshots & recording ----------
const fmtDur = (ms: number) => {
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
};

function renderGallery() {
  const g = $("m-gallery");
  g.replaceChildren(
    ...shots.map((sh, i) => {
      const fig = document.createElement("figure");
      const img = document.createElement("img");
      img.src = sh.dataUrl;
      img.alt = `${t("shot")} ${i + 1}`;
      const cap = document.createElement("figcaption");
      cap.textContent = `${i + 1} · ${new Date(sh.capturedAt).toLocaleTimeString()}`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.title = "remove";
      del.addEventListener("click", () => {
        shots.splice(i, 1);
        renderGallery();
      });
      fig.append(img, cap, del);
      return fig;
    }),
  );
}

async function addScreenshot() {
  try {
    shots.push(await takeScreenshot());
    renderGallery();
  } catch (e) {
    text("m-status", (e as Error).message);
  }
}

function showRecording() {
  const box = $("m-recording");
  box.hidden = !recording;
  const video = $<HTMLVideoElement>("m-video");
  if (video.src) URL.revokeObjectURL(video.src);
  if (!recording) {
    video.removeAttribute("src");
    return;
  }
  video.src = URL.createObjectURL(recording.blob);
  text("m-rec-meta", t("recSaved", { dur: fmtDur(recording.endedAt - recording.startedAt), size: formatBytes(recording.blob.size) }));
}

function recUi(on: boolean) {
  const b = $<HTMLButtonElement>("m-rec");
  b.classList.toggle("rec-on", on);
  b.textContent = on ? `${t("recStop")} ${fmtDur(recorder.elapsedMs)}` : t("recStart");
  clearInterval(recTimer);
  if (on) recTimer = setInterval(() => (b.textContent = `${t("recStop")} ${fmtDur(recorder.elapsedMs)}`), 500);
}

recorder.onEnded = (r) => {
  recording = r;
  recUi(false);
  text("m-status", "");
  showRecording();
};

async function toggleRecording() {
  if (recorder.recording) {
    await recorder.stop();
    return;
  }
  try {
    const tab = await activeTab();
    text("m-status", t("recPicker"));
    // opened as a tab (?tab=<id>) the page can host the picker; the real side panel cannot
    // always the whole window: the address bar and DevTools pane are what engineers need
    const full = true;
    const via = await recorder.start(
      tab.id!,
      new URLSearchParams(location.search).has("tab"),
      full
        ? (source, startedAt) =>
            composeWithDevtools(source, {
              startedAt,
              getPage: async () => {
                const [s, t] = await Promise.all([takeSnapshot(info?.appInfo ?? { meta: [], globals: [] }), chrome.tabs.get(tab.id!)]);
                return { events: s.events, url: t.url ?? s.url, title: t.title ?? s.title, width: t.width, height: t.height };
              },
            })
        : undefined,
    );
    text("m-status", t("recVia", { via: via === "tab" ? tab.title ?? "tab" : "picker" }));
    recUi(true);
  } catch (e) {
    const msg = (e as Error).message;
    text("m-status", msg === "NOT_INVOKED" ? t("recNeedInvoke") : msg);
    recUi(false);
  }
}

// ---------- report ----------
async function freshSnapshot(): Promise<PageSnapshot | undefined> {
  if (!info) return lastSnapshot ?? undefined;
  try {
    lastSnapshot = await takeSnapshot(info.appInfo);
  } catch {
    /* keep the last one */
  }
  return lastSnapshot ?? undefined;
}

let autoShotTaken = false;
async function makeDraft(useModel: boolean) {
  if (!api) return;
  const status = $("r-draft-status");
  status.textContent = t("working");
  try {
    await freshSnapshot();
    // one screenshot the first time, so the report has a picture; not again if they removed it
    if (!autoShotTaken && !shots.length) {
      autoShotTaken = true;
      await addScreenshot();
    }
    const { draft } = await api.draft({
      snapshot: lastSnapshot ?? undefined,
      screenshot: useModel ? shots[0] : undefined,
      notes: $<HTMLTextAreaElement>("r-notes").value,
      conversation: history.length ? history : undefined,
      useModel,
      lang: lang(),
    });
    fillDraft(draft);
    status.textContent = "";
  } catch (e) {
    status.textContent = (e as Error).message;
  }
}

function showResult(ok: boolean, ...nodes: Array<string | Node>) {
  const result = $("r-result");
  result.hidden = false;
  result.className = ok ? "result" : "result bad";
  result.replaceChildren(
    ...nodes.map((n) => {
      if (typeof n !== "string") return n;
      const d = document.createElement("div");
      d.textContent = n;
      return d;
    }),
  );
}

async function exportReport() {
  const draft = readDraft();
  if (!draft.title) {
    showResult(false, t("needTitle"));
    return;
  }
  if (recorder.recording) await recorder.stop();
  const btn = $<HTMLButtonElement>("r-export");
  btn.disabled = true;
  showResult(true, t("working"));
  try {
    const snapshot = await freshSnapshot();
    const out = await exportToDownloads({ draft, snapshot, screenshots: shots, recording });
    showResult(true, t("exported", { folder: out.folder }), out.files.join(" · "));
  } catch (e) {
    showResult(false, (e as Error).message);
  } finally {
    btn.disabled = false;
  }
}

async function copyMarkdown() {
  const draft = readDraft();
  const snapshot = await freshSnapshot();
  const { markdown } = buildExport({ draft, snapshot, screenshots: shots, recording });
  await navigator.clipboard.writeText(markdown);
  text("r-copy", t("copied"));
  setTimeout(() => text("r-copy", t("copyMd")), 1500);
}

async function createIssue() {
  if (!api || !info) return;
  const sel = $<HTMLSelectElement>("r-tracker");
  const tracker = info.trackers.find((x) => x.id === sel.value);
  if (!tracker) return;
  if (!confirm(t("confirmCreate", { tracker: tracker.label }))) return;
  const btn = $<HTMLButtonElement>("r-create");
  btn.disabled = true;
  showResult(true, t("working"));
  try {
    const created = await api.create({ tracker: tracker.id, draft: readDraft(), snapshot: (await freshSnapshot()) ?? undefined, screenshot: shots[0] });
    const nodes: Array<string | Node> = [`${t("created")}: ${tracker.label} #${created.id}`];
    if (created.url) {
      const a = document.createElement("a");
      a.href = created.url;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = created.url;
      nodes.push(a);
    }
    showResult(true, ...nodes, ...created.warnings);
  } catch (e) {
    showResult(false, (e as Error).message);
  } finally {
    btn.disabled = false;
  }
}

// ---------- wiring ----------
function fillLangPicker() {
  const sel = $<HTMLSelectElement>("lang-select");
  sel.replaceChildren(...LANGS.map(([v, name]) => Object.assign(document.createElement("option"), { value: v, textContent: name })));
  sel.value = lang();
}
/** Re-label everything after a language change, without losing what is on screen. */
function relabel() {
  labels();
  fillLangPicker();
  if (lastSnapshot) renderInspect(lastSnapshot);
  showRecording();
  if (info) applyInfo();
}
$("lang-select").addEventListener("change", (ev) => {
  const v = (ev.target as HTMLSelectElement).value;
  if (isLang(v))
    void setLang(v).then(() => {
      relabel();
      if (!$("pane-report").hidden) void makeDraft(false);
    });
});
labels();
for (const b of document.querySelectorAll<HTMLButtonElement>(".tabs button")) b.addEventListener("click", () => selectTab(b.dataset.tab!));
$("setup-open").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("g-key-open").addEventListener("click", () => chrome.runtime.openOptionsPage());
$("conn-test").addEventListener("click", () => void testConnection());
$("ask-hint").addEventListener("toggle", (ev) => {
  if ((ev as ToggleEvent).isTrusted) $("ask-hint").dataset.touched = "1";
});
// keep the check current: it turns green as soon as Claude calls in
setInterval(() => {
  if (api && !document.hidden && !$("ask-hint").hidden) void testConnection();
}, 10_000);
$("mcp-copy").addEventListener("click", async () => {
  if (!api) return;
  await navigator.clipboard.writeText(mcpCommand(api.settings.serverUrl, api.settings.token));
  text("mcp-copy", t("copied"));
  setTimeout(() => text("mcp-copy", t("copy")), 1500);
});
$("ask-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (chatAbort) return chatAbort.abort();
  const input = $<HTMLTextAreaElement>("ask-input");
  const q = input.value.trim();
  if (!q) return;
  input.value = "";
  void ask(q);
});
$("kb-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const q = $<HTMLInputElement>("kb-input").value.trim();
  if (q) void searchKb(q);
});
$("ask-input").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    $<HTMLFormElement>("ask-form").requestSubmit();
  }
});
$("inspect-refresh").addEventListener("click", () => void refreshInspect());
$("i-filter").addEventListener("click", (ev) => {
  const f = (ev.target as HTMLElement).closest<HTMLButtonElement>("button")?.dataset.f as Filter | undefined;
  if (!f) return;
  inspectFilter = f;
  if (lastSnapshot) renderInspect(lastSnapshot);
});
$("inspect-copy").addEventListener("click", async () => {
  if (!lastSnapshot) await refreshInspect();
  if (lastSnapshot) await navigator.clipboard.writeText(formatSnapshot(lastSnapshot));
  text("inspect-copy", t("copied"));
  setTimeout(() => text("inspect-copy", t("copyLog")), 1500);
});
// coming back to the panel after doing something on the page: bring the report up to date
window.addEventListener("focus", () => {
  if (!$("pane-report").hidden) void makeDraft(false);
});
// the title follows what they write in step 1, as they write it
let notesTimer: ReturnType<typeof setTimeout> | undefined;
$("r-notes").addEventListener("input", () => {
  clearTimeout(notesTimer);
  notesTimer = setTimeout(() => void makeDraft(false), 700);
});
$("r-draft-ai").addEventListener("click", () => void makeDraft(true));
$("m-shot").addEventListener("click", () => void addScreenshot());
$("m-rec").addEventListener("click", () => void toggleRecording());
$("m-rec-del").addEventListener("click", () => {
  recording = undefined;
  showRecording();
});
$("r-export").addEventListener("click", () => void exportReport());
$("r-copy").addEventListener("click", () => void copyMarkdown());
$("r-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  void createIssue();
});
chrome.tabs.onActivated.addListener(() => void showActivePage());
chrome.tabs.onUpdated.addListener((_id, change) => {
  if (change.title || change.url) void showActivePage();
});
chrome.storage.onChanged.addListener((changes) => {
  if (changes.lang) {
    const v = changes.lang.newValue;
    if (isLang(v) && v !== lang()) void initLang().then(relabel);
    if (Object.keys(changes).length === 1) return;
  }
  void connect();
});
void initLang().then(relabel);
void showActivePage();
void connect();

// ---------- folding boxes open and close with a short height animation ----------
const still = matchMedia("(prefers-reduced-motion: reduce)");
for (const d of document.querySelectorAll<HTMLDetailsElement>("details.callout, details.hint, details.auto")) {
  const summary = d.querySelector("summary")!;
  let running: Animation | undefined;
  summary.addEventListener("click", (ev) => {
    if (still.matches) return;
    ev.preventDefault();
    running?.cancel();
    const from = d.getBoundingClientRect().height;
    const closing = d.open && !d.classList.contains("closing");
    if (closing) d.classList.add("closing");
    else {
      d.classList.remove("closing");
      d.open = true;
    }
    d.classList.toggle("is-open", !closing);
    const to = closing ? summary.getBoundingClientRect().height + (d.offsetHeight - d.clientHeight) + parseFloat(getComputedStyle(d).paddingTop) + parseFloat(getComputedStyle(d).paddingBottom) : d.scrollHeight + (d.offsetHeight - d.clientHeight);
    d.style.overflow = "hidden";
    running = d.animate({ height: [`${from}px`, `${to}px`] }, { duration: 220, easing: "cubic-bezier(.2,.7,.3,1)" });
    running.onfinish = () => {
      if (closing) d.open = false;
      d.classList.remove("closing");
      d.style.overflow = "";
      running = undefined;
    };
  });
}
