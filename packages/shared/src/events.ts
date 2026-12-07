import type { PageEvent } from "./types.js";

const OK_CODES = new Set(["0", "200", "ok", "success", "succeed", "true", "00000", "000000"]);
const CODE_KEYS = ["code", "errcode", "errCode", "err_code", "errno", "errNo", "error_code", "errorCode", "retcode", "retCode", "ret", "resultCode", "result_code", "status_code", "statusCode"];
const MSG_KEYS = ["msg", "message", "errmsg", "errMsg", "err_msg", "error_msg", "errorMessage", "error_message", "desc", "reason"];

/**
 * Find an application-level error in a JSON response body. Many APIs answer
 * HTTP 200 with {"code": 10023, "msg": "…"}; DevTools shows those as success.
 * Returns undefined when the body looks like a success or isn't recognised.
 */
export function detectBizError(body: unknown): { code: string; message?: string } | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const o = body as Record<string, unknown>;
  const msg = (): string | undefined => {
    for (const k of MSG_KEYS) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.slice(0, 300);
    }
    const err = o.error;
    if (typeof err === "string" && err.trim()) return err.slice(0, 300);
    if (err && typeof err === "object") {
      const m = (err as Record<string, unknown>).message ?? (err as Record<string, unknown>).msg;
      if (typeof m === "string") return m.slice(0, 300);
    }
    return undefined;
  };
  if (o.success === false || o.ok === false) {
    const c = CODE_KEYS.map((k) => o[k]).find((v) => typeof v === "string" || typeof v === "number");
    return { code: c === undefined ? "success=false" : String(c), message: msg() };
  }
  for (const k of CODE_KEYS) {
    const v = o[k];
    if (typeof v !== "string" && typeof v !== "number") continue;
    if (OK_CODES.has(String(v).toLowerCase())) return undefined;
    // a bare "status": 1 style flag without any message is too ambiguous
    const m = msg();
    if (m || typeof v === "string" || Math.abs(Number(v)) >= 2) return { code: String(v), message: m };
    return undefined;
  }
  return undefined;
}

export type Severity3 = "bad" | "warn" | "";

/** How alarming an event is: bad (red), warn (amber) or nothing. */
export function severityOf(e: PageEvent): Severity3 {
  switch (e.kind) {
    case "error":
    case "rejection":
      return "bad";
    case "console":
      return e.level === "error" ? "bad" : e.level === "warn" ? "warn" : "";
    case "request":
      if (e.status === 0 || e.status >= 500) return "bad";
      if (e.status >= 400 || e.bizCode) return "warn";
      return "";
    default:
      return "";
  }
}

/** Errors, failed requests and business errors (console warnings excluded). */
export function isProblem(e: PageEvent): boolean {
  return severityOf(e) !== "" && !(e.kind === "console" && e.level === "warn");
}

/** Higher = more likely to be the real failure. */
export function problemRank(e: PageEvent): number {
  if (e.kind === "request") return e.status >= 500 ? 5 : e.status === 0 ? 4 : e.bizCode && e.status < 400 ? 3 : 2;
  if (e.kind === "error" || e.kind === "rejection") return 3;
  return 1;
}
