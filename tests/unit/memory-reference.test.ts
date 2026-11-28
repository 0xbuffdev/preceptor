import { describe, expect, it } from "vitest";
import type { MemoryInvocation, MemoryProposal } from "../../src/index";
import { scopedMemory } from "../fixtures/scoped-memory";

const signal = () => new AbortController().signal;
const invocation = (attempt = 1, sessionId = "session"): MemoryInvocation => ({
  sessionId,
  attempt,
  maxFactBytes: 2048,
});
const create: MemoryProposal = {
  action: "create",
  kind: "observation",
  text: "Synthetic observation",
};

describe("host memory reference contract", () => {
  it("scopes active facts and checks identical and conflicting operation replay atomically", async () => {
    const first = scopedMemory();
    const second = scopedMemory();
    const a = first.bind("session", "source-a");
    const b = second.bind("session", "source-b");
    const [left, right] = await Promise.all([
      a.remember(create, invocation(), signal()),
      a.remember(create, invocation(), signal()),
    ]);
    expect(left).toEqual(right);
    expect(left.kind).toBe("applied");
    expect(first.active()).toHaveLength(1);
    expect(first.active()[0]?.actor).toBe("model");
    expect(await a.remember({ ...create, text: "Different" }, invocation(), signal())).toEqual({
      kind: "declined",
      reason: "conflict",
    });
    expect(await b.recall({ limit: 32, maxFactBytes: 2048 }, signal())).toEqual({
      kind: "facts",
      facts: [],
      completeness: "complete",
    });
    expect(await a.remember(create, invocation(2, "other"), signal())).toEqual({
      kind: "declined",
      reason: "denied",
    });
  });

  it("never allocates a seeded or previously retired fact identity", async () => {
    const store = scopedMemory();
    const learner = {
      factId: "fact-1",
      kind: "preference",
      actor: "learner",
      revision: 2,
      sourceRef: "learner-source",
      text: "Learner preference",
    } as const;
    store.seed(learner);
    store.seed({ ...learner, factId: "fact-2", sourceRef: "deleted-source" });
    store.learnerDelete("fact-2");
    store.rebuild();
    const port = store.bind("session", "source-a");
    const result = await port.remember(create, invocation(), signal());
    expect(result).toMatchObject({ kind: "applied", factId: "fact-3", revision: 1 });
    expect(store.active()).toMatchObject([learner, { factId: "fact-3", actor: "model" }]);
    expect(() => store.seed(learner)).toThrow();
    expect(() => store.seed({ ...learner, factId: "fact-2" })).toThrow();
  });

  it("reserves declined operation identities even if later state would allow the request", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source-a");
    const stale: MemoryProposal = {
      action: "update",
      factId: "later",
      expectedRevision: 1,
      kind: "observation",
      text: "New text",
    };
    const first = await port.remember(stale, invocation(), signal());
    expect(first).toEqual({ kind: "declined", reason: "conflict" });
    store.seed({
      factId: "later",
      revision: 1,
      actor: "model",
      kind: "observation",
      sourceRef: "source-b",
      text: "Original text",
    });
    expect(await port.remember(stale, invocation(), signal())).toEqual(first);
    expect(await port.remember(create, invocation(), signal())).toEqual(first);
    expect(store.active()).toMatchObject([{ revision: 1, text: "Original text" }]);

    const tooSmall = { ...invocation(2), maxFactBytes: 1 };
    const denied = await port.remember(create, tooSmall, signal());
    expect(denied).toEqual({ kind: "declined", reason: "denied" });
    expect(await port.remember(create, invocation(2), signal())).toEqual(denied);
    expect(await port.remember({ ...create, text: "Other" }, invocation(2), signal())).toEqual({
      kind: "declined",
      reason: "conflict",
    });
    expect(store.active()).toHaveLength(1);
  });

  it("suppresses declined receipt replay after target deletion and prioritizes revoked consent", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source-a");
    store.seed({
      factId: "target",
      revision: 2,
      actor: "learner",
      kind: "observation",
      sourceRef: "source-b",
      text: "Learner text",
    });
    const stale: MemoryProposal = {
      action: "update",
      factId: "target",
      expectedRevision: 1,
      kind: "observation",
      text: "Stale text",
    };
    expect(await port.remember(stale, invocation(), signal())).toEqual({
      kind: "declined",
      reason: "conflict",
    });
    store.learnerDelete("target");
    store.rebuild();
    expect(await port.remember(stale, invocation(), signal())).toEqual({
      kind: "declined",
      reason: "suppressed",
    });
    expect(await port.remember(create, invocation(), signal())).toEqual({
      kind: "declined",
      reason: "suppressed",
    });
    store.revoke();
    expect(await port.remember(stale, invocation(), signal())).toEqual({
      kind: "declined",
      reason: "revoked",
    });
    expect(store.active()).toEqual([]);
  });

  it("checks a delayed model revision against the current learner-edited revision", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source-a");
    const created = await port.remember(create, invocation(), signal());
    if (created.kind !== "applied") throw new Error("Fixture admission failed");
    const target = { factId: created.factId, expectedRevision: created.revision };
    store.learnerEdit(created.factId, "Learner correction");
    expect(
      await port.remember(
        { ...target, action: "update", kind: "observation", text: "Stale" },
        invocation(2),
        signal(),
      ),
    ).toEqual({ kind: "declined", reason: "conflict" });
    expect(await port.forget({ ...target, expectedRevision: 2 }, invocation(3), signal())).toEqual({
      kind: "declined",
      reason: "denied",
    });
    expect(store.active()).toMatchObject([{ actor: "learner", text: "Learner correction" }]);
  });

  it("suppresses deleted source replay, including new operation IDs and rebuilt caches", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source-a");
    const created = await port.remember(create, invocation(), signal());
    if (created.kind !== "applied") throw new Error("Fixture admission failed");
    store.learnerDelete(created.factId);
    store.rebuild();
    for (const attempt of [1, 2]) {
      expect(await port.remember(create, invocation(attempt), signal())).toEqual({
        kind: "declined",
        reason: "suppressed",
      });
    }
    expect(store.active()).toEqual([]);
    store.revoke();
    store.renew();
    expect(await port.remember(create, invocation(3), signal())).toEqual({
      kind: "declined",
      reason: "revoked",
    });
    const fresh = store.bind("fresh", "source-new");
    expect(await fresh.remember(create, invocation(1, "fresh"), signal())).toMatchObject({
      kind: "applied",
    });
  });

  it("retracts only active model revisions and does not recreate a forgotten fact", async () => {
    const store = scopedMemory();
    const port = store.bind("session", "source-a");
    const created = await port.remember(create, invocation(), signal());
    if (created.kind !== "applied") throw new Error("Fixture admission failed");
    const request = { factId: created.factId, expectedRevision: created.revision };
    const receipt = await port.forget(request, invocation(2), signal());
    expect(receipt).toMatchObject({ kind: "applied", revision: 2 });
    expect(await port.forget(request, invocation(2), signal())).toEqual(receipt);
    expect(await port.remember(create, invocation(3), signal())).toEqual({
      kind: "declined",
      reason: "suppressed",
    });
    expect(store.active()).toEqual([]);
  });
});
