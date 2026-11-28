import { describe, expect, it, vi } from "vitest";
import {
  type HostPolicy,
  type ModelPort,
  type ModelResponse,
  POLICY_REVISION,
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
      expect(maxBytes).toBeLessThanOrEqual(8192);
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
      provenance: { summaryStatus: "available" },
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
    expect(locked).toMatchObject({ status: "completed", plan: { capabilities: [] } });
    expect(generate).not.toHaveBeenCalled();
    expect(
      await runInstruction(host, { ...request, assistance: "plan" }, ports, options),
    ).toMatchObject({ status: "completed" });
    expect(
      await runInstruction(host, { ...request, summary: options.summary }, ports, options),
    ).toMatchObject({ status: "invalid_input" });
    expect(
      await runInstruction(host, request, ports, {
        summary: { ...options.summary, consent: false },
      }),
    ).toMatchObject({ status: "incomplete_context", provenance: { summaryStatus: "denied" } });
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

  it("enforces byte limits and discards late results after cancellation", async () => {
    const projection = { ...admitted(), extra: "x".repeat(9000) };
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
    expect(generate).not.toHaveBeenCalled();
  });
});
