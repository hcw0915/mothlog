/**
 * Tokenizer that works for mixed Chinese / English text without a dictionary:
 * latin words and numbers become tokens, CJK runs become overlapping bigrams
 * (plus single characters for 1-char runs).
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/[a-z0-9_][a-z0-9_.-]*|[㐀-鿿豈-﫿]+/g)) {
    const t = m[0];
    if (/^[㐀-鿿豈-﫿]/.test(t)) {
      if (t.length === 1) out.push(t);
      for (let i = 0; i + 1 < t.length; i++) out.push(t.slice(i, i + 2));
    } else if (t.length > 1) {
      out.push(t.replace(/[.-]+$/, ""));
    }
  }
  return out;
}
