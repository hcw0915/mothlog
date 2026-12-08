/** Messages between the page (MAIN world), the content script and the side panel. */
export const EVENT_NAME = "mothlog:event";
export const GLOBALS_REQUEST = "mothlog:globals-request";
export const GLOBALS_REPLY = "mothlog:globals-reply";

export interface SnapshotRequest {
  type: "mothlog/snapshot";
  appInfo: { meta: string[]; globals: string[] };
}
