import { describe, expect, it, vi } from "vitest";
import {
  type HostPolicy,
  type ModelPort,
  type ModelResponse,
  POLICY_REVISION,
  projectCommittedSummary,
  runInstruction,
  type SummaryReadPort,
} from "../../src/index";
import { admitted, authorization, event } from "../fixtures/committed-summary";

const host: HostPolicy = {
  sessionId: "summary-session",
  policyRevision: POLICY_REVISION,
  mode: "guided_learning",
  grants: [],
  consent: [],
  installed: [],
};
const request = { assistance: "generate", text: "Explain feedback" };
const options = { summary: { ...authorization, revision: 1 } };
const attribution = { provider: "fixture", model: "offline" };
const final = { kind: "final", attribution, text: "Advisory" } as const;

function model(generate: ModelPort["generate"] = async () => final): ModelPort {
  return { ...attribution, generate };
}

describe("host-only committed summary context", () => {
  it("reads one authorized active snapshot without exposing scope or ingestion to the model", async () => {
    const projection = admitted();
    const read = vi.fn<SummaryReadPort>(async (auth, maxBytes) => {
      expect(auth).toEqual(options.summary);
      expect(maxBytes).toBe(16_448);
      return { kind: "projection", projection };
    });
    const adapter = model(async (input) => {
      expect(input.context.committedSummary).toEqual({
        status: "available",
        summary: projection.status === "active" ? projection.summary : undefined,
      });
      expect(input.tools).toEqual([]);
      expect(JSON.stringify(input)).not.toContain(authorization.scopeRef);
      expect(JSON.stringify(input)).not.toContain("eventDigest");
      return final;
    });
    const result = await runInstruction(host, request, { model: adapter, summary: read }, options);
    expect(result).toMatchObject({
      status: "completed",
      provenance: {
        summaryStatus: "available",
        summary: {
          decisionId: authorization.decisionId,
          sourceRef: authorization.sourceRef,
          revision: 1,
          sourcePolicyRevision: authorization.sourcePolicyRevision,
        },
      },
      usage: { modelRequests: 1, toolAttempts: 0 },
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain("Safe feedback");
  });

  it("never reads for locked or plan-only sessions, missing consent or invalid learner input", async () => {
    const read = vi.fn<SummaryReadPort>(async () => ({
      kind: "projection",
      projection: admitted(),
    }));
    const generate = vi.fn(async () => final);
    const ports = { model: model(generate), summary: read };
    const locked = await runInstruction(
      { ...host, mode: "assessment_locked" },
      request,
      ports,
      options,
    );
    expect(locked).toMatchObject({
      status: "completed",
      plan: { capabilities: [] },
      provenance: { summaryStatus: "denied" },
    });
    expect(locked.provenance).not.toHaveProperty("summary");
    expect(generate).not.toHaveBeenCalled();
    expect(
      await runInstruction(host, { ...request, assistance: "plan" }, ports, options),
    ).toMatchObject({ status: "completed" });
    expect(
      await runInstruction(host, { ...request, summary: options.summary }, ports, options),
    ).toMatchObject({ status: "invalid_input" });
    const denied = await runInstruction(host, request, ports, {
      summary: { ...options.summary, consent: false },
    });
    expect(denied).toMatchObject({
      status: "incomplete_context",
      provenance: { summaryStatus: "denied" },
    });
    expect(denied.provenance).not.toHaveProperty("summary");
    expect(read).not.toHaveBeenCalled();
  });

  it("withholds mismatched, unavailable, revoked and conflicting summaries", async () => {
    const projection = admitted();
    const revocation = event({
      revision: 2,
      supersedesRevision: 1,
      disposition: "revoked",
    });
    const revoked = admitted(revocation);
    const conflict = {
      ...revoked,
      status: "conflict",
    } as const;
    for (const [response, revision, status] of [
      [{ kind: "projection", projection: { ...projection, scopeRef: "other" } }, 1, "denied"],
      [{ kind: "projection", projection }, 2, "stale"],
      [{ kind: "projection", projection: revoked }, 2, "revoked"],
      [{ kind: "projection", projection: conflict }, 2, "conflict"],
      [{ kind: "unavailable", reason: "unavailable" }, 1, "unavailable"],
      [{ kind: "projection", projection: { ...projection, rawCases: ["secret"] } }, 1, "malformed"],
    ] as const) {
      const read: SummaryReadPort = async () => response as Awaited<ReturnType<SummaryReadPort>>;
      const adapter = model(async (input) => {
        expect(input.context.committedSummary).toEqual({ status });
        expect(JSON.stringify(input)).not.toContain("Safe feedback");
        return final;
      });
      const result = await runInstruction(
        host,
        request,
        { model: adapter, summary: read },
        { summary: { ...authorization, revision } },
      );
      expect(result).toMatchObject({
        status: "incomplete_context",
        reason: "summary_context_incomplete",
        provenance: { summaryStatus: status },
      });
      expect(result.provenance).not.toHaveProperty("summary");
    }
  });

  it("rejects attempted model ingestion and retains the advisory-only boundary", async () => {
    const read = vi.fn<SummaryReadPort>(async () => ({
      kind: "projection",
      projection: admitted(),
    }));
    let turns = 0;
    const adapter = model(async () =>
      turns++ === 0
        ? ({
            kind: "tools",
            attribution,
            requests: [
              { callId: "forged", operation: "summary.ingest", arguments: event() },
              { callId: "grade", operation: "grade.write", arguments: {} },
            ],
          } as unknown as ModelResponse)
        : final,
    );
    const result = await runInstruction(
      { ...host, mode: "defense_preparation" },
      request,
      { model: adapter, summary: read },
      options,
    );
    expect(result.status).toBe("incomplete_context");
    expect(result.toolOutcomes.map((entry) => entry.reason)).toEqual([
      "unknown_operation",
      "unknown_operation",
    ]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("works without summaries and reports an explicitly requested missing adapter", async () => {
    expect(await runInstruction(host, request, { model: model() })).toMatchObject({
      status: "completed",
    });
    expect(await runInstruction(host, request, { model: model() }, options)).toMatchObject({
      status: "incomplete_context",
      provenance: { summaryStatus: "unavailable" },
    });
  });

  it("round-trips maximum escaped identifiers and feedback through admission, replay and read", async () => {
    const escaped = (label: string) => label + "\\".repeat(256 - label.length);
    const auth = {
      scopeRef: escaped("scope"),
      decisionId: escaped("decision"),
      sourceRef: escaped("source"),
      courseRef: escaped("course"),
      outcomeRef: escaped("outcome"),
      sourcePolicyRevision: escaped("policy"),
      consent: true,
    };
    const input = event({
      scopeRef: auth.scopeRef,
      decisionId: auth.decisionId,
      sourceRef: auth.sourceRef,
      courseRef: auth.courseRef,
      outcomeRef: auth.outcomeRef,
      sourcePolicyRevision: auth.sourcePolicyRevision,
      eventId: escaped("event"),
      feedback: '"\\'.repeat(1024),
    });
    const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    expect(size(input)).toBeLessThanOrEqual(8192);
    const first = projectCommittedSummary(auth, undefined, input);
    expect(first.status).toBe("applied");
    if (!("projection" in first)) throw new Error("Fixture admission failed");
    const projection = first.projection;
    expect(size(projection)).toBeGreaterThan(8192);
    expect(projectCommittedSummary(auth, projection, input, first.receipt)).toEqual({
      status: "duplicate",
      projection,
    });
    const response = { kind: "projection", projection } as const;
    const read = vi.fn<SummaryReadPort>(async () => response);
    const generate = vi.fn<ModelPort["generate"]>(async (modelInput) => {
      expect(modelInput.context.committedSummary).toMatchObject({
        status: "available",
        summary: { feedback: input.feedback },
      });
      return final;
    });
    const ports = { summary: read, model: model(generate) };
    const opts = { summary: { ...auth, revision: 1 } };
    const result = await runInstruction(host, request, ports, opts);
    expect(result.status).toBe("completed");
    expect(size(response)).toBeLessThanOrEqual(read.mock.calls[0]?.[1] ?? 0);
    expect(generate).toHaveBeenCalledTimes(1);
    const narrow = await runInstruction(host, request, ports, {
      ...opts,
      limits: { contextBytes: size(response) - 1 },
    });
    expect(narrow).toMatchObject({ status: "limit_exhausted", reason: "contextBytes" });
    expect(read.mock.calls[1]?.[1]).toBe(size(response) - 1);
    expect(narrow.provenance).not.toHaveProperty("summary");
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("records the exact delivered reference even when generation fails", async () => {
    for (const revision of [1, 2]) {
      const auth = {
        ...authorization,
        decisionId: `decision-${revision}`,
        sourceRef: `source-${revision}`,
        sourcePolicyRevision: `policy-${revision}`,
      };
      const projection = admitted(
        event({
          decisionId: auth.decisionId,
          sourceRef: auth.sourceRef,
          sourcePolicyRevision: auth.sourcePolicyRevision,
          revision,
          ...(revision > 1 ? { supersedesRevision: 1 } : {}),
        }),
        auth,
      );
      const read: SummaryReadPort = async () => ({ kind: "projection", projection });
      const generate = model(async () => {
        if (revision === 2) throw new Error("Provider failure");
        return final;
      });
      const result = await runInstruction(
        host,
        request,
        { summary: read, model: generate },
        { summary: { ...auth, revision } },
      );
      expect(result.status).toBe(revision === 1 ? "completed" : "unavailable");
      expect(result.provenance.summary).toEqual({
        decisionId: auth.decisionId,
        sourceRef: auth.sourceRef,
        revision,
        sourcePolicyRevision: auth.sourcePolicyRevision,
      });
      expect(result.provenance.summaryStatus).toBe("available");
      expect(result.usage.modelRequests).toBe(1);
    }
  });

  it("does not record delivery when an active read cannot fit the first model envelope", async () => {
    const longRequest = { ...request, text: "x".repeat(2000) };
    const baseline = await runInstruction(host, longRequest, { model: model() });
    expect(baseline.status).toBe("completed");
    const read = vi.fn<SummaryReadPort>(async () => ({
      kind: "projection",
      projection: admitted(),
    }));
    const generate = vi.fn(async () => final);
    const result = await runInstruction(
      host,
      longRequest,
      { summary: read, model: model(generate) },
      { ...options, limits: { contextBytes: baseline.usage.contextBytes + 32 } },
    );
    expect(result).toMatchObject({
      status: "limit_exhausted",
      reason: "contextBytes",
      provenance: { summaryStatus: "not_delivered" },
      usage: { modelRequests: 0 },
    });
    expect(result.provenance).not.toHaveProperty("summary");
    expect(read).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
  });

  it("enforces byte limits and discards late results after cancellation", async () => {
    const projection = { ...admitted(), extra: "x".repeat(17_000) };
    const oversized = vi.fn<SummaryReadPort>(async () => ({
      kind: "projection",
      projection,
    }));
    const generate = vi.fn(async () => final);
    const ports = { model: model(generate), summary: oversized };
    expect(await runInstruction(host, request, ports, options)).toMatchObject({
      status: "limit_exhausted",
      reason: "contextBytes",
    });
    expect(generate).not.toHaveBeenCalled();
    const abort = new AbortController();
    const read: SummaryReadPort = async (_auth, _bytes, signal) => {
      abort.abort();
      expect(signal.aborted).toBe(true);
      return { kind: "projection", projection: admitted() };
    };
    const cancelled = await runInstruction(
      host,
      request,
      { model: model(generate), summary: read },
      { ...options, signal: abort.signal },
    );
    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.provenance).not.toHaveProperty("summary");
    expect(generate).not.toHaveBeenCalled();
  });
});
