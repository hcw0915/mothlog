/**
 * Isolated-world content script: keeps a redacted ring buffer of page events
 * and builds a PageSnapshot when the side panel asks for one.
 */
import { redactDeep, type PageEvent, type PageSnapshot } from "@pagemedic/shared";
import { EVENT_NAME, GLOBALS_REPLY, GLOBALS_REQUEST, type SnapshotRequest } from "./protocol";

declare global {
  interface Window {
    __pagemedicContent?: boolean;
  }
}

if (!window.__pagemedicContent) {
  window.__pagemedicContent = true;

  const MAX_EVENTS = 1000;
  const events: PageEvent[] = [{ kind: "navigation", time: Date.now(), url: location.href }];

  document.addEventListener(EVENT_NAME, (ev) => {
    try {
      const e = JSON.parse(String((ev as CustomEvent).detail)) as PageEvent;
      events.push(redactDeep(e));
      if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    } catch {
      /* ignore malformed */
    }
  });

  const visible = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  };

  const outline = (): string[] => {
    const out: string[] = [];
    const add = (prefix: string, el: Element) => {
      const t = (el as HTMLElement).innerText?.trim().replace(/\s+/g, " ");
      if (t) out.push(`${prefix}: ${t.slice(0, 160)}`);
    };
    for (const el of document.querySelectorAll('[role=dialog],[role=alertdialog],dialog[open],[aria-modal=true]')) if (visible(el)) add("dialog", el);
    for (const el of document.querySelectorAll('[role=alert],[role=status],[aria-live=assertive],.toast,.ant-message,.el-message,.ant-notification,.el-notification')) if (visible(el)) add("alert", el);
    for (const el of document.querySelectorAll("h1,h2,h3")) if (visible(el)) add(el.tagName.toLowerCase(), el);
    for (const el of document.querySelectorAll('[aria-invalid=true],.error,.is-error,.ant-form-item-explain-error')) if (visible(el)) add("form error", el);
    return [...new Set(out)].slice(0, 30);
  };

  const readGlobals = (names: string[]) =>
    new Promise<Record<string, string>>((resolve) => {
      if (!names.length) return resolve({});
      const done = (ev: Event) => {
        clearTimeout(timer);
        document.removeEventListener(GLOBALS_REPLY, done);
        try {
          resolve(JSON.parse(String((ev as CustomEvent).detail)));
        } catch {
          resolve({});
        }
      };
      const timer = setTimeout(() => {
        document.removeEventListener(GLOBALS_REPLY, done);
        resolve({});
      }, 300);
      document.addEventListener(GLOBALS_REPLY, done);
      document.dispatchEvent(new CustomEvent(GLOBALS_REQUEST, { detail: JSON.stringify(names) }));
    });

  chrome.runtime.onMessage.addListener((msg: SnapshotRequest, _sender, sendResponse) => {
    if (msg?.type !== "pagemedic/snapshot") return false;
    (async () => {
      const appInfo: Record<string, string> = {};
      for (const name of msg.appInfo.meta) {
        const v = document.querySelector<HTMLMetaElement>(`meta[name="${CSS.escape(name)}"]`)?.content;
        if (v) appInfo[name] = v.slice(0, 200);
      }
      Object.assign(appInfo, await readGlobals(msg.appInfo.globals));
      const snapshot: PageSnapshot = {
        capturedAt: Date.now(),
        url: location.href,
        title: document.title,
        env: {
          userAgent: navigator.userAgent,
          language: navigator.language,
          viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
          appInfo,
        },
        // fetch bodies are read asynchronously, so order by when things happened
        events: [...events].sort((a, b) => a.time - b.time),
        selection: getSelection()?.toString().slice(0, 1000) || undefined,
        outline: outline(),
      };
      sendResponse({ ok: true, snapshot: redactDeep(snapshot) });
    })().catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  });
}
