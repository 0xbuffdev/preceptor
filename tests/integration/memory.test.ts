import { describe, expect, it, vi } from "vitest";
import {
  type HostPolicy,
  type MemoryFact,
  type MemoryPort,
  type ModelInput,
  type ModelPort,
  type ModelResponse,
  POLICY_REVISION,
  runInstruction,
} from "../../src/index";
import { scopedMemory } from "../fixtures/scoped-memory";

const attribution = { provider: "fixture", model: "offline" };
const host: HostPolicy = {
  policyRevision: POLICY_REVISION,
  sessionId: "session",
  mode: "guided_learning",
  grants: ["memory.recall", "memory.remember", "memory.forget"],
  consent: ["memory.recall", "memory.remember", "memory.forget"],
  installed: ["memory.recall", "memory.remember", "memory.forget"],
};
const request = { assistance: "generate", text: "Practice" };
const final = () => ({ kind: "final", attribution, text: "Advisory" }) as const;
const recall = (callId = "recall") => ({
  callId,
  operation: "memory.recall",
  arguments: {},
});
const forget = {
  callId: "forget",
  operation: "memory.forget",
  arguments: { factId: "seed", expectedRevision: 1 },
};
const remember = {
  callId: "remember",
  operation: "memory.remember",
  arguments: { kind: "observation", text: "Synthetic proposal" },
};
const tools = (...requests: unknown[]) => ({ kind: "tools", attribution, requests });

function model(...turns: ((input: ModelInput) => unknown)[]): ModelPort {
  let index = 0;
  return {
    ...attribution,
    generate: async (input) => (turns[index++]?.(input) ?? final()) as ModelResponse,
  };
}

const fact: MemoryFact = {
  factId: "seed",
  kind: "observation",
  text: "Synthetic recalled text",
  actor: "model",
  revision: 1,
  sourceRef: "source-original",
};

