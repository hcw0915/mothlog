import type { Composer } from "./devtools-overlay";

export interface Recording {
  blob: Blob;
  startedAt: number;
  endedAt: number;
  mimeType: string;
}

/**
 * Records the inspected tab to WebM. Tries tab capture first (no picker; works
 * when the panel was opened from the toolbar on that tab) and falls back to
 * the browser's screen-share picker.
 */
export class Recorder {
  private media?: MediaRecorder;
  private stream?: MediaStream;
  private composer?: Composer;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private done?: (r: Recording) => void;
  private finished?: Promise<Recording>;
  onEnded?: (r: Recording) => void;

  get recording(): boolean {
    return this.media?.state === "recording";
  }

  get elapsedMs(): number {
    return this.recording ? Date.now() - this.startedAt : 0;
  }

  private async tabStream(tabId: number): Promise<MediaStream> {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId, maxFrameRate: 15, maxWidth: 1920, maxHeight: 1080 } } as MediaTrackConstraints,
    });
  }

  private pickerStream(): Promise<MediaStream> {
    return navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 15 },
      audio: false,
      // prefer browser tabs, don't offer this panel itself
      ...({ preferCurrentTab: false, selfBrowserSurface: "exclude", surfaceSwitching: "include" } as object),
    } as DisplayMediaStreamOptions);
  }

  /**
   * @param allowPicker the screen-share picker is a tab-modal dialog: a real side
   *   panel has no host for it and Chromium aborts the whole browser
   *   ("CreateWebModalDialogViews without a manager"), so only pages opened as
   *   a normal tab may fall back to it.
   */
  async start(tabId: number, allowPicker: boolean, compose?: (source: MediaStream, startedAt: number) => Promise<Composer>): Promise<"tab" | "picker"> {
    if (this.recording) throw new Error("Already recording");
    let via: "tab" | "picker" = "tab";
    try {
      this.stream = await this.tabStream(tabId);
    } catch (tabErr) {
      const notInvoked = /not been invoked/i.test((tabErr as Error).message);
      if (!allowPicker) throw new Error(notInvoked ? "NOT_INVOKED" : `tab capture: ${(tabErr as Error).message}`);
      via = "picker";
      try {
        this.stream = await this.pickerStream();
      } catch (pickErr) {
        const e = new Error(notInvoked ? "NOT_INVOKED" : `tab capture: ${(tabErr as Error).message}; screen picker: ${(pickErr as Error).message}`);
        throw e;
      }
    }
    this.startedAt = Date.now();
    this.composer = compose ? await compose(this.stream, this.startedAt) : undefined;
    const recorded = this.composer?.stream ?? this.stream;
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
    this.chunks = [];
    this.media = new MediaRecorder(recorded, mimeType ? { mimeType, videoBitsPerSecond: 2_500_000 } : undefined);
    this.media.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.finished = new Promise<Recording>((resolve) => (this.done = resolve));
    this.media.onstop = () => {
      this.composer?.stop();
      this.composer = undefined;
      for (const t of this.stream?.getTracks() ?? []) t.stop();
      const rec: Recording = { blob: new Blob(this.chunks, { type: "video/webm" }), startedAt: this.startedAt, endedAt: Date.now(), mimeType: mimeType || "video/webm" };
      this.done?.(rec);
      this.onEnded?.(rec);
    };
    // user pressed the browser's own "Stop sharing"
    for (const t of this.stream.getVideoTracks()) t.addEventListener("ended", () => this.media?.state === "recording" && this.media.stop());
    this.media.start(1000);
    return via;
  }

  async stop(): Promise<Recording | undefined> {
    if (!this.media || this.media.state !== "recording") return undefined;
    this.media.stop();
    return this.finished;
  }
}
