import {
  type CommittedSummaryEvent,
  projectCommittedSummary,
  SUMMARY_SCHEMA_VERSION,
  type SummaryAuthorization,
  type SummaryProjection,
  type SummaryReceipt,
} from "../../src/index";

export const authorization: SummaryAuthorization = {
  scopeRef: "scope-a",
  decisionId: "decision-a",
  sourceRef: "source-a",
  courseRef: "course-a",
  outcomeRef: "outcome-a",
  sourcePolicyRevision: "rubric-1",
  consent: true,
};

export function event(overrides: Partial<CommittedSummaryEvent> = {}): CommittedSummaryEvent {
  return {
    scopeRef: authorization.scopeRef,
    decisionId: authorization.decisionId,
    sourceRef: authorization.sourceRef,
    courseRef: authorization.courseRef,
    outcomeRef: authorization.outcomeRef,
    sourcePolicyRevision: authorization.sourcePolicyRevision,
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    committed: true,
    eventId: "event-1",
    revision: 1,
    disposition: "credited",
    ...(overrides.disposition === "revoked" ? {} : { feedback: "Safe feedback" }),
    ...overrides,
  };
}

/** Synthetic host: receipt lookup and projection update in one synchronous transaction. */
export function summaryHost() {
  const projections = new Map<string, SummaryProjection>();
  const receipts = new Map<string, SummaryReceipt>();
  const key = (scope: string, id: string) => JSON.stringify([scope, id]);
  const ledger = Object.freeze({ authoritative: "untouched" });

  function ingest(auth: SummaryAuthorization, input: CommittedSummaryEvent) {
    const decisionKey = key(auth.scopeRef, auth.decisionId);
    const eventKey = key(auth.scopeRef, input.eventId);
    const result = projectCommittedSummary(
      auth,
      projections.get(decisionKey),
      input,
      receipts.get(eventKey),
    );
    if ("projection" in result) {
      projections.set(decisionKey, result.projection);
      if (result.receipt) receipts.set(eventKey, result.receipt);
      if (result.conflictingDecisionId) {
        const otherKey = key(auth.scopeRef, result.conflictingDecisionId);
        const other = projections.get(otherKey);
        if (other) {
          if (other.status === "active") {
            const marker: Partial<SummaryProjection> = { ...other };
            delete (marker as { summary?: unknown }).summary;
            projections.set(otherKey, { ...marker, status: "conflict" } as SummaryProjection);
          } else {
            projections.set(otherKey, { ...other, status: "conflict" });
          }
        }
      }
    }
    return result;
  }
  return {
    ingest,
    current: (auth: SummaryAuthorization) =>
      projections.get(key(auth.scopeRef, auth.decisionId)),
    ledger,
  };
}

export function admitted(input = event(), auth = authorization): SummaryProjection {
  const result = projectCommittedSummary(auth, undefined, input);
  if (!("projection" in result)) throw new Error("Fixture admission failed");
  return result.projection;
}
