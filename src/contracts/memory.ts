export type MemoryKind = "struggle" | "preference" | "observation";

export interface MemoryFact {
  readonly factId: string;
  readonly kind: MemoryKind;
  readonly text: string;
  readonly actor: "learner" | "model";
  readonly revision: number;
  readonly sourceRef: string;
}

export interface MemoryRecallRequest {
  readonly topic?: string;
  readonly limit?: number;
}

export interface MemoryForgetRequest {
  readonly factId: string;
  readonly expectedRevision: number;
}

interface MemoryObservation {
  readonly kind: MemoryKind;
  readonly text: string;
}

export type MemoryRememberRequest = MemoryObservation &
  (MemoryForgetRequest | { readonly factId?: never; readonly expectedRevision?: never });

export type MemoryProposal = MemoryObservation &
  (
    | { readonly action: "create" }
    | ({ readonly action: "update" } & MemoryForgetRequest)
  );

export interface MemoryRecallQuery {
  readonly topic?: string;
  readonly limit: number;
  readonly maxFactBytes: number;
}

export type MemoryRecallResponse =
  | {
      readonly kind: "facts";
      readonly facts: readonly MemoryFact[];
      readonly completeness: "complete" | "truncated";
    }
  | {
      readonly kind: "unavailable";
      readonly reason: "denied" | "unavailable" | "transient";
    };

export type MemoryMutationResponse =
  | {
      readonly kind: "applied";
      readonly operationId: string;
      readonly factId: string;
      readonly revision: number;
    }
  | {
      readonly kind: "declined";
      readonly reason: "conflict" | "denied" | "revoked" | "suppressed" | "unavailable";
    };

/**
 * Run-local invocation coordinates, not durable authorization or idempotency.
 * The scoped host adapter assigns the actual actor, operation ID, source lineage
 * and consent/session epoch before atomically admitting any mutation.
 */
export interface MemoryInvocation {
  readonly sessionId: string;
  readonly attempt: number;
  readonly maxFactBytes: number;
}
