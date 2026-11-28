import { createHash } from "node:crypto";
import type {
  MemoryFact,
  MemoryForgetRequest,
  MemoryInvocation,
  MemoryMutationResponse,
  MemoryPort,
  MemoryProposal,
} from "../../src/index";

type Receipt = {
  readonly fingerprint: string;
  readonly response: MemoryMutationResponse;
  readonly source: string;
  readonly targetId?: string;
};

function declined(
  reason: Extract<MemoryMutationResponse, { kind: "declined" }>["reason"],
): MemoryMutationResponse {
  return { kind: "declined", reason };
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

/**
 * Synthetic reference fixture. One store instance represents one authenticated
 * scope. All checks and state changes occur synchronously before returning.
 * It is not a production storage or erasure implementation.
 */
export function scopedMemory() {
  const facts = new Map<string, MemoryFact>();
  const lineage = new Map<string, Set<string>>();
  const receipts = new Map<string, Receipt>();
  const suppressed = new Set<string>();
  const usedFactIds = new Set<string>();
  const suppressedOperations = new Set<string>();
  let epoch = 1;
  let consent = true;
  let nextFact = 1;

  function addLineage(factId: string, source: string) {
    const sources = lineage.get(factId) ?? new Set<string>();
    sources.add(source);
    lineage.set(factId, sources);
  }

  function retract(factId: string) {
    const sources = lineage.get(factId) ?? new Set<string>();
    for (const source of sources) suppressed.add(source);
    for (const [operation, receipt] of receipts) {
      if (
        sources.has(receipt.source) ||
        receipt.targetId === factId ||
        (receipt.response.kind === "applied" && receipt.response.factId === factId)
      ) {
        receipts.delete(operation);
        suppressedOperations.add(operation);
      }
    }
    facts.delete(factId);
    lineage.delete(factId);
  }

  function bind(sessionId: string, source: string): Required<MemoryPort> {
    const boundEpoch = epoch;
    const authorized = (signal: AbortSignal) => consent && boundEpoch === epoch && !signal.aborted;

    function mutate(
      operation: "remember" | "forget",
      request: MemoryProposal | MemoryForgetRequest,
      invocation: MemoryInvocation,
      signal: AbortSignal,
    ): MemoryMutationResponse {
      if (!authorized(signal)) return declined("revoked");
      if (
        invocation.sessionId !== sessionId ||
        !Number.isSafeInteger(invocation.attempt) ||
        invocation.attempt < 1
      )
        return declined("denied");

      // The host binding, not model-supplied callId, supplies durable identity.
      const operationId = JSON.stringify([boundEpoch, source, sessionId, invocation.attempt]);
      if (suppressedOperations.has(operationId)) return declined("suppressed");
      if (operation === "remember" && suppressed.has(source)) return declined("suppressed");
      const digest = fingerprint({ operation, request });
      const prior = receipts.get(operationId);
      if (prior) return prior.fingerprint === digest ? { ...prior.response } : declined("conflict");

      const targetId = "factId" in request ? request.factId : undefined;
      if (targetId && usedFactIds.has(targetId) && !facts.has(targetId)) {
        suppressedOperations.add(operationId);
        return declined("suppressed");
      }

      const commit = (response: MemoryMutationResponse): MemoryMutationResponse => {
        receipts.set(operationId, {
          fingerprint: digest,
          response,
          source,
          ...(targetId ? { targetId } : {}),
        });
        return { ...response };
      };
      const reject = (
        reason: Extract<MemoryMutationResponse, { kind: "declined" }>["reason"],
      ) => commit(declined(reason));

      let response: MemoryMutationResponse;
      if (operation === "remember" && "action" in request && request.action === "create") {
        let factId = `fact-${nextFact++}`;
        while (usedFactIds.has(factId)) factId = `fact-${nextFact++}`;
        const fact: MemoryFact = {
          factId,
          kind: request.kind,
          text: request.text,
          actor: "model",
          revision: 1,
          sourceRef: source,
        };
        if (bytes(fact) > invocation.maxFactBytes) return reject("denied");
        usedFactIds.add(factId);
        facts.set(factId, fact);
        addLineage(factId, source);
        response = { kind: "applied", factId, revision: 1, operationId };
      } else if ("factId" in request) {
        const current = facts.get(request.factId);
        if (!current || current.revision !== request.expectedRevision) return reject("conflict");
        if (current.actor !== "model") return reject("denied");
        const revision = current.revision + 1;
        if (!Number.isSafeInteger(revision)) return reject("conflict");
        if (operation === "forget") {
          addLineage(current.factId, source);
          retract(current.factId);
        } else if ("action" in request && request.action === "update") {
          const fact: MemoryFact = {
            ...current,
            kind: request.kind,
            text: request.text,
            revision,
            sourceRef: source,
          };
          if (bytes(fact) > invocation.maxFactBytes) return reject("denied");
          facts.set(current.factId, fact);
          addLineage(current.factId, source);
        } else {
          return reject("denied");
        }
        response = { kind: "applied", factId: current.factId, revision, operationId };
      } else {
        return reject("denied");
      }
      return commit(response);
    }

    return {
      recall: async (query, signal) => {
        if (!authorized(signal)) return { kind: "unavailable", reason: "denied" };
        const selected = [...facts.values()].filter(
          (fact) => !query.topic || fact.text.includes(query.topic),
        );
        const bounded = selected
          .filter((fact) => bytes(fact) <= query.maxFactBytes)
          .slice(0, query.limit)
          .map((fact) => ({ ...fact }));
        return {
          kind: "facts",
          facts: bounded,
          completeness: bounded.length === selected.length ? "complete" : "truncated",
        };
      },
      remember: async (proposal, invocation, signal) =>
        mutate("remember", proposal, invocation, signal),
      forget: async (request, invocation, signal) => mutate("forget", request, invocation, signal),
    };
  }

  return {
    bind,
    seed(fact: MemoryFact) {
      if (usedFactIds.has(fact.factId)) throw new Error("Fixture fact identity already used");
      usedFactIds.add(fact.factId);
      facts.set(fact.factId, { ...fact });
      addLineage(fact.factId, fact.sourceRef);
    },
    learnerEdit(factId: string, text: string) {
      const current = facts.get(factId);
      if (!current) return false;
      facts.set(factId, {
        ...current,
        actor: "learner",
        text,
        revision: current.revision + 1,
      });
      return true;
    },
    learnerDelete(factId: string) {
      retract(factId);
    },
    revoke() {
      consent = false;
      epoch++;
    },
    renew() {
      consent = true;
      epoch++;
    },
    active: () => [...facts.values()].map((fact) => ({ ...fact })),
    // Rebuilding an active cache cannot discard host-owned suppression markers.
    rebuild() {
      for (const [factId, fact] of facts) facts.set(factId, { ...fact });
    },
  };
}
