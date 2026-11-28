import { describe, expect, it } from "vitest";
import { projectCommittedSummary } from "../../src/index";
import { authorization, event, summaryHost } from "../fixtures/committed-summary";

describe("committed host-result projection", () => {
  it("deduplicates exact events and preserves the official ledger", () => {
    const host = summaryHost();
    const original = event();
    const first = host.ingest(authorization, original);
    expect(first).toMatchObject({ status: "applied", projection: { status: "active" } });
    const duplicate = host.ingest(authorization, { ...original });
    expect(duplicate).toMatchObject({ status: "duplicate" });
    expect(duplicate).not.toHaveProperty("receipt");
    expect(host.ledger).toEqual({ authoritative: "untouched" });
    expect(original).toEqual(event());
  });

  it("advances full snapshots across gaps and suppresses stale or revoked feedback", () => {
    const host = summaryHost();
    const initial = event();
    host.ingest(authorization, initial);
    const corrected = event({
      eventId: "event-4",
      revision: 4,
      supersedesRevision: 3,
      disposition: "not_credited",
      feedback: "Corrected feedback",
    });
    expect(host.ingest(authorization, corrected)).toMatchObject({
      status: "applied",
      projection: { revision: 4, summary: { disposition: "not_credited" } },
    });
    expect(
      host.ingest(
        authorization,
        event({ eventId: "event-2", revision: 2, supersedesRevision: 1 }),
      ),
    ).toMatchObject({ status: "stale", projection: { revision: 4 } });
    const revocation = event({
      eventId: "event-5",
      revision: 5,
      supersedesRevision: 4,
      disposition: "revoked",
    });
    expect(host.ingest(authorization, revocation)).toMatchObject({
      status: "revoked",
      projection: { status: "revoked", revision: 5 },
    });
    expect(host.ingest(authorization, corrected)).toMatchObject({
      status: "duplicate",
      projection: { status: "revoked" },
    });
    expect(host.current(authorization)).not.toHaveProperty("summary");
    expect(JSON.stringify(host.current(authorization))).not.toContain("Corrected feedback");
    expect(host.ledger).toEqual({ authoritative: "untouched" });
  });

  it("withholds conflicting same revisions until a newer authorized reconciliation", () => {
    const host = summaryHost();
    host.ingest(authorization, event());
    const conflict = event({ eventId: "other-event", feedback: "Different feedback" });
    expect(host.ingest(authorization, conflict)).toMatchObject({
      status: "conflict",
      projection: { status: "conflict", revision: 1 },
    });
    expect(host.ingest(authorization, event())).toMatchObject({
      status: "duplicate",
      projection: { status: "conflict" },
    });
    expect(host.current(authorization)).not.toHaveProperty("summary");
    expect(
      host.ingest(
        authorization,
        event({ eventId: "event-2", revision: 2, supersedesRevision: 1 }),
      ),
    ).toMatchObject({ status: "applied", projection: { status: "active", revision: 2 } });
  });

  it("detects event ID reuse even after higher snapshots and across decisions", () => {
    const host = summaryHost();
    host.ingest(authorization, event());
    host.ingest(
      authorization,
      event({ eventId: "event-2", revision: 2, supersedesRevision: 1 }),
    );
    expect(host.ingest(authorization, event({ feedback: "Changed" }))).toMatchObject({
      status: "conflict",
      projection: { status: "conflict", revision: 2 },
    });
    const other = { ...authorization, decisionId: "other-decision" };
    const reused = event({ decisionId: other.decisionId, eventId: "event-2" });
    expect(host.ingest(other, reused)).toMatchObject({
      status: "conflict",
      conflictingDecisionId: authorization.decisionId,
      projection: { status: "conflict" },
    });
    expect(host.current(authorization)?.status).toBe("conflict");
    expect(host.current(other)?.status).toBe("conflict");
    const isolated = { ...authorization, scopeRef: "scope-b" };
    expect(host.ingest(isolated, event({ scopeRef: "scope-b" }))).toMatchObject({
      status: "applied",
    });
  });

  it("rejects uncommitted, malformed, foreign and wrong-policy input without changing state", () => {
    const host = summaryHost();
    const initial = host.ingest(authorization, event());
    const prior = host.current(authorization);
    for (const bad of [
      { ...event(), committed: false },
      { ...event(), grade: 100 },
      { ...event(), rawFindings: ["private"] },
      { ...event(), feedback: "é".repeat(1025) },
      { ...event(), revision: 0 },
      { ...event(), revision: 2, supersedesRevision: 2 },
      { ...event(), revision: 2 },
      { ...event(), schemaVersion: "unknown" },
    ]) {
      expect(projectCommittedSummary(authorization, prior, bad)).toEqual({
        status: "invalid_input",
      });
    }
    for (const bad of [
      event({ scopeRef: "foreign" }),
      event({ outcomeRef: "different" }),
      event({ sourcePolicyRevision: "unknown" }),
    ]) {
      expect(projectCommittedSummary(authorization, prior, bad)).toEqual({ status: "denied" });
    }
    expect(projectCommittedSummary({ ...authorization, consent: false }, prior, event())).toEqual({
      status: "denied",
    });
    expect(initial).toMatchObject({ status: "applied" });
    expect(host.current(authorization)).toEqual(prior);
  });

  it("allows only explicitly authorized policy changes and preserves monotonic revision", () => {
    const host = summaryHost();
    host.ingest(authorization, event());
    const nextAuth = { ...authorization, sourcePolicyRevision: "rubric-2" };
    const next = event({
      eventId: "event-2",
      revision: 2,
      supersedesRevision: 1,
      sourcePolicyRevision: "rubric-2",
    });
    expect(host.ingest(authorization, next)).toEqual({ status: "denied" });
    expect(host.ingest(nextAuth, next)).toMatchObject({
      status: "applied",
      projection: { revision: 2, sourcePolicyRevision: "rubric-2" },
    });
    expect(host.ingest(nextAuth, event())).toEqual({ status: "denied" });
  });
});
