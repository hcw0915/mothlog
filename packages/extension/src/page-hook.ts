/**
 * Runs in the page's own JS world at document_start. Wraps console, fetch and
 * XHR and listens for errors, clicks and navigation, then hands each event to
 * the content script as a JSON string. Never throws into the page.
 */
import { detectBizError, type PageEvent } from "@bugadar/shared";
import { EVENT_NAME, GLOBALS_REPLY, GLOBALS_REQUEST } from "./protocol";

declare global {
  interface Window {
    __bugadarHooked?: boolean;
  }
}

(() => {
  if (window.__bugadarHooked) return;
  window.__bugadarHooked = true;

  const TRACE_HEADERS = [
    "x-request-id",
    "x-trace-id",
    "traceparent",
    "x-b3-traceid",
    "x-correlation-id",
    "request-id",
    "x-amzn-requestid",
    "x-amzn-trace-id",
    "eagleeye-traceid",
    "x-tt-logid",
    "x-log-id",
    "cf-ray",
  ];

  const emit = (e: PageEvent) => {
    try {
      document.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: JSON.stringify(e) }));
    } catch {
      /* never break the page */
    }
  };

  const str = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (v instanceof Error) return `${v.name}: ${v.message}`;
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  };

  // console
  for (const level of ["error", "warn", "info", "log"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      try {
        const err = args.find((a): a is Error => a instanceof Error);
        emit({ kind: "console", level, time: Date.now(), message: args.map(str).join(" ").slice(0, 2000), stack: err?.stack?.slice(0, 2000) });
      } catch {
        /* ignore */
      }
      orig(...args);
    };
  }

  // errors
  window.addEventListener(
    "error",
    (ev: Event) => {
      if (ev instanceof ErrorEvent) {
        emit({ kind: "error", time: Date.now(), message: ev.message, source: ev.filename, line: ev.lineno, col: ev.colno, stack: (ev.error as Error | undefined)?.stack?.slice(0, 2000) });
      } else {
        const t = ev.target as HTMLElement | null;
        if (t && t !== (window as unknown as HTMLElement)) {
          const src = (t as HTMLImageElement).src || (t as HTMLLinkElement).href || "";
          emit({ kind: "error", time: Date.now(), message: `Failed to load <${t.tagName.toLowerCase()}> ${src}` });
        }
      }
    },
    true,
  );
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason as unknown;
    emit({ kind: "rejection", time: Date.now(), message: str(r).slice(0, 2000), stack: r instanceof Error ? r.stack?.slice(0, 2000) : undefined });
  });

  const MAX_JSON = 256 * 1024;
  /** Attach the response body (any status: wrong data in a 200 is a bug too) and look for business error codes in JSON. */
  const withBody = <E extends Extract<PageEvent, { kind: "request" }>>(ev: E, _status: number, text: string): E => {
    const out = { ...ev };
    out.bodySnippet = text.slice(0, 4000);
    if (text.length <= MAX_JSON && /^\s*\{/.test(text)) {
      try {
        const biz = detectBizError(JSON.parse(text));
        if (biz) {
          out.bizCode = biz.code.slice(0, 80);
          out.bizMessage = biz.message;
        }
      } catch {
        /* not JSON */
      }
    }
    return out;
  };

  /** What the page sent: strings, form data and URL params; not files or binary. */
  const bodyText = (body: unknown): string | undefined => {
    try {
      if (body == null) return undefined;
      if (typeof body === "string") return body.slice(0, 2000);
      if (body instanceof URLSearchParams) return body.toString().slice(0, 2000);
      if (body instanceof FormData) {
        const parts: string[] = [];
        body.forEach((v, k) => parts.push(`${k}=${typeof v === "string" ? v : `[file ${(v as File).name}]`}`));
        return parts.join("&").slice(0, 2000);
      }
    } catch {
      /* unreadable */
    }
    return undefined;
  };

  const traceIds = (get: (name: string) => string | null) => {
    const out: Record<string, string> = {};
    for (const h of TRACE_HEADERS) {
      const v = get(h);
      if (v) out[h] = v.slice(0, 200);
    }
    return Object.keys(out).length ? out : undefined;
  };

  // fetch
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
      const start = performance.now();
      const time = Date.now();
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const url = input instanceof Request ? input.url : String(input);
      const requestBody = bodyText(init?.body);
      try {
        const res = await origFetch.call(this, input as RequestInfo, init);
        const ev: PageEvent = { kind: "request", via: "fetch", time, method, url: res.url || url, status: res.status, durationMs: performance.now() - start, traceIds: traceIds((n) => res.headers.get(n)), requestBody };
        const type = res.headers.get("content-type") ?? "";
        const textual = (!type || /json|text\/(plain|html)|xml|javascript/i.test(type)) && !/event-stream/i.test(type);
        const len = Number(res.headers.get("content-length") ?? "0");
        if (res.status >= 400 || (textual && len <= MAX_JSON)) {
          res
            .clone()
            .text()
            .then((t) => emit(withBody(ev, res.status, t)))
            .catch(() => emit(ev));
        } else {
          emit(ev);
        }
        return res;
      } catch (err) {
        emit({ kind: "request", via: "fetch", time, method, url, status: 0, durationMs: performance.now() - start, error: str(err).slice(0, 500), requestBody });
        throw err;
      }
    };
  }

  // XHR
  const XHR = XMLHttpRequest.prototype;
  const origOpen = XHR.open;
  const origSend = XHR.send;
  const meta = new WeakMap<XMLHttpRequest, { method: string; url: string; start: number; time: number; body?: string }>();
  XHR.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    meta.set(this, { method: String(method).toUpperCase(), url: String(url), start: 0, time: 0 });
    // eslint-disable-next-line prefer-rest-params
    return (origOpen as (...a: unknown[]) => void).apply(this, [method, url, ...rest]);
  } as typeof XHR.open;
  XHR.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const m = meta.get(this);
    if (m) {
      m.start = performance.now();
      m.time = Date.now();
      m.body = bodyText(body);
      this.addEventListener("loadend", () => {
        let ids: Record<string, string> | undefined;
        try {
          ids = traceIds((n) => this.getResponseHeader(n));
        } catch {
          ids = undefined;
        }
        const ev: Extract<PageEvent, { kind: "request" }> = { kind: "request", via: "xhr", time: m.time, method: m.method, url: this.responseURL || m.url, status: this.status, durationMs: performance.now() - m.start, traceIds: ids, error: this.status === 0 ? "network error or aborted" : undefined, requestBody: m.body };
        let text: string | undefined;
        try {
          if (this.responseType === "" || this.responseType === "text") text = String(this.responseText ?? "");
          else if (this.responseType === "json" && this.response) text = JSON.stringify(this.response);
        } catch {
          text = undefined;
        }
        emit(text !== undefined ? withBody(ev, this.status, text) : ev);
      });
    }
    return origSend.call(this, body);
  };

  // clicks
  const describe = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
    const label = (el.getAttribute("aria-label") || (el as HTMLElement).innerText || (el as HTMLInputElement).value || "").trim().replace(/\s+/g, " ").slice(0, 40);
    return `${tag}${id}${cls}${label ? ` "${label}"` : ""}`;
  };
  document.addEventListener(
    "click",
    (ev) => {
      if (!(ev.target instanceof Element)) return;
      const hit = ev.target.closest("button,a,input,select,textarea,summary,[role=button],[role=tab],[role=menuitem],[role=link],[role=checkbox],[role=option],label");
      // a click on blank space (html/body or a big container) is not a step
      const t = hit ?? (/^(html|body|main)$/i.test(ev.target.tagName) || ((ev.target as HTMLElement).innerText ?? "").length > 80 ? null : ev.target);
      // never record what was typed into password fields
      if (t && !(t instanceof HTMLInputElement && t.type === "password")) emit({ kind: "click", time: Date.now(), target: describe(t) });
    },
    true,
  );

  // SPA navigation
  const nav = () => emit({ kind: "navigation", time: Date.now(), url: location.href });
  for (const fn of ["pushState", "replaceState"] as const) {
    const orig = history[fn];
    history[fn] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const r = orig.apply(this, args);
      nav();
      return r;
    };
  }
  window.addEventListener("popstate", nav);
  window.addEventListener("hashchange", nav);

  // App globals (version, release …) on request from the content script.
  document.addEventListener(GLOBALS_REQUEST, (ev) => {
    const names = JSON.parse(String((ev as CustomEvent).detail ?? "[]")) as string[];
    const out: Record<string, string> = {};
    for (const name of names) {
      try {
        let v: unknown = window;
        for (const part of name.split(".")) v = (v as Record<string, unknown> | undefined)?.[part];
        if (v !== undefined && v !== null && typeof v !== "object" && typeof v !== "function") out[name] = String(v).slice(0, 200);
      } catch {
        /* ignore */
      }
    }
    document.dispatchEvent(new CustomEvent(GLOBALS_REPLY, { detail: JSON.stringify(out) }));
  });
})();
