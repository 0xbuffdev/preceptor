import { describe, expect, it, vi } from "vitest";
import {
  type HostPolicy,
  type MemoryLifecyclePort,
  POLICY_REVISION,
  runInstruction,
  SESSION_LIMITS,
} from "../../src/index";
import { Budget } from "../../src/session/budget";
import { snapshot } from "../../src/validation/data";
import { authorization, event, summaryHost } from "../fixtures/committed-summary";
import { scopedMemory } from "../fixtures/scoped-memory";

describe("standalone acceptance invariants", () => {
  it("accounts exact JSON UTF-8 envelopes and enforces the narrowest output ceiling", () => {
    for (const text of ["", "ASCII", "é", "😀", "\n\"\\", "\ud800"]) {
      for (const count of [1, 8, 64]) {
        const value = { text: text.repeat(count), nested: [true, null, 42] };
        const bytes = Buffer.byteLength(JSON.stringify(value));
        expect(snapshot(value, bytes).bytes).toBe(bytes);
        expect(() => snapshot(value, bytes - 1)).toThrow();
        const budget = new Budget({
          ...SESSION_LIMITS,
          responseBytes: bytes,
          outputBytes: bytes * 2,
        });
        budget.modelResponse(value);
        expect(budget.remaining(0).outputBytes).toBe(bytes);
        budget.modelResponse(value);
        expect(budget.usage().modelOutputBytes).toBe(bytes * 2);
        expect(() => budget.modelResponse(value)).toThrow();
        expect(budget.usage().modelOutputBytes).toBe(bytes * 2);
      }
    }
  });

  it("keeps the latest authorized full snapshot for every delivery order", () => {
    const events = [
      event(),
      event({ eventId: "event-2", revision: 2, supersedesRevision: 1 }),
      event({
        eventId: "event-3",
        revision: 3,
        supersedesRevision: 2,
        disposition: "revoked",
      }),
    ] as const;
    for (const order of [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ] as const) {
      const host = summaryHost();
      let revision = 0;
      for (const index of order) {
        host.ingest(authorization, events[index]);
        revision = Math.max(revision, events[index].revision);
        expect(host.current(authorization)?.revision).toBe(revision);
      }
      for (const input of events) host.ingest(authorization, input);
      expect(host.current(authorization)).toMatchObject({ revision: 3, status: "revoked" });
      expect(host.current(authorization)).not.toHaveProperty("summary");
      expect(host.ledger).toEqual({ authoritative: "untouched" });
    }
  });

  it("keeps authenticated export and deletion outside the session and model registry", async () => {
    const store = scopedMemory();
    const other = scopedMemory();
    const fact = {
      factId: "fact-a",
      revision: 1,
      actor: "learner",
      kind: "preference",
      sourceRef: "source-a",
      text: "Synthetic private-data canary",
    } as const;
    store.seed(fact);
    other.seed({ ...fact, text: "Other scope" });
    let authorized = true;
    // A bounded single-page synthetic host fixture, not a production rights implementation.
    const lifecycle: MemoryLifecyclePort = {
      exportPage: vi.fn(async (query, signal) => {
        const facts = store.active();
        if (
          !authorized ||
          signal.aborted ||
          query.cursor !== undefined ||
          !Number.isSafeInteger(query.limit) ||
          query.limit < facts.length ||
          query.limit < 1 ||
          query.limit > 32
        ) {
          return { kind: "unavailable" } as const;
        }
        return { kind: "page", facts } as const;
      }),
      deleteFact: vi.fn(async (request, signal) => {
        if (!authorized || signal.aborted) return { kind: "denied" } as const;
        const current = store.active().find((entry) => entry.factId === request.factId);
        if (!current || current.revision !== request.expectedRevision) {
          return { kind: "conflict" } as const;
        }
        store.learnerDelete(current.factId);
        return { kind: "accepted" } as const;
      }),
    };
    const signal = new AbortController().signal;
    const host: HostPolicy = {
      policyRevision: POLICY_REVISION,
      sessionId: "synthetic",
      mode: "guided_learning",
      grants: [],
      consent: [],
      installed: [],
    };
    const request = { assistance: "generate", text: "Export or delete memory" } as const;
    const generate = vi.fn();
    // Structural typing permits extra fields on variables; runtime validation must reject them.
    const forgedPorts = {
      lifecycle,
      model: { provider: "fixture", model: "offline", generate },
    };
    expect(await runInstruction(host, request, forgedPorts)).toMatchObject({
      status: "invalid_input",
    });
    expect(generate).not.toHaveBeenCalled();
    expect(lifecycle.exportPage).not.toHaveBeenCalled();
    expect(lifecycle.deleteFact).not.toHaveBeenCalled();

    expect(await lifecycle.exportPage({ limit: 1 }, signal)).toEqual({
      kind: "page",
      facts: [fact],
    });
    expect(
      await lifecycle.deleteFact({ factId: fact.factId, expectedRevision: 2 }, signal),
    ).toEqual({ kind: "conflict" });
    expect(
      await lifecycle.deleteFact({ factId: fact.factId, expectedRevision: 1 }, signal),
    ).toEqual({ kind: "accepted" });
    expect(await lifecycle.exportPage({ limit: 1 }, signal)).toEqual({ kind: "page", facts: [] });
    expect(other.active()).toEqual([{ ...fact, text: "Other scope" }]);
    authorized = false;
    expect(await lifecycle.exportPage({ limit: 1 }, signal)).toEqual({ kind: "unavailable" });
    expect(
      await lifecycle.deleteFact({ factId: fact.factId, expectedRevision: 1 }, signal),
    ).toEqual({ kind: "denied" });
  });
});
