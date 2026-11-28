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
        (receipt.response.kind === "applied" && receipt.response.factId === factId)
      )
        receipts.delete(operation);
    }
    facts.delete(factId);
    lineage.delete(factId);
  }

  function bind(sessionId: string, source: string): Required<MemoryPort> {
    const boundEpoch = epoch;
    const authorized = (signal: AbortSignal) =>
      consent && boundEpoch === epoch && !signal.aborted;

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
      if (operation === "remember" && suppressed.has(source)) return declined("suppressed");
      const digest = fingerprint({ operation, request });
      const prior = receipts.get(operationId);
      if (prior)
        return prior.fingerprint === digest ? { ...prior.response } : declined("conflict");

      let response: MemoryMutationResponse;
      if (operation === "remember" && "action" in request && request.action === "create") {
        const factId = `fact-${nextFact++}`;
        const fact: MemoryFact = {
          factId,
          kind: request.kind,
          text: request.text,
          actor: "model",
          revision: 1,
          sourceRef: source,
        };
        if (bytes(fact) > invocation.maxFactBytes) return declined("denied");
        facts.set(factId, fact);
        addLineage(factId, source);
        response = { kind: "applied", factId, revision: 1, operationId };
      } else if ("factId" in request) {
        const current = facts.get(request.factId);
        if (!current || current.revision !== request.expectedRevision)
          return declined("conflict");
        if (current.actor !== "model") return declined("denied");
        const revision = current.revision + 1;
        if (!Number.isSafeInteger(revision)) return declined("conflict");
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
          if (bytes(fact) > invocation.maxFactBytes) return declined("denied");
          facts.set(current.factId, fact);
          addLineage(current.factId, source);
        } else {
          return declined("denied");
        }
        response = { kind: "applied", factId: current.factId, revision, operationId };
      } else {
        return declined("denied");
      }
      receipts.set(operationId, { fingerprint: digest, response, source });
      return { ...response };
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
