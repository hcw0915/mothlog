import { severityOf, type PageEvent } from "@mothlog/shared";

/**
 * Turns a tab recording into a whole-window recording: a browser frame with the
 * tab title and the live URL across the top, the tab's video below it, and a
 * DevTools-style Network + Console pane docked on the right with the requests,
 * console messages and errors Mothlog captured, in sync. (Tab capture only sees
 * the page, and the real DevTools window cannot be tab-captured.)
 */
export interface Composer {
  stream: MediaStream;
  stop(): void;
}

const FPS = 15;
const C = {
  bg: "#202124", bar: "#292a2d", line: "#3c3d41", text: "#e8eaed", dim: "#9aa0a6",
  bad: "#f28b82", badBg: "rgba(242,139,130,0.14)", warn: "#fdd663", warnBg: "rgba(253,214,99,0.12)",
  flash: "rgba(138,180,248,0.30)", rec: "#ea4335", accent: "#8ab4f8",
};

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname + u.search;
  } catch {
    return url;
  }
}

function fit(g: CanvasRenderingContext2D, s: string, w: number): string {
  if (g.measureText(s).width <= w) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(s.slice(0, mid) + "…").width <= w) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo) + "…";
}

export async function composeWithDevtools(
  source: MediaStream,
  opts: { startedAt: number; getPage: () => Promise<{ events: PageEvent[]; url: string; title: string; width?: number; height?: number }> },
): Promise<Composer> {
  const video = document.createElement("video");
  video.muted = true;
  video.srcObject = source;
  await video.play();
  if (!video.videoWidth) await new Promise((r) => video.addEventListener("loadedmetadata", r, { once: true }));

  // Tab capture letterboxes the tab into its own frame size, so size the page
  // area from the tab's real aspect and crop the bars away when drawing.
  const first = await opts.getPage().catch(() => undefined);
  let aspect = first?.width && first.height ? first.width / first.height : (video.videoWidth || 16) / (video.videoHeight || 9);
  const H = Math.min(1080, video.videoHeight || 1080) & ~1;
  const pageW = Math.min(Math.round(aspect * H), 2400) & ~1;
  const P = Math.round(H * 0.6) & ~1;
  const k = H / 900; // type scale
  const B = Math.round(78 * k) & ~1; // browser frame: tab strip + address bar
  const canvas = Object.assign(document.createElement("canvas"), { width: pageW + P, height: H + B });
  const g = canvas.getContext("2d")!;
  const font = (px: number, weight = 400) => `${weight} ${Math.round(px * k)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  const sans = (px: number, weight = 400) => `${weight} ${Math.round(px * k)}px -apple-system, "PingFang SC", "Segoe UI", sans-serif`;

  let events: PageEvent[] = [];
  let url = "";
  let title = "";
  const firstSeen = new Map<string, number>();
  const keyOf = (e: PageEvent) => `${e.time}|${e.kind}|${"url" in e ? e.url : "message" in e ? e.message : ""}`;
  let polling = false;
  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      const page = await opts.getPage();
      url = page.url;
      if (page.width && page.height) aspect = page.width / page.height;
      title = page.title;
      events = page.events.filter((e) => e.time >= opts.startedAt - 500).sort((a, b) => a.time - b.time);
      const now = Date.now();
      for (const e of events) if (!firstSeen.has(keyOf(e))) firstSeen.set(keyOf(e), now);
    } catch {
      /* page navigating; keep the last list */
    } finally {
      polling = false;
    }
  };
  void poll();
  const pollTimer = setInterval(poll, 700);

  const at = (t: number) => {
    const s = Math.max(0, (t - opts.startedAt) / 1000);
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
  };

  function rowBg(e: PageEvent, x: number, y: number, w: number, h: number) {
    const sev = severityOf(e);
    if (sev) {
      g.fillStyle = sev === "bad" ? C.badBg : C.warnBg;
      g.fillRect(x, y, w, h);
    }
    const seen = firstSeen.get(keyOf(e));
    const age = seen ? Date.now() - seen : 9999;
    if (age < 1200) {
      g.fillStyle = C.flash;
      g.globalAlpha = 1 - age / 1200;
      g.fillRect(x, y, w, h);
      g.globalAlpha = 1;
    }
  }

  function section(title: string, count: number, y: number, h: number, x: number) {
    g.fillStyle = C.bar;
    g.fillRect(x, y, P, 30 * k);
    g.fillStyle = C.accent;
    g.fillRect(x, y + 28 * k, 70 * k, 2 * k);
    g.font = sans(13, 600);
    g.fillStyle = C.text;
    g.textBaseline = "middle";
    g.fillText(title, x + 12 * k, y + 15 * k);
    g.font = sans(12);
    g.fillStyle = C.dim;
    g.fillText(`${count}`, x + 12 * k + g.measureText(title).width + 30 * k, y + 15 * k);
    g.strokeStyle = C.line;
    g.beginPath();
    g.moveTo(x, y + h);
    g.lineTo(x + P, y + h);
    g.stroke();
  }

  function frame() {
    const W = canvas.width;
    const tabH = Math.round(36 * k);
    g.fillStyle = "#1f1f1f";
    g.fillRect(0, 0, W, B);
    // traffic lights
    ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
      g.fillStyle = c;
      g.beginPath();
      g.arc((18 + i * 20) * k, tabH / 2 + 2 * k, 6 * k, 0, Math.PI * 2);
      g.fill();
    });
    // active tab
    const tx = 84 * k, tw = Math.min(300 * k, W * 0.35);
    g.fillStyle = "#3c3c3c";
    g.beginPath();
    g.roundRect(tx, 6 * k, tw, tabH - 6 * k, [8 * k, 8 * k, 0, 0]);
    g.fill();
    g.textBaseline = "middle";
    g.font = sans(12);
    g.fillStyle = C.text;
    g.fillText(fit(g, title || "…", tw - 24 * k), tx + 12 * k, tabH / 2 + 3 * k);
    // toolbar + omnibox with the live URL
    g.fillStyle = "#3c3c3c";
    g.fillRect(0, tabH, W, B - tabH);
    const oy = tabH + 6 * k, oh = B - tabH - 12 * k;
    g.font = sans(16);
    g.fillStyle = C.dim;
    g.fillText("←  →  ⟳", 14 * k, oy + oh / 2);
    const ox = 100 * k, ow = W - ox - 16 * k;
    g.fillStyle = "#282828";
    g.beginPath();
    g.roundRect(ox, oy, ow, oh, oh / 2);
    g.fill();
    const secure = url.startsWith("https:");
    g.font = sans(12);
    g.fillStyle = secure ? C.dim : C.warn;
    g.fillText(secure ? "🔒" : "ⓘ", ox + 14 * k, oy + oh / 2);
    g.font = sans(14);
    g.fillStyle = C.text;
    g.fillText(fit(g, url || "…", ow - 60 * k), ox + 38 * k, oy + oh / 2);
  }

  function draw() {
    frame();
    g.save();
    g.translate(0, B);
    // page
    g.fillStyle = "#000";
    g.fillRect(0, 0, pageW, H);
    if (video.readyState >= 2) {
      // source: the tab's content inside the letterboxed capture frame
      const vw = video.videoWidth, vh = video.videoHeight;
      let sw = vw, sh = vh;
      if (vw / vh > aspect) sw = vh * aspect;
      else sh = vw / aspect;
      const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
      // destination: fit into the page area (it only differs if the tab was resized)
      let dw = pageW, dh = H;
      if (pageW / H > aspect) dw = H * aspect;
      else dh = pageW / aspect;
      g.drawImage(video, sx, sy, sw, sh, (pageW - dw) / 2, (H - dh) / 2, dw, dh);
    }

    const x = pageW;
    g.fillStyle = C.bg;
    g.fillRect(x, 0, P, H);
    g.fillStyle = C.line;
    g.fillRect(x, 0, 2 * k, H);

    // header: brand + REC + elapsed
    const hh = 40 * k;
    g.fillStyle = "#17181b";
    g.fillRect(x, 0, P, hh);
    g.textBaseline = "middle";
    g.font = sans(15, 700);
    g.fillStyle = C.text;
    g.fillText("Mothlog · DevTools", x + 14 * k, hh / 2);
    const blink = Math.floor(Date.now() / 600) % 2 === 0;
    g.fillStyle = blink ? C.rec : "#7a2620";
    g.beginPath();
    g.arc(x + P - 92 * k, hh / 2, 6 * k, 0, Math.PI * 2);
    g.fill();
    g.font = font(13, 600);
    g.fillStyle = C.text;
    g.fillText(`REC ${at(Date.now()).replace(/\.\d$/, "")}`, x + P - 80 * k, hh / 2);

    const top = hh;
    const netH = Math.round((H - top) * 0.55);
    const reqs = events.filter((e): e is Extract<PageEvent, { kind: "request" }> => e.kind === "request");
    const logs = events.filter((e) => e.kind !== "request" && e.kind !== "navigation");
    const rowH = 26 * k;

    // Network
    section("Network", reqs.length, top, netH, x);
    const cols = { t: x + 10 * k, m: x + 70 * k, p: x + 128 * k, s: x + P - 150 * k, d: x + P - 54 * k };
    g.font = sans(11, 600);
    g.fillStyle = C.dim;
    const hy = top + 30 * k + 13 * k;
    g.fillText("Time", cols.t, hy);
    g.fillText("Method", cols.m, hy);
    g.fillText("Name", cols.p, hy);
    g.fillText("Status", cols.s, hy);
    g.fillText("ms", cols.d, hy);
    const netRows = Math.floor((netH - 56 * k) / rowH);
    reqs.slice(-netRows).forEach((e, i) => {
      const y = top + 56 * k + i * rowH;
      rowBg(e, x + 2 * k, y, P - 2 * k, rowH);
      const sev = severityOf(e);
      const color = sev === "bad" ? C.bad : sev === "warn" ? C.warn : C.text;
      const mid = y + rowH / 2;
      g.font = font(12);
      g.fillStyle = C.dim;
      g.fillText(at(e.time), cols.t, mid);
      g.fillStyle = color;
      g.fillText(e.method, cols.m, mid);
      const name = pathOf(e.url) + (e.bizMessage ? `  ${e.bizMessage}` : "");
      g.fillText(fit(g, name, cols.s - cols.p - 10 * k), cols.p, mid);
      g.font = font(12, 700);
      g.fillText(fit(g, `${e.status || "FAILED"}${e.bizCode ? ` · ${e.bizCode}` : ""}`, cols.d - cols.s - 6 * k), cols.s, mid);
      g.font = font(12);
      g.fillStyle = C.dim;
      g.fillText(String(Math.round(e.durationMs)), cols.d, mid);
    });

    // Console
    const cTop = top + netH;
    const cH = H - cTop;
    section("Console", logs.length, cTop, cH, x);
    const conRows = Math.floor((cH - 40 * k) / rowH);
    logs.slice(-conRows).forEach((e, i) => {
      const y = cTop + 36 * k + i * rowH;
      rowBg(e, x + 2 * k, y, P - 2 * k, rowH);
      const sev = severityOf(e);
      const mid = y + rowH / 2;
      let icon = "›", text = "", color = C.text;
      switch (e.kind) {
        case "console":
          icon = e.level === "error" ? "✖" : e.level === "warn" ? "▲" : "›";
          text = e.message;
          break;
        case "error":
          icon = "✖";
          text = `Uncaught ${e.message.replace(/^Uncaught\s+/, "")}`;
          break;
        case "rejection":
          icon = "✖";
          text = `Unhandled rejection: ${e.message}`;
          break;
        case "click":
          icon = "◉";
          text = `click ${e.target}`;
          color = C.accent;
          break;
      }
      if (sev === "bad") color = C.bad;
      else if (sev === "warn") color = C.warn;
      g.font = font(12);
      g.fillStyle = C.dim;
      g.fillText(at(e.time), x + 10 * k, mid);
      g.fillStyle = color;
      g.fillText(icon, x + 70 * k, mid);
      g.fillText(fit(g, text, P - 104 * k), x + 90 * k, mid);
    });
    g.restore();
  }

  draw();
  const drawTimer = setInterval(draw, 1000 / FPS);
  const stream = canvas.captureStream(FPS);
  return {
    stream,
    stop() {
      clearInterval(drawTimer);
      clearInterval(pollTimer);
      for (const t of stream.getTracks()) t.stop();
      video.srcObject = null;
    },
  };
}
