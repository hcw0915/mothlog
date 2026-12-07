/**
 * Best-effort redaction of secrets and personal data before anything leaves
 * the browser. It runs twice: in the extension before sending, and in the
 * server before anything is passed to a model or a tracker.
 */

const SENSITIVE_PARAM =
  /^(access[_-]?token|refresh[_-]?token|id[_-]?token|token|auth|authorization|api[_-]?key|apikey|key|secret|password|passwd|pwd|session|sessionid|sid|code|signature|sig|ticket|credential)$/i;

const PATTERNS: Array<[RegExp, string]> = [
  // JWTs
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[REDACTED_JWT]"],
  // Bearer / Basic credentials
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]"],
  // Common key prefixes (Anthropic, OpenAI-style, GitHub, Slack, AWS)
  [/\b(sk-ant-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED_KEY]"],
  // secrets inside JSON or form bodies: "password":"…", token=…
  [/("(?:password|passwd|pwd|pass|token|access_?token|refresh_?token|id_?token|secret|client_?secret|api_?key|apikey|authorization|cookie|session_?id|sessionid|ticket|credential)"\s*:\s*)"[^"]*"/gi, '$1"REDACTED"'],
  [/(\b(?:password|passwd|pwd|token|access_token|refresh_token|secret|api_key|apikey|session_?id|ticket)=)[^&#\s"]+/gi, "$1REDACTED"],
  // e-mail addresses
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[REDACTED_EMAIL]"],
  // mainland China mobile numbers
  [/(?<!\d)1[3-9]\d{9}(?!\d)/g, "[REDACTED_PHONE]"],
  // 18-digit PRC resident ID numbers
  [/(?<!\d)\d{17}[\dXx](?!\d)/g, "[REDACTED_ID]"],
  // long payment-card-like digit runs (13-19 digits, optional separators)
  [/(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g, "[REDACTED_NUMBER]"],
];

/** Redact query-string / fragment parameters whose name looks sensitive. */
export function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return redactText(raw);
  }
  for (const key of [...url.searchParams.keys()]) {
    if (SENSITIVE_PARAM.test(key)) url.searchParams.set(key, "REDACTED");
  }
  if (url.username || url.password) {
    url.username = "";
    url.password = "";
  }
  if (url.hash.includes("=")) {
    const params = new URLSearchParams(url.hash.slice(1));
    let changed = false;
    for (const key of [...params.keys()]) {
      if (SENSITIVE_PARAM.test(key)) {
        params.set(key, "REDACTED");
        changed = true;
      }
    }
    if (changed) url.hash = params.toString();
  }
  return redactText(url.toString());
}

export function redactText(text: string): string {
  let out = text;
  for (const [re, replacement] of PATTERNS) out = out.replace(re, replacement);
  return out;
}

/** Deep-redact any JSON-like value: URLs get param redaction, strings get pattern redaction. */
export function redactDeep<T>(value: T): T {
  return walk(value) as T;
}

function walk(value: unknown, key?: string): unknown {
  if (typeof value === "string") {
    if (key && /^(cookie|set-cookie|authorization)$/i.test(key)) return "[REDACTED]";
    return /^https?:\/\//i.test(value) ? redactUrl(value) : redactText(value);
  }
  if (Array.isArray(value)) return value.map((v) => walk(v));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v, k);
    return out;
  }
  return value;
}
