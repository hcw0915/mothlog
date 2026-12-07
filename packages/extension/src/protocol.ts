/** Messages between the page (MAIN world), the content script and the side panel. */
export const EVENT_NAME = "pagemedic:event";
export const GLOBALS_REQUEST = "pagemedic:globals-request";
export const GLOBALS_REPLY = "pagemedic:globals-reply";

export interface SnapshotRequest {
  type: "pagemedic/snapshot";
  appInfo: { meta: string[]; globals: string[] };
}
