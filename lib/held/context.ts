import { AsyncLocalStorage } from "node:async_hooks";
import type { Session } from "@/lib/auth/session";

/** What the current request is, for `requireRole` and `withHandler` to read. */
export interface RequestInfo {
  method: string;
  /**
   * Set while the Chairman's approval runs a held change again: the request runs as the Vice
   * Chairman who asked, and is not held a second time.
   */
  applying?: { session: Session };
}

export const requestInfo = new AsyncLocalStorage<RequestInfo>();

/** Thrown by `requireRole` when a Vice Chairman's change must wait for the Chairman. */
export class HoldChange extends Error {
  constructor() {
    super("This change waits for the Chairman.");
    this.name = "HoldChange";
  }
}
