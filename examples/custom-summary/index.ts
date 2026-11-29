import {
  projectCommittedSummary,
  SUMMARY_SCHEMA_VERSION,
  type SummaryAuthorization,
} from "@0xbuff/preceptor";

// Synthetic, already-authorized host data. A real host loads its stored state and receipt.
const authorization: SummaryAuthorization = {
  scopeRef: "example-scope",
  decisionId: "example-decision",
  sourceRef: "example-source",
  courseRef: "example-course",
  outcomeRef: "example-outcome",
  sourcePolicyRevision: "1",
  consent: true,
};
const result = projectCommittedSummary(authorization, undefined, {
  scopeRef: authorization.scopeRef,
  decisionId: authorization.decisionId,
  sourceRef: authorization.sourceRef,
  courseRef: authorization.courseRef,
  outcomeRef: authorization.outcomeRef,
  sourcePolicyRevision: authorization.sourcePolicyRevision,
  schemaVersion: SUMMARY_SCHEMA_VERSION,
  committed: true,
  eventId: "example-event",
  revision: 1,
  disposition: "credited",
  feedback: "Use the public feedback to plan your next practice.",
});
if (result.status !== "applied" || result.projection.status !== "active")
  throw new Error("Expected an active committed summary");
console.log(result.status);
