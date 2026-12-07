import { build, context } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--watch");
const outdir = "dist";

await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await cp("static", outdir, { recursive: true });

const options = {
  entryPoints: {
    background: "src/background.ts",
    "page-hook": "src/page-hook.ts",
    content: "src/content.ts",
    sidepanel: "src/sidepanel/main.ts",
    options: "src/options/options.ts",
  },
  outdir,
  bundle: true,
  format: "iife",
  target: "chrome116",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
