import type { Capability, HostPolicy, InstructionPlan, LessonReference } from "../contracts/policy";
import type { ToolOutcome, ToolReason } from "../contracts/session";
import { CAPABILITIES } from "../contracts/vocabulary";
import type { PracticeRequest, SessionPorts, ToolContext, ToolDescriptor } from "../ports/session";
import { type Budget, RunFault } from "../session/budget";
import type { Deadline } from "../session/deadline";
import {
  boundedArray,
  byteLength,
  envelopeBytes,
  identifier,
  oneOf,
  record,
} from "../validation/data";
import { MemoryDispatcher } from "./memory";

export function descriptors(plan: InstructionPlan): ToolDescriptor[] {
  const result: ToolDescriptor[] = [];
  if (plan.capabilities.includes("lesson.read"))
    result.push({ operation: "lesson.read", arguments: [] });
  if (plan.capabilities.includes("memory.recall"))
    result.push({ operation: "memory.recall", arguments: ["topic", "limit"] });
  if (plan.capabilities.includes("memory.remember"))
    result.push({
      operation: "memory.remember",
      arguments: ["kind", "text", "factId", "expectedRevision"],
    });
  if (plan.capabilities.includes("memory.forget"))
    result.push({ operation: "memory.forget", arguments: ["factId", "expectedRevision"] });
  if (plan.capabilities.includes("practice.suggest"))
    result.push({ operation: "practice.suggest", arguments: ["topic", "objective"] });
  return result;
}

export class Dispatcher {
  readonly outcomes: ToolOutcome[] = [];
  readonly context: ToolContext[] = [];
  private readonly seen = new Set<string>();
  private readonly memory: MemoryDispatcher;
  source?: LessonReference;
  incomplete = false;

  constructor(
    private readonly policy: HostPolicy,
    private readonly plan: InstructionPlan,
    private readonly ports: SessionPorts,
    private readonly budget: Budget,
    private readonly deadline: Deadline,
  ) {
    this.memory = new MemoryDispatcher(ports.memory, policy.sessionId, budget, deadline);
  }

  noteModelInvocation(context: readonly ToolContext[]) {
    this.memory.noteModelInvocation(context);
  }

  private save(result: ToolContext): ToolContext {
    this.deadline.check();
    const { status, operation, reason, mutation } = result;
    const outcome = {
      status,
      ...(operation ? { operation } : {}),
      ...(reason ? { reason } : {}),
      ...(mutation ? { mutation } : {}),
    };
    // Preserve a validated admission receipt even if assembling later context fails.
    if (mutation?.kind === "applied") {
      this.outcomes.push(outcome);
    }
    this.budget.toolContext(result);
    // Retain each recall's call identity and original completeness while
    // projecting only still-current facts. Previously charged bytes stay charged.
    for (const [index, previous] of this.context.entries()) {
      if (!previous.memory) continue;
      const facts = previous.memory.facts.filter(
        (fact) =>
          !(mutation?.kind === "applied" && mutation.factId === fact.factId) &&
          !result.memory?.facts.some(
            (next) => next.factId === fact.factId && next.revision > fact.revision,
          ),
      );
      if (facts.length !== previous.memory.facts.length)
        this.context[index] = { ...previous, memory: { ...previous.memory, facts } };
    }
    if (mutation?.kind !== "applied") this.outcomes.push(outcome);
    this.context.push(result);
    if (status !== "completed") this.incomplete = true;
    return result;
  }

  private failure(
    status: ToolOutcome["status"],
    reason: ToolReason,
    operation?: Capability,
    callId?: string,
  ): ToolContext {
    return this.save({
      status,
      reason,
      ...(operation ? { operation } : {}),
      ...(callId ? { callId } : {}),
    });
  }

  private permitted(operation: Capability): boolean {
    return (
      this.plan.capabilities.includes(operation) &&
      this.policy.grants.includes(operation) &&
      this.policy.consent.includes(operation) &&
      this.policy.installed.includes(operation) &&
      this.policy.mode !== "assessment_locked"
    );
  }

  async dispatch(raw: unknown): Promise<ToolContext> {
    this.deadline.check();
    this.budget.toolAttempt();
    // The model response has already been copied into bounded inert data.
    const callId: unknown =
      typeof raw === "object" && raw !== null
        ? Object.getOwnPropertyDescriptor(raw, "callId")?.value
        : undefined;
    if (!identifier(callId)) return this.failure("invalid_input", "invalid_call");
    if (this.seen.has(callId))
      return this.failure("invalid_input", "duplicate_call_id", undefined, callId);
    this.seen.add(callId);
    const call = record(raw, ["callId", "operation", "arguments"]);
    if (!call) return this.failure("invalid_input", "invalid_call", undefined, callId);
    if (!oneOf(call.operation, CAPABILITIES))
      return this.failure("denied", "unknown_operation", undefined, callId);
    const operation = call.operation;
    if (
      operation !== "lesson.read" &&
      operation !== "practice.suggest" &&
      !this.memory.installed(operation)
    )
      return this.failure("denied", "not_installed", operation, callId);
    if (!this.permitted(operation))
      return this.failure("denied", "not_permitted", operation, callId);
    if (!Object.hasOwn(call, "arguments") || envelopeBytes(call.arguments) > 4096)
      return this.failure("invalid_input", "invalid_arguments", operation, callId);
    if (operation === "lesson.read") {
      if (!record(call.arguments, []))
        return this.failure("invalid_input", "invalid_arguments", operation, callId);
      return this.lesson(callId);
    }
    if (operation !== "practice.suggest")
      return this.save(await this.memory.dispatch(operation, call.arguments, callId));
    const args = record(call.arguments, ["topic", "objective"]);
    if (
      !args ||
      typeof args.topic !== "string" ||
      !args.topic.trim() ||
      typeof args.objective !== "string" ||
      !args.objective.trim()
    )
      return this.failure("invalid_input", "invalid_arguments", operation, callId);
    return this.practice({ topic: args.topic, objective: args.objective }, callId);
  }

