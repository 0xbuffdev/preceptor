export const SUMMARY_SCHEMA_VERSION = "preceptor-summary-v1";

export interface SummaryLineage {
  readonly scopeRef: string;
  readonly decisionId: string;
  readonly sourceRef: string;
  readonly courseRef: string;
  readonly outcomeRef: string;
}

export interface SummaryAuthorization extends SummaryLineage {
  readonly sourcePolicyRevision: string;
  readonly consent: boolean;
}

export interface SummaryReadAuthorization extends SummaryAuthorization {
  readonly revision: number;
}

export interface CommittedSummaryEvent extends SummaryLineage {
  readonly schemaVersion: typeof SUMMARY_SCHEMA_VERSION;
  readonly committed: true;
  readonly eventId: string;
  readonly revision: number;
  readonly sourcePolicyRevision: string;
  readonly supersedesRevision?: number;
  readonly disposition: "credited" | "not_credited" | "revoked";
  readonly feedback?: string;
}

export interface ActiveSummary {
  readonly schemaVersion: typeof SUMMARY_SCHEMA_VERSION;
  readonly decisionId: string;
  readonly sourceRef: string;
  readonly courseRef: string;
  readonly outcomeRef: string;
  readonly revision: number;
  readonly sourcePolicyRevision: string;
  readonly disposition: "credited" | "not_credited";
  readonly feedback?: string;
}

/** Exact host-facing reference to the snapshot delivered to the model. */
export type SummaryReference = Pick<
  ActiveSummary,
  "decisionId" | "sourceRef" | "revision" | "sourcePolicyRevision"
>;

/** Host-persisted marker, never model context. No historic feedback is stored here. */
export interface SummaryReceipt {
  readonly scopeRef: string;
  readonly decisionId: string;
  readonly eventId: string;
  readonly revision: number;
  readonly digest: string;
}

interface ProjectionBase extends SummaryLineage {
  readonly schemaVersion: typeof SUMMARY_SCHEMA_VERSION;
  readonly revision: number;
  readonly sourcePolicyRevision: string;
  readonly eventId: string;
  readonly eventDigest: string;
  readonly snapshotDigest: string;
}

export type SummaryProjection = ProjectionBase &
  (
    | { readonly status: "active"; readonly summary: ActiveSummary }
    | { readonly status: "revoked" | "conflict" }
  );

export type SummaryProjectionResult =
  | { readonly status: "invalid_input" | "denied" }
  | {
      readonly status: "applied" | "revoked" | "duplicate" | "stale" | "conflict";
      readonly projection: SummaryProjection;
      /** Persist atomically with the projection; never overwrite an existing receipt. */
      readonly receipt?: SummaryReceipt;
      /** A reused event ID in another decision requires host-side withholding there too. */
      readonly conflictingDecisionId?: string;
    };

export type SummaryReadResponse =
  | { readonly kind: "projection"; readonly projection: SummaryProjection }
  | { readonly kind: "unavailable"; readonly reason: "denied" | "unavailable" };

export type SummaryContext =
  | { readonly status: "available"; readonly summary: ActiveSummary }
  | {
      readonly status: "denied" | "unavailable" | "revoked" | "conflict" | "stale" | "malformed";
    };