describe("memory session dispatch", () => {
  it("requires an authorized delivered revision and scrubs retracted text from future context", async () => {
    const store = scopedMemory();
    store.seed(fact);
    const memory = store.bind("session", "source-new");
    const adapter = model(
      (input) => {
        expect(input.tools.map((tool) => tool.operation)).toEqual(host.installed);
        return tools(recall());
      },
      (input) => {
        expect(input.context.toolResults[0]?.memory?.facts).toEqual([fact]);
        return tools(forget);
      },
      (input) => {
        expect(JSON.stringify(input.context)).not.toContain(fact.text);
        expect(input.context.toolResults[0]).toMatchObject({
          callId: "recall",
          memory: { facts: [], completeness: "complete" },
        });
        expect(input.context.toolResults[1]?.mutation).toMatchObject({ kind: "applied" });
        return final();
      },
    );
    const result = await runInstruction(host, request, { memory, model: adapter });
    expect(result.status).toBe("completed");
    expect(result.usage.memoryItems).toBe(1);
    expect(result.toolOutcomes).toMatchObject([
      { operation: "memory.recall", status: "completed" },
      { operation: "memory.forget", status: "completed", mutation: { kind: "applied" } },
    ]);
    expect(store.active()).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(fact.text);
  });

  it("preserves unrelated facts and recall provenance when forgetting one fact", async () => {
    const store = scopedMemory();
    const unrelated: MemoryFact = {
      ...fact,
      factId: "unrelated",
      text: "Independent preference",
      actor: "learner",
    };
    store.seed(fact);
    store.seed(unrelated);
    const memory = store.bind("session", "source-new");
    const result = await runInstruction(
      host,
      { ...request, limits: { memoryItems: 2 } },
      {
        memory,
        model: model(
          () => tools(recall()),
          (input) => {
            expect(input.context.toolResults[0]?.memory?.facts).toEqual([fact, unrelated]);
            return tools(forget);
          },
          (input) => {
            expect(input.context.toolResults[0]).toMatchObject({
              callId: "recall",
              status: "completed",
              memory: { facts: [unrelated], completeness: "complete" },
            });
            expect(input.context.toolResults[1]?.mutation).toMatchObject({ kind: "applied" });
            expect(JSON.stringify(input.context)).not.toContain(fact.text);
            expect(input.remaining.memoryItems).toBe(0);
            return final();
          },
        ),
      },
    );
    expect(result.status).toBe("completed");
    expect(result.usage.memoryItems).toBe(2);
    expect(store.active()).toEqual([unrelated]);
  });

  it("replaces superseded facts with the recalled learner revision without refunding usage", async () => {
    const store = scopedMemory();
    const unrelated: MemoryFact = { ...fact, factId: "other", text: "Other fact" };
    store.seed(fact);
    store.seed(unrelated);
    const memory = store.bind("session", "source-new");
    const corrected = { ...fact, revision: 2, actor: "learner", text: "Learner correction" };
    const result = await runInstruction(host, request, {
      memory,
      model: model(
        () => tools(recall()),
        () => {
          store.learnerEdit(fact.factId, corrected.text);
          return tools({
            ...recall("newer"),
            arguments: { topic: corrected.text },
          });
        },
        (input) => {
          expect(input.context.toolResults[0]).toMatchObject({
            callId: "recall",
            memory: { facts: [unrelated], completeness: "complete" },
          });
          expect(input.context.toolResults[1]).toMatchObject({
            callId: "newer",
            memory: { facts: [corrected], completeness: "complete" },
          });
          expect(JSON.stringify(input.context)).not.toContain(fact.text);
          return final();
        },
      ),
    });
    expect(result.status).toBe("completed");
    expect(result.usage.memoryItems).toBe(3);
  });

  it("invalidates a previously delivered revision when a newer recall precedes a mutation in one batch", async () => {
    const store = scopedMemory();
    store.seed(fact);
    const port = store.bind("session", "source-new");
    const memory = { ...port, forget: vi.fn(port.forget) };
    const result = await runInstruction(host, request, {
      memory,
      model: model(
        () => tools(recall()),
        () => {
          store.learnerEdit(fact.factId, "Corrected");
          return tools(recall("newer"), forget);
        },
      ),
    });
    expect(result.toolOutcomes[2]?.reason).toBe("memory_not_eligible");
    expect(memory.forget).not.toHaveBeenCalled();
  });

  it("rejects same-batch guesses, forged authority and learner-owned targets without mutation", async () => {
    const store = scopedMemory();
    store.seed({ ...fact, actor: "learner" });
    const port = store.bind("session", "source");
    const memory = { ...port, forget: vi.fn(port.forget), remember: vi.fn(port.remember) };
    const adapter = model(
      () =>
        tools(
          recall(),
          forget,
          { ...remember, arguments: { ...remember.arguments, actor: "learner" } },
          { ...recall("scope"), arguments: { scope: "other" } },
        ),
      () => tools({ ...forget, callId: "after" }),
    );
    const result = await runInstruction(host, request, { memory, model: adapter });
    expect(result.status).toBe("incomplete_context");
    expect(result.toolOutcomes.map((entry) => entry.reason)).toEqual([
      undefined,
      "memory_not_eligible",
      "invalid_arguments",
      "invalid_arguments",
      "memory_not_eligible",
    ]);
    expect(memory.forget).not.toHaveBeenCalled();
    expect(memory.remember).not.toHaveBeenCalled();
  });

  it("honors missing ports, consent and assessment lock", async () => {
    const recallPort = vi.fn<NonNullable<MemoryPort["recall"]>>(async () => ({
      kind: "facts",
      facts: [],
      completeness: "complete",
    }));
    const memory = { recall: recallPort };
    const adapter = model((input) => {
      expect(input.tools).toEqual([]);
      return tools(recall());
    });
    const denied = await runInstruction({ ...host, consent: [] }, request, {
      memory,
      model: adapter,
    });
    expect(denied.toolOutcomes[0]?.reason).toBe("not_permitted");
    const absent = await runInstruction(host, request, { model: model(() => tools(recall())) });
    expect(absent.toolOutcomes[0]?.reason).toBe("not_installed");
    const generate = vi.fn(async () => final());
    expect(
      await runInstruction({ ...host, mode: "assessment_locked" }, request, {
        memory,
        model: { ...attribution, generate },
      }),
    ).toMatchObject({ status: "completed", plan: { capabilities: [] } });
    expect(recallPort).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });

  it("bounds aggregate recall count, fact envelope bytes and zero limits before invocation", async () => {
    const recallPort = vi.fn<NonNullable<MemoryPort["recall"]>>(async () => ({
      kind: "facts",
      facts: [fact],
      completeness: "complete",
    }));
    const memory = { recall: recallPort };
    const exhausted = await runInstruction(
      host,
      { ...request, limits: { memoryItems: 1 } },
      {
        memory,
        model: model(
          () => tools(recall()),
          () => tools(recall("again")),
        ),
      },
    );
    expect(exhausted).toMatchObject({ status: "limit_exhausted", reason: "memoryItems" });
    expect(recallPort).toHaveBeenCalledTimes(1);
    const oversized = await runInstruction(
      host,
      { ...request, limits: { memoryFactBytes: 16 } },
      { memory, model: model(() => tools(recall())) },
    );
    expect(oversized).toMatchObject({ status: "limit_exhausted", reason: "memoryFactBytes" });
    const zero = await runInstruction(
      host,
      { ...request, limits: { memoryItems: 0 } },
      { memory, model: model(() => tools(recall())) },
    );
    expect(zero).toMatchObject({ status: "limit_exhausted", reason: "memoryItems" });
    expect(recallPort).toHaveBeenCalledTimes(2);
  });

  it("reports unavailable and malformed recall without disclosing raw data", async () => {
    for (const response of [
      { kind: "unavailable", reason: "unavailable" },
      { kind: "facts", completeness: "complete", facts: [{ ...fact, actor: "host" }] },
      { kind: "facts", completeness: "complete", facts: [fact, fact] },
    ]) {
      const memory: MemoryPort = {
        recall: async () => response as Awaited<ReturnType<NonNullable<MemoryPort["recall"]>>>,
      };
      const result = await runInstruction(host, request, {
        memory,
        model: model(
          () => tools(recall()),
          (input) => {
            expect(input.context.toolResults[0]?.memory).toBeUndefined();
            return final();
          },
        ),
      });
      expect(result.status).toBe("incomplete_context");
      expect(JSON.stringify(result)).not.toContain(fact.text);
    }
  });

  it("preserves committed admission when generation fails, and never retries mutation", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source");
    const memory = { ...port, remember: vi.fn(port.remember) };
    const result = await runInstruction(host, request, {
      memory,
      model: model(
        () => tools(remember),
        () => {
          throw new Error("Private provider exception");
        },
      ),
    });
    expect(result.status).toBe("unavailable");
    expect(result.toolOutcomes[0]?.mutation).toMatchObject({ kind: "applied" });
    expect(memory.remember).toHaveBeenCalledTimes(1);
    expect(store.active()).toMatchObject([{ actor: "model", text: remember.arguments.text }]);
    expect(JSON.stringify(result)).not.toContain("Private provider exception");
  });

  it("lets the host reject stale edits and revoked consent after a valid recall", async () => {
    const store = scopedMemory();
    store.seed(fact);
    const memory = store.bind("session", "source");
    const result = await runInstruction(host, request, {
      memory,
      model: model(
        () => tools(recall()),
        () => {
          store.learnerEdit(fact.factId, "Corrected");
          return tools(forget);
        },
      ),
    });
    expect(result.toolOutcomes[1]?.mutation).toEqual({ kind: "declined", reason: "conflict" });
    expect(store.active()[0]?.actor).toBe("learner");
  });
});
