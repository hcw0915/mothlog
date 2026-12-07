import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// A missing element makes the side panel script throw before it connects, so
// every id the script looks up must exist in the HTML.
describe("sidepanel ids", () => {
  it("every id used by main.ts exists in sidepanel.html", () => {
    const root = path.resolve(__dirname, "..");
    const ts = readFileSync(path.join(root, "src/sidepanel/main.ts"), "utf8");
    const html = readFileSync(path.join(root, "static/sidepanel.html"), "utf8");
    const used = new Set<string>();
    for (const m of ts.matchAll(/(?:\$(?:<\w+>)?|text)\("([\w-]+)"/g)) used.add(m[1]!);
    for (const m of ts.matchAll(/`l-\$\{k\}`[\s\S]{0,0}/g)) void m;
    const loop = /for \(const k of \[([^\]]+)\] as const\) text\(`l-\$\{k\}`/.exec(ts);
    if (loop) for (const k of loop[1]!.matchAll(/"(\w+)"/g)) used.add(`l-${k[1]}`);
    const missing = [...used].filter((id) => !html.includes(`id="${id}"`));
    expect(missing).toEqual([]);
    expect(used.size).toBeGreaterThan(30);
  });
});
