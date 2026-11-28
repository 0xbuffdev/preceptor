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
