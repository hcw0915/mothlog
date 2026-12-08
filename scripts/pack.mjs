/**
 * Builds the extension and zips it for a GitHub release.
 *
 *   pnpm pack-extension   ->  release/mothlog-extension-v<version>.zip
 *
 * Unzip it and load the folder in chrome://extensions (Developer mode, Load unpacked).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ext = path.join(root, "packages/extension");
const { version } = JSON.parse(readFileSync(path.join(ext, "static/manifest.json"), "utf8"));

execFileSync("pnpm", ["--filter", "@mothlog/extension", "build"], { cwd: root, stdio: "inherit" });

const outDir = path.join(root, "release");
const zip = path.join(outDir, `mothlog-extension-v${version}.zip`);
mkdirSync(outDir, { recursive: true });
rmSync(zip, { force: true });
// the zip unpacks to a mothlog-extension/ folder, ready for Load unpacked
const staging = path.join(outDir, "mothlog-extension");
rmSync(staging, { recursive: true, force: true });
execFileSync("cp", ["-R", path.join(ext, "dist"), staging]);
execFileSync("zip", ["-qr", zip, "mothlog-extension", "-x", "*.DS_Store"], { cwd: outDir });
rmSync(staging, { recursive: true, force: true });
console.log(`\n${path.relative(root, zip)}`);
