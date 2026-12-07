/** Messages between the page (MAIN world), the content script and the side panel. */
export const EVENT_NAME = "bugadar:event";
export const GLOBALS_REQUEST = "bugadar:globals-request";
export const GLOBALS_REPLY = "bugadar:globals-reply";

export interface SnapshotRequest {
  type: "bugadar/snapshot";
  appInfo: { meta: string[]; globals: string[] };
}
