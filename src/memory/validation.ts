import type {
  MemoryFact,
  MemoryForgetRequest,
  MemoryMutationResponse,
  MemoryProposal,
  MemoryRecallRequest,
} from "../contracts/memory";
import { byteLength, identifier, oneOf, record } from "../validation/data";

const kinds = ["struggle", "preference", "observation"] as const;

function revision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function target(data: Record<string, unknown>): MemoryForgetRequest | undefined {
  if (!identifier(data.factId) || !revision(data.expectedRevision)) return;
  return { factId: data.factId, expectedRevision: data.expectedRevision };
}

export function recallRequest(value: unknown): MemoryRecallRequest | undefined {
  const data = record(value, ["topic", "limit"]);
  if (!data) return;
  const topic = data.topic;
  const limit = data.limit;
  if (
    Object.hasOwn(data, "topic") &&
    (typeof topic !== "string" || !topic.trim() || byteLength(topic) > 2048)
  )
    return;
  if (
    Object.hasOwn(data, "limit") &&
    (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 32)
  )
    return;
  return {
    ...(typeof topic === "string" ? { topic } : {}),
    ...(typeof limit === "number" ? { limit } : {}),
  };
}

export function forgetRequest(value: unknown): MemoryForgetRequest | undefined {
  const data = record(value, ["factId", "expectedRevision"]);
  return data ? target(data) : undefined;
}

export function rememberRequest(value: unknown): MemoryProposal | undefined {
  const data = record(value, ["kind", "text", "factId", "expectedRevision"]);
  if (!data || !oneOf(data.kind, kinds) || typeof data.text !== "string" || !data.text.trim())
    return;
  const observation = { kind: data.kind, text: data.text };
  if (!Object.hasOwn(data, "factId") && !Object.hasOwn(data, "expectedRevision"))
    return { action: "create", ...observation };
  const reference = target(data);
  if (reference) return { action: "update", ...observation, ...reference };
}

export function memoryFact(value: unknown): MemoryFact | undefined {
  const data = record(value, ["factId", "kind", "text", "actor", "revision", "sourceRef"]);
  if (
    !data ||
    !identifier(data.factId) ||
    !oneOf(data.kind, kinds) ||
    typeof data.text !== "string" ||
    !data.text.trim() ||
    !oneOf(data.actor, ["learner", "model"] as const) ||
    !revision(data.revision) ||
    !identifier(data.sourceRef)
  )
    return;
  return {
    factId: data.factId,
    kind: data.kind,
    text: data.text,
    actor: data.actor,
    revision: data.revision,
    sourceRef: data.sourceRef,
  };
}

export function mutationResponse(value: unknown): MemoryMutationResponse | undefined {
  const data = record(value, ["kind", "reason"]);
  if (
    data?.kind === "declined" &&
    oneOf(data.reason, ["conflict", "denied", "revoked", "suppressed", "unavailable"] as const)
  )
    return { kind: "declined", reason: data.reason };
  const applied = record(value, ["kind", "operationId", "factId", "revision"]);
  if (
    applied?.kind === "applied" &&
    identifier(applied.operationId) &&
    identifier(applied.factId) &&
    revision(applied.revision)
  )
    return {
      kind: "applied",
      operationId: applied.operationId,
      factId: applied.factId,
      revision: applied.revision,
    };
}
