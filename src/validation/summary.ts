import {
  type ActiveSummary,
  type CommittedSummaryEvent,
  SUMMARY_SCHEMA_VERSION,
  type SummaryAuthorization,
  type SummaryLineage,
  type SummaryProjection,
  type SummaryReadAuthorization,
  type SummaryReceipt,
} from "../contracts/summary";
import { byteLength, identifier, oneOf, record, snapshot } from "./data";

// An active projection repeats five identifiers from the event and adds digests.
// Reserve six JSON bytes per identifier byte (escaped controls), plus framing.
const EVENT_BYTES = 8192;
const PROJECTION_BYTES = EVENT_BYTES + 8192;
export const SUMMARY_READ_BYTES = PROJECTION_BYTES + 64;

const lineageKeys = ["scopeRef", "decisionId", "sourceRef", "courseRef", "outcomeRef"] as const;
const authKeys = [...lineageKeys, "sourcePolicyRevision", "consent"] as const;
const activeKeys = [
  "schemaVersion",
  "decisionId",
  "sourceRef",
  "courseRef",
  "outcomeRef",
  "revision",
  "sourcePolicyRevision",
  "disposition",
  "feedback",
] as const;
const projectionKeys = [
  ...lineageKeys,
  "schemaVersion",
  "revision",
  "sourcePolicyRevision",
  "eventId",
  "eventDigest",
  "snapshotDigest",
  "status",
  "summary",
] as const;

export function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function digest(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

function lineage(data: Record<string, unknown>): SummaryLineage | undefined {
  const { scopeRef, decisionId, sourceRef, courseRef, outcomeRef } = data;
  if (
    !identifier(scopeRef) ||
    !identifier(decisionId) ||
    !identifier(sourceRef) ||
    !identifier(courseRef) ||
    !identifier(outcomeRef)
  )
    return;
  return { scopeRef, decisionId, sourceRef, courseRef, outcomeRef };
}

export function sameLineage(a: SummaryLineage, b: SummaryLineage): boolean {
  return lineageKeys.every((key) => a[key] === b[key]);
}

function authorization(data: Record<string, unknown>): SummaryAuthorization | undefined {
  const refs = lineage(data);
  if (!refs || !identifier(data.sourcePolicyRevision) || typeof data.consent !== "boolean") return;
  return { ...refs, sourcePolicyRevision: data.sourcePolicyRevision, consent: data.consent };
}

export function summaryAuthorization(value: unknown): SummaryAuthorization | undefined {
  const data = record(value, authKeys);
  return data ? authorization(data) : undefined;
}

export function summaryReadAuthorization(value: unknown): SummaryReadAuthorization | undefined {
  const data = record(value, [...authKeys, "revision"]);
  if (!data || !revision(data.revision)) return;
  const auth = authorization(data);
  if (auth) return { ...auth, revision: data.revision };
}

function validFeedback(data: Record<string, unknown>): boolean {
  return (
    !Object.hasOwn(data, "feedback") ||
    (typeof data.feedback === "string" && byteLength(data.feedback) <= 2048)
  );
}

export function committedEvent(value: unknown): CommittedSummaryEvent | undefined {
  const data = record(snapshot(value, EVENT_BYTES).value, [
    ...lineageKeys,
    "schemaVersion",
    "committed",
    "eventId",
    "revision",
    "sourcePolicyRevision",
    "supersedesRevision",
    "disposition",
    "feedback",
  ]);
  if (!data) return;
  const refs = lineage(data);
  if (
    !refs ||
    data.schemaVersion !== SUMMARY_SCHEMA_VERSION ||
    data.committed !== true ||
    !identifier(data.eventId) ||
    !revision(data.revision) ||
    !identifier(data.sourcePolicyRevision) ||
    !oneOf(data.disposition, ["credited", "not_credited", "revoked"] as const) ||
    !validFeedback(data)
  )
    return;
  const supersedes = data.supersedesRevision;
  if (data.revision === 1) {
    if (Object.hasOwn(data, "supersedesRevision") || data.disposition === "revoked") return;
  } else if (!revision(supersedes) || supersedes >= data.revision) return;
  if (data.disposition === "revoked" && Object.hasOwn(data, "feedback")) return;
  return {
    ...refs,
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    committed: true,
    eventId: data.eventId,
    revision: data.revision,
    sourcePolicyRevision: data.sourcePolicyRevision,
    ...(typeof supersedes === "number" ? { supersedesRevision: supersedes } : {}),
    disposition: data.disposition,
    ...(typeof data.feedback === "string" ? { feedback: data.feedback } : {}),
  };
}

function activeSummary(value: unknown): ActiveSummary | undefined {
  const data = record(value, activeKeys);
  if (
    !data ||
    data.schemaVersion !== SUMMARY_SCHEMA_VERSION ||
    !identifier(data.decisionId) ||
    !identifier(data.sourceRef) ||
    !identifier(data.courseRef) ||
    !identifier(data.outcomeRef) ||
    !revision(data.revision) ||
    !identifier(data.sourcePolicyRevision) ||
    !oneOf(data.disposition, ["credited", "not_credited"] as const) ||
    !validFeedback(data)
  )
    return;
  return {
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    decisionId: data.decisionId,
    sourceRef: data.sourceRef,
    courseRef: data.courseRef,
    outcomeRef: data.outcomeRef,
    revision: data.revision,
    sourcePolicyRevision: data.sourcePolicyRevision,
    disposition: data.disposition,
    ...(typeof data.feedback === "string" ? { feedback: data.feedback } : {}),
  };
}

export function summaryProjection(value: unknown): SummaryProjection | undefined {
  const data = record(snapshot(value, PROJECTION_BYTES).value, projectionKeys);
  if (!data) return;
  const refs = lineage(data);
  if (
    !refs ||
    data.schemaVersion !== SUMMARY_SCHEMA_VERSION ||
    !revision(data.revision) ||
    !identifier(data.sourcePolicyRevision) ||
    !identifier(data.eventId) ||
    !digest(data.eventDigest) ||
    !digest(data.snapshotDigest) ||
    !oneOf(data.status, ["active", "revoked", "conflict"] as const)
  )
    return;
  const base = {
    ...refs,
    schemaVersion: SUMMARY_SCHEMA_VERSION,
    revision: data.revision,
    sourcePolicyRevision: data.sourcePolicyRevision,
    eventId: data.eventId,
    eventDigest: data.eventDigest,
    snapshotDigest: data.snapshotDigest,
  } as const;
  if (data.status === "active") {
    const summary = activeSummary(data.summary);
    if (
      !summary ||
      summary.decisionId !== base.decisionId ||
      summary.sourceRef !== base.sourceRef ||
      summary.courseRef !== base.courseRef ||
      summary.outcomeRef !== base.outcomeRef ||
      summary.revision !== base.revision ||
      summary.sourcePolicyRevision !== base.sourcePolicyRevision
    )
      return;
    return { ...base, status: "active", summary };
  }
  if (Object.hasOwn(data, "summary")) return;
  return { ...base, status: data.status };
}

export function summaryReceipt(value: unknown): SummaryReceipt | undefined {
  const data = record(value, ["scopeRef", "decisionId", "eventId", "revision", "digest"]);
  if (
    !data ||
    !identifier(data.scopeRef) ||
    !identifier(data.decisionId) ||
    !identifier(data.eventId) ||
    !revision(data.revision) ||
    !digest(data.digest)
  )
    return;
  return {
    scopeRef: data.scopeRef,
    decisionId: data.decisionId,
    eventId: data.eventId,
    revision: data.revision,
    digest: data.digest,
  };
}