  async requiredLesson(): Promise<ToolContext> {
    this.deadline.check();
    this.budget.toolAttempt();
    if (!this.permitted("lesson.read"))
      return this.failure("denied", "not_permitted", "lesson.read");
    return this.lesson();
  }

  private async lesson(callId?: string): Promise<ToolContext> {
    const operation = "lesson.read";
    const reference = this.policy.lesson;
    const read = this.ports.lesson;
    if (!reference || !read) return this.failure("denied", "not_installed", operation, callId);
    if (this.budget.limits.lessonBytes === 0) this.budget.fail("lessonBytes");
    for (;;) {
      this.deadline.check();
      if (!this.permitted(operation))
        return this.failure("denied", "not_permitted", operation, callId);
      if (this.budget.remaining(this.deadline.elapsed()).toolResultBytes === 0)
        this.budget.fail("toolResultBytes");
      let raw: unknown;
      try {
        raw = await this.deadline.invoke((signal) =>
          read({ ...reference }, this.budget.limits.lessonBytes, signal),
        );
      } catch (error) {
        if (error instanceof RunFault && error.failure.reason === "provider_failure")
          return this.failure("unavailable", "provider_failure", operation, callId);
        throw error;
      }
      const result = this.budget.toolResponse(raw);
      const unavailable = record(result, ["kind", "reason"]);
      if (
        unavailable?.kind === "unavailable" &&
        oneOf(unavailable.reason, ["not_found", "denied", "transient", "unavailable"] as const)
      ) {
        if (
          unavailable.reason === "transient" &&
          this.budget.remaining(this.deadline.elapsed()).toolAttempts > 0 &&
          this.budget.retry()
        ) {
          this.budget.toolAttempt();
          continue;
        }
        const reason =
          unavailable.reason === "denied"
            ? "provider_denied"
            : unavailable.reason === "unavailable"
              ? "provider_unavailable"
              : unavailable.reason;
        return this.failure(
          unavailable.reason === "denied" ? "denied" : "unavailable",
          reason,
          operation,
          callId,
        );
      }
      const data = record(result, [
        "kind",
        "documentRef",
        "revision",
        "text",
        "bytes",
        "completeness",
      ]);
      if (
        data?.kind !== "excerpt" ||
        !identifier(data.documentRef) ||
        !identifier(data.revision) ||
        typeof data.text !== "string" ||
        typeof data.bytes !== "number" ||
        !Number.isSafeInteger(data.bytes) ||
        !oneOf(data.completeness, ["complete", "truncated"] as const)
      )
        return this.failure("unavailable", "malformed_result", operation, callId);
      if (data.documentRef !== reference.documentRef || data.revision !== reference.revision)
        return this.failure("unavailable", "source_mismatch", operation, callId);
      const bytes = byteLength(data.text);
      if (bytes > this.budget.limits.lessonBytes) this.budget.fail("lessonBytes");
      if (bytes !== data.bytes)
        return this.failure("unavailable", "malformed_result", operation, callId);
      this.source = { ...reference };
      return this.save({
        status: data.completeness === "complete" ? "completed" : "incomplete_context",
        ...(data.completeness === "truncated" ? { reason: "truncated" as const } : {}),
        operation,
        ...(callId ? { callId } : {}),
        lesson: {
          kind: "excerpt",
          documentRef: reference.documentRef,
          revision: reference.revision,
          text: data.text,
          bytes,
          completeness: data.completeness,
        },
      });
    }
  }

  private async practice(args: PracticeRequest, callId: string): Promise<ToolContext> {
    const operation = "practice.suggest";
    const suggest = this.ports.practice;
    if (!suggest || !this.permitted(operation))
      return this.failure("denied", "not_permitted", operation, callId);
    if (this.budget.remaining(this.deadline.elapsed()).toolResultBytes === 0)
      this.budget.fail("toolResultBytes");
    let raw: unknown;
    try {
      raw = await this.deadline.invoke((signal) => suggest({ ...args }, signal));
    } catch (error) {
      if (error instanceof RunFault && error.failure.reason === "provider_failure")
        return this.failure("unavailable", "provider_failure", operation, callId);
      throw error;
    }
    const result = this.budget.toolResponse(raw);
    const unavailable = record(result, ["kind", "reason"]);
    if (
      unavailable?.kind === "unavailable" &&
      oneOf(unavailable.reason, ["denied", "transient", "unavailable"] as const)
    ) {
      const reason =
        unavailable.reason === "denied"
          ? "provider_denied"
          : unavailable.reason === "unavailable"
            ? "provider_unavailable"
            : "transient";
      return this.failure(
        unavailable.reason === "denied" ? "denied" : "unavailable",
        reason,
        operation,
        callId,
      );
    }
    const data = record(result, ["kind", "suggestions"]);
    const suggestions = boundedArray(data?.suggestions, 16);
    if (data?.kind !== "suggestions" || !suggestions)
      return this.failure("unavailable", "malformed_result", operation, callId);
    const texts: string[] = [];
    for (const item of suggestions) {
      if (typeof item !== "string" || byteLength(item) > 4096)
        return this.failure("unavailable", "malformed_result", operation, callId);
      texts.push(item);
    }
    return this.save({ status: "completed", operation, callId, suggestions: texts });
  }
}
