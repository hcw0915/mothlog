export interface Settings {
  serverUrl: string;
  token: string;
}

const DEFAULTS: Settings = { serverUrl: "http://127.0.0.1:8787", token: "" };

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get(["serverUrl", "token"]);
  return { ...DEFAULTS, ...(got as Partial<Settings>) };
}

export async function saveSettings(s: Settings): Promise<void> {
  await chrome.storage.local.set({ serverUrl: s.serverUrl.replace(/\/+$/, ""), token: s.token.trim() });
}

/** Only loopback servers are allowed: pagemedic is self-hosted on this machine. */
export function isLoopback(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}
