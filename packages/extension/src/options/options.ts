import { Api } from "../api";
import { isLoopback, loadSettings, saveSettings } from "../settings";
import { renderAbout } from "../links";

renderAbout(document.getElementById("about")!, { github: "GitHub", report: "Report a problem" }, "unknown");

const url = document.getElementById("url") as HTMLInputElement;
const token = document.getElementById("token") as HTMLInputElement;
const result = document.getElementById("result") as HTMLElement;

void loadSettings().then((s) => {
  url.value = s.serverUrl;
  token.value = s.token;
});

document.getElementById("form")!.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const s = { serverUrl: url.value.trim().replace(/\/+$/, ""), token: token.value.trim() };
  if (!isLoopback(s.serverUrl)) {
    result.textContent = "Only http://127.0.0.1 or http://localhost is allowed.";
    return;
  }
  await saveSettings(s);
  result.textContent = "Saved. Testing…";
  try {
    const info = await new Api(s).info();
    result.textContent = `OK · knowledge base: ${info.kb} · model: ${info.llm?.label ?? "none (MCP)"} · trackers: ${info.trackers.map((x) => x.id).join(", ") || "none"}`;
  } catch (e) {
    result.textContent = `Saved, but the server did not answer: ${(e as Error).message}`;
  }
});
