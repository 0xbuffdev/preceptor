import type { MemoryFact, MemoryForgetRequest, MemoryProposal } from "../contracts/memory";
import type { ToolReason } from "../contracts/session";
import {
  forgetRequest,
  memoryFact,
  mutationResponse,
  recallRequest,
  rememberRequest,
} from "../memory/validation";
import type { MemoryPort } from "../ports/memory";
import type { ToolContext } from "../ports/session";
import { type Budget, RunFault } from "../session/budget";
import type { Deadline } from "../session/deadline";
import { boundedArray, envelopeBytes, oneOf, record } from "../validation/data";

type MemoryOperation = "memory.recall" | "memory.remember" | "memory.forget";

export class MemoryDispatcher {
  private readonly delivered = new Map<string, Pick<MemoryFact, "actor" | "revision">>();
  private readonly observed = new Map<string, Pick<MemoryFact, "actor" | "revision">>();
  private readonly retired = new Map<string, number>();

  constructor(
    private readonly port: MemoryPort | undefined,
    private readonly sessionId: string,
    private readonly budget: Budget,
    private readonly deadline: Deadline,
  ) {}

  noteModelInvocation(context: readonly ToolContext[]) {
    for (const result of context) {
      for (const fact of result.memory?.facts ?? []) {
        const retired = this.retired.get(fact.factId);
        if (retired !== undefined && fact.revision <= retired) continue;
        const prior = this.delivered.get(fact.factId);
        if (!prior || fact.revision >= prior.revision)
          this.delivered.set(fact.factId, { actor: fact.actor, revision: fact.revision });
      }
    }
  }

  installed(operation: MemoryOperation): boolean {
    if (operation === "memory.recall") return this.port?.recall !== undefined;
    if (operation === "memory.remember") return this.port?.remember !== undefined;
    return this.port?.forget !== undefined;
  }

  private eligible(target: MemoryForgetRequest): boolean {
    const fact = this.delivered.get(target.factId);
    return fact?.actor === "model" && fact.revision === target.expectedRevision;
  }

