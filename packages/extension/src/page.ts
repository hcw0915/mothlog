import type { PageSnapshot, Screenshot } from "@pagemedic/shared";
import type { SnapshotRequest } from "./protocol";

/**
 * The tab the panel works on: the active tab of the panel's window, or a fixed
 * tab when the panel page is opened as `sidepanel.html?tab=<id>` (pop-out / tests).
 */
export async function activeTab(): Promise<chrome.tabs.Tab> {
  const pinned = Number(new URLSearchParams(location.search).get("tab"));
  if (pinned) return chrome.tabs.get(pinned);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab.");
  return tab;
}

function inspectable(url: string | undefined): boolean {
  return !!url && /^https?:/i.test(url);
}

/**
 * Ask the content script for a snapshot. Tabs opened before the extension was
 * installed have no content script yet; inject it (history starts from now).
 */
export async function takeSnapshot(appInfo: SnapshotRequest["appInfo"]): Promise<PageSnapshot> {
  const tab = await activeTab();
  if (!inspectable(tab.url)) throw new Error("This tab cannot be inspected (only http/https pages).");
  const msg: SnapshotRequest = { type: "pagemedic/snapshot", appInfo };
  const ask = async () => (await chrome.tabs.sendMessage(tab.id!, msg)) as { ok: boolean; snapshot?: PageSnapshot; error?: string } | undefined;
  let res: Awaited<ReturnType<typeof ask>>;
  try {
    res = await ask();
  } catch {
    await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ["page-hook.js"], world: "MAIN" });
    await chrome.scripting.executeScript({ target: { tabId: tab.id! }, files: ["content.js"] });
    res = await ask();
  }
  if (!res?.ok || !res.snapshot) throw new Error(res?.error ?? "The page did not answer.");
  return res.snapshot;
}

export async function takeScreenshot(): Promise<Screenshot> {
  const tab = await activeTab();
  if (!inspectable(tab.url)) throw new Error("This tab cannot be captured (only http/https pages).");
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  return { dataUrl, capturedAt: Date.now() };
}
