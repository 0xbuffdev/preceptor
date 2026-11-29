import type { SummaryReadAuthorization, SummaryReadResponse } from "../contracts/summary";

/** Host-only, read-only adapter bound to an authenticated subject and decision. */
export type SummaryReadPort = (
  authorization: SummaryReadAuthorization,
  maxBytes: number,
  signal: AbortSignal,
) => Promise<SummaryReadResponse>;
