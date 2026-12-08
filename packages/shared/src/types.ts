/** One captured event from the inspected page. */
export type PageEvent =
  | { kind: "console"; level: "error" | "warn" | "info" | "log"; time: number; message: string; stack?: string }
  | { kind: "error"; time: number; message: string; source?: string; line?: number; col?: number; stack?: string }
  | { kind: "rejection"; time: number; message: string; stack?: string }
  | {
      kind: "request";
      time: number;
      via: "fetch" | "xhr";
      method: string;
      url: string;
      status: number; // 0 = network error / aborted
      durationMs: number;
      /** Correlation headers found on the response (x-request-id, traceparent, …). */
      traceIds?: Record<string, string>;
      /** Request payload (text/JSON/form), first 2 KB, redacted. */
      requestBody?: string;
      /** Response body (JSON/text), first 4 KB, redacted. Kept for successful
       *  requests too: a 200 with the wrong data is a bug as well. */
      bodySnippet?: string;
      error?: string;
      /** Application-level error found in a JSON body, e.g. HTTP 200 with {"code": 10023}. */
      bizCode?: string;
      bizMessage?: string;
    }
  | { kind: "navigation"; time: number; url: string }
  | { kind: "click"; time: number; target: string };

export interface PageEnvironment {
  userAgent: string;
  language: string;
  viewport: { width: number; height: number; dpr: number };
  /** Values read from <meta name="…"> / window globals listed in the server config. */
  appInfo: Record<string, string>;
}

/** Everything the extension knows about the page at one moment. */
export interface PageSnapshot {
  capturedAt: number;
  url: string;
  title: string;
  env: PageEnvironment;
  /** Ring buffer of recent events, oldest first. */
  events: PageEvent[];
  /** Text the user has selected on the page, if any. */
  selection?: string;
  /** Short outline of what is on screen (headings, dialogs, visible alerts). */
  outline: string[];
}

export interface Screenshot {
  /** data:image/png;base64,… */
  dataUrl: string;
  capturedAt: number;
}

export interface KbHit {
  title: string;
  content: string;
  source?: string;
  score: number;
}

export type Severity = "critical" | "major" | "minor" | "trivial" | "other";

/** The tracker-independent defect report. Adapters map it to their own fields. */
export interface IssueDraft {
  title: string;
  summary: string;
  steps: string[];
  expected: string;
  actual: string;
  severity: Severity;
  /** Free-form environment lines (URL, browser, app version …). */
  environment: string[];
  /** Notes about evidence: failing requests, errors, trace ids. */
  evidence: string[];
}

export interface IssueAttachments {
  screenshot?: Screenshot;
  snapshot?: PageSnapshot;
}

export interface CreatedIssue {
  tracker: string;
  id: string;
  url?: string;
  /** Attachments that could not be uploaded, with the reason. */
  warnings: string[];
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

/** Messages the server sends to the side panel over the bridge stream. */
export type BridgeRequest =
  | { id: string; type: "snapshot" }
  | { id: string; type: "screenshot" }
  | { id: string; type: "ping" };

export type BridgeReply =
  | { id: string; ok: true; snapshot: PageSnapshot }
  | { id: string; ok: true; screenshot: Screenshot }
  | { id: string; ok: true; pong: true }
  | { id: string; ok: false; error: string };
