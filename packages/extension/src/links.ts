/** Where Mothlog lives, and a "report a problem" link that fills in what we always ask for. */
export const REPO_URL = "https://github.com/hcw0915/mothlog";

export const version = (): string => chrome.runtime.getManifest().version;

export function chromeVersion(ua = navigator.userAgent): string {
  return /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? ua;
}

/** New-issue page using .github/ISSUE_TEMPLATE/bug.yml, with version, browser and mode prefilled. */
export function issueUrl(mode: "MCP" | "model" | "unknown"): string {
  const q = new URLSearchParams({
    template: "bug.yml",
    version: version(),
    browser: `Chrome ${chromeVersion()}`,
    mode,
  });
  return `${REPO_URL}/issues/new?${q}`;
}

/** "Mothlog v0.1.0 · GitHub · Report a problem" */
export function renderAbout(el: HTMLElement, labels: { github: string; report: string }, mode: Parameters<typeof issueUrl>[0]): void {
  const link = (href: string, label: string) => {
    const a = document.createElement("a");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = label;
    return a;
  };
  el.replaceChildren(`Mothlog v${version()} · `, link(REPO_URL, labels.github), " · ", link(issueUrl(mode), labels.report));
}