  async dispatch(operation: MemoryOperation, args: unknown, callId: string): Promise<ToolContext> {
    const fail = (status: ToolContext["status"], reason: ToolReason): ToolContext => ({
      operation,
      callId,
      status,
      reason,
    });
    const remaining = this.budget.remaining(this.deadline.elapsed());
    if (remaining.toolResultBytes === 0) this.budget.fail("toolResultBytes");
    try {
      if (operation === "memory.recall") {
        const request = recallRequest(args);
        const recall = this.port?.recall;
        if (!request) return fail("invalid_input", "invalid_arguments");
        if (!recall) return fail("denied", "not_installed");
        if (remaining.memoryItems === 0) this.budget.fail("memoryItems");
        if (remaining.memoryFactBytes === 0) this.budget.fail("memoryFactBytes");
        const limit = Math.min(request.limit ?? remaining.memoryItems, remaining.memoryItems);
        const raw = await this.deadline.invoke((signal) =>
          recall(
            {
              ...(request.topic !== undefined ? { topic: request.topic } : {}),
              limit,
              maxFactBytes: remaining.memoryFactBytes,
            },
            signal,
          ),
        );
        const result = this.budget.toolResponse(raw);
        const unavailable = record(result, ["kind", "reason"]);
        if (
          unavailable?.kind === "unavailable" &&
          oneOf(unavailable.reason, ["denied", "unavailable", "transient"] as const)
        )
          return unavailable.reason === "denied"
            ? fail("denied", "provider_denied")
            : fail(
                "unavailable",
                unavailable.reason === "transient" ? "transient" : "provider_unavailable",
              );
        const data = record(result, ["kind", "facts", "completeness"]);
        const entries = boundedArray(data?.facts, 64);
        if (
          data?.kind !== "facts" ||
          !entries ||
          !oneOf(data.completeness, ["complete", "truncated"] as const)
        )
          return fail("unavailable", "malformed_result");
        if (entries.length > limit) this.budget.fail("memoryItems");
        const facts: MemoryFact[] = [];
        const ids = new Set<string>();
        for (const entry of entries) {
          const fact = memoryFact(entry);
          if (!fact || ids.has(fact.factId)) return fail("unavailable", "malformed_result");
          if (envelopeBytes(fact) > remaining.memoryFactBytes) this.budget.fail("memoryFactBytes");
          const retired = this.retired.get(fact.factId);
          const prior = this.observed.get(fact.factId);
          if (
            (retired !== undefined && fact.revision <= retired) ||
            (prior && fact.revision < prior.revision) ||
            (prior?.revision === fact.revision && prior.actor !== fact.actor)
          )
            return fail("unavailable", "malformed_result");
          ids.add(fact.factId);
          facts.push(fact);
        }
        this.budget.recallItems(facts.length);
        for (const fact of facts) {
          const prior = this.observed.get(fact.factId);
          if (!prior || fact.revision > prior.revision) {
            this.observed.set(fact.factId, { actor: fact.actor, revision: fact.revision });
            // A newer recall in the same tool batch invalidates the older
            // delivered revision before any subsequent mutation can use it.
            this.delivered.delete(fact.factId);
          }
        }
        return {
          operation,
          callId,
          status: data.completeness === "complete" ? "completed" : "incomplete_context",
          ...(data.completeness === "truncated" ? { reason: "truncated" as const } : {}),
          memory: { facts, completeness: data.completeness },
        };
      }

      let proposal: MemoryProposal | undefined;
      let target: MemoryForgetRequest | undefined;
      if (operation === "memory.remember") {
        proposal = rememberRequest(args);
        if (!proposal) return fail("invalid_input", "invalid_arguments");
        if (remaining.memoryFactBytes === 0 || envelopeBytes(proposal) > remaining.memoryFactBytes)
          this.budget.fail("memoryFactBytes");
        if (proposal.action === "update") target = proposal;
      } else {
        target = forgetRequest(args);
        if (!target) return fail("invalid_input", "invalid_arguments");
      }
      if (target && !this.eligible(target)) return fail("denied", "memory_not_eligible");

      const invocation = {
        sessionId: this.sessionId,
        attempt: this.budget.usage().toolAttempts,
        maxFactBytes: remaining.memoryFactBytes,
      };
      let raw: unknown;
      if (proposal) {
        const remember = this.port?.remember;
        if (!remember) return fail("denied", "not_installed");
        const request = proposal;
        raw = await this.deadline.invoke((signal) => remember({ ...request }, invocation, signal));
      } else {
        const forget = this.port?.forget;
        if (!forget || !target) return fail("denied", "not_installed");
        const request = { factId: target.factId, expectedRevision: target.expectedRevision };
        raw = await this.deadline.invoke((signal) => forget(request, invocation, signal));
      }
      const result = mutationResponse(this.budget.toolResponse(raw));
      if (!result) return fail("unavailable", "malformed_result");
      if (result.kind === "declined")
        return {
          ...fail(
            result.reason === "unavailable" ? "unavailable" : "denied",
            result.reason === "unavailable" ? "provider_unavailable" : "memory_declined",
          ),
          mutation: result,
        };
      if (
        (target &&
          (result.factId !== target.factId || result.revision <= target.expectedRevision)) ||
        (!target && (result.revision !== 1 || this.observed.has(result.factId))) ||
        (!target && this.retired.has(result.factId))
      )
        return fail("unavailable", "malformed_result");
      if (target) {
        this.delivered.delete(target.factId);
        this.retired.set(
          target.factId,
          operation === "memory.forget" ? Number.MAX_SAFE_INTEGER : result.revision - 1,
        );
      }
      if (operation === "memory.remember")
        this.observed.set(result.factId, { actor: "model", revision: result.revision });
      return { operation, callId, status: "completed", mutation: result };
    } catch (error) {
      if (error instanceof RunFault && error.failure.reason === "provider_failure")
        return fail("unavailable", "provider_failure");
      throw error;
    }
  }
}
