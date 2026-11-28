import type {
  MemoryFact,
  MemoryForgetRequest,
  MemoryInvocation,
  MemoryMutationResponse,
  MemoryProposal,
  MemoryRecallQuery,
  MemoryRecallResponse,
} from "../contracts/memory";

/** Bind to one authenticated scope and consent epoch; reauthorize every call. */
export interface MemoryPort {
  readonly recall?: (
    query: MemoryRecallQuery,
    signal: AbortSignal,
  ) => Promise<MemoryRecallResponse>;
  readonly remember?: (
    proposal: MemoryProposal,
    invocation: MemoryInvocation,
    signal: AbortSignal,
  ) => Promise<MemoryMutationResponse>;
  readonly forget?: (
    request: MemoryForgetRequest,
    invocation: MemoryInvocation,
    signal: AbortSignal,
  ) => Promise<MemoryMutationResponse>;
}

/**
 * Separate authenticated host lifecycle boundary. Never install it in SessionPorts.
 * Acceptance of a deletion request does not certify physical erasure.
 */
export interface MemoryLifecyclePort {
  readonly exportPage: (
    query: { readonly cursor?: string; readonly limit: number },
    signal: AbortSignal,
  ) => Promise<
    | { readonly kind: "page"; readonly facts: readonly MemoryFact[]; readonly nextCursor?: string }
    | { readonly kind: "unavailable" }
  >;
  readonly deleteFact: (
    request: MemoryForgetRequest,
    signal: AbortSignal,
  ) => Promise<{ readonly kind: "accepted" | "conflict" | "denied" | "unavailable" }>;
}
