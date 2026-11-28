import { createHash } from "node:crypto";
import {
  type ActiveSummary,
  type CommittedSummaryEvent,
  SUMMARY_SCHEMA_VERSION,
  type SummaryProjection,
  type SummaryProjectionResult,
  type SummaryReceipt,
} from "../contracts/summary";
import {
  committedEvent,
  sameLineage,
  summaryAuthorization,
  summaryProjection,
  summaryReceipt,
} from "../validation/summary";

function digest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function snapshotOf(event: CommittedSummaryEvent): SummaryProjection {
  const { feedback, disposition } = event;
  const snapshotDigest = digest({
    scopeRef: event.scopeRef,
    decisionId: event.decisionId,
    sourceRef: event.sourceRef,
    courseRef: event.courseRef,
    outcomeRef: event.outcomeRef,
    schemaVersion: event.schemaVersion,
    revision: event.revision,
    sourcePolicyRevision: event.sourcePolicyRevision,
    supersedesRevision: event.supersedesRevision ?? null,
    disposition,
    ...(feedback !== undefined ? { feedback } : {}),
  });
  const projection = {
    scopeRef: event.scopeRef,
    decisionId: event.decisionId,
    sourceRef: event.sourceRef,
    courseRef: event.courseRef,
    outcomeRef: event.outcomeRef,
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    revision: event.revision,
    sourcePolicyRevision: event.sourcePolicyRevision,
    eventId: event.eventId,
    eventDigest: digest(event),
    snapshotDigest,
  } as const;
  if (disposition === "revoked") return { ...projection, status: "revoked" };
  const summary: ActiveSummary = {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    decisionId: event.decisionId,
    sourceRef: event.sourceRef,
    courseRef: event.courseRef,
    outcomeRef: event.outcomeRef,
    revision: event.revision,
    sourcePolicyRevision: event.sourcePolicyRevision,
    disposition,
    ...(feedback !== undefined ? { feedback } : {}),
  };
  return { ...projection, status: "active", summary };
}

function withhold(projection: SummaryProjection): SummaryProjection {
  return {
    scopeRef: projection.scopeRef,
    decisionId: projection.decisionId,
    sourceRef: projection.sourceRef,
    courseRef: projection.courseRef,
    outcomeRef: projection.outcomeRef,
    schemaVersion: projection.schemaVersion,
    revision: projection.revision,
    sourcePolicyRevision: projection.sourcePolicyRevision,
    eventId: projection.eventId,
    eventDigest: projection.eventDigest,
    snapshotDigest: projection.snapshotDigest,
    status: "conflict",
  };
}

/**
 * Host-only reducer. The host authenticates committed delivery and atomically
 * loads the current decision and the scope-wide receipt for this event ID.
 * It must persist returned markers and withhold a conflicting other decision.
 * Undefined receipt means the host has established that the event ID is unused.
 */
export function projectCommittedSummary(
  authorization: unknown,
  previous: unknown,
  input: unknown,
  knownEvent?: unknown,
): SummaryProjectionResult {
  try {
    const auth = summaryAuthorization(authorization);
    if (!auth) return { status: "invalid_input" };
    if (!auth.consent) return { status: "denied" };
    const event = committedEvent(input);
    const prior = previous === undefined ? undefined : summaryProjection(previous);
    const known = knownEvent === undefined ? undefined : summaryReceipt(knownEvent);
    if (!event || (previous !== undefined && !prior) || (knownEvent !== undefined && !known))
      return { status: "invalid_input" };
    if (
      !sameLineage(auth, event) ||
      (prior && !sameLineage(auth, prior)) ||
      (known && (known.scopeRef !== auth.scopeRef || known.eventId !== event.eventId)) ||
      event.sourcePolicyRevision !== auth.sourcePolicyRevision
    )
      return { status: "denied" };
    // Admit only projections that can round-trip through the same validator.
    const next = summaryProjection(snapshotOf(event));
    if (!next) return { status: "invalid_input" };
    const receipt: SummaryReceipt = {
      scopeRef: event.scopeRef,
      decisionId: event.decisionId,
      eventId: event.eventId,
      revision: event.revision,
      digest: next.eventDigest,
    };
    if (
      known &&
      prior?.eventId === event.eventId &&
      (known.digest !== prior.eventDigest ||
        known.decisionId !== prior.decisionId ||
        known.revision !== prior.revision)
    )
      return {
        status: "conflict",
        projection: withhold(prior),
        ...(known.decisionId !== prior.decisionId
          ? { conflictingDecisionId: known.decisionId }
          : {}),
      };
    const identity =
      known ??
      (prior?.eventId === event.eventId
        ? {
            scopeRef: prior.scopeRef,
            decisionId: prior.decisionId,
            eventId: prior.eventId,
            revision: prior.revision,
            digest: prior.eventDigest,
          }
        : undefined);
    if (identity) {
      if (
        identity.digest !== receipt.digest ||
        identity.decisionId !== receipt.decisionId ||
        identity.revision !== receipt.revision
      ) {
        return {
          status: "conflict",
          projection: withhold(prior && prior.revision >= next.revision ? prior : next),
          ...(identity.decisionId !== receipt.decisionId
            ? { conflictingDecisionId: identity.decisionId }
            : {}),
        };
      }
      // Receipt alone cannot reconstruct lost current state.
      if (!prior || prior.revision < identity.revision) return { status: "invalid_input" };
      return { status: "duplicate", projection: prior };
    }
    if (prior) {
      if (next.revision < prior.revision) return { status: "stale", projection: prior, receipt };
      if (next.revision === prior.revision) {
        if (prior.snapshotDigest === next.snapshotDigest)
          return { status: "duplicate", projection: prior, receipt };
        return { status: "conflict", projection: withhold(prior), receipt };
      }
      if ((event.supersedesRevision ?? 0) < prior.revision)
        return { status: "conflict", projection: withhold(next), receipt };
    }
    return {
      status: next.status === "revoked" ? "revoked" : "applied",
      projection: next,
      receipt,
    };
  } catch {
    return { status: "invalid_input" };
  }
}
