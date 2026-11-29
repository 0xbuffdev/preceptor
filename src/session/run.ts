import { type HostPolicy, POLICY_REVISION } from "../contracts/policy";
import type {
  ModelIdentity,
  SessionOptions,
  SessionProvenance,
  SessionRequest,
  SessionResult,
} from "../contracts/session";
import type { SummaryContext } from "../contracts/summary";
import { Dispatcher, descriptors } from "../dispatch/tools";
import { planInstruction } from "../policy/plan";
import type { ModelInput, SessionPorts } from "../ports/session";
import { boundedArray, DataFault, oneOf, record, snapshot } from "../validation/data";
import { validateHostPolicy } from "../validation/policy";
import {
  effectiveLimits,
  sessionOptions,
  sessionPorts,
  sessionRequest,
} from "../validation/session";
import { Budget, RunFault } from "./budget";
import { Deadline } from "./deadline";
import { readSummary } from "./summary";

function malformed(): never {
  throw new RunFault({ status: "unavailable", reason: "malformed_response" });
}

function modelReply(raw: unknown, identity: ModelIdentity, budget: Budget) {
  const response = record(raw, ["kind", "attribution", "usage", "text", "requests", "reason"]);
  if (!response) return malformed();
  const attribution = record(response.attribution, ["provider", "model"]);
  if (attribution?.provider !== identity.provider || attribution?.model !== identity.model)
    return malformed();
  if (Object.hasOwn(response, "usage")) {
    const usage = record(response.usage, ["inputTokens", "outputTokens"]);
    const inputTokens = usage?.inputTokens;
    const outputTokens = usage?.outputTokens;
    if (
      typeof inputTokens !== "number" ||
      !Number.isSafeInteger(inputTokens) ||
      inputTokens < 0 ||
      typeof outputTokens !== "number" ||
      !Number.isSafeInteger(outputTokens) ||
      outputTokens < 0
    )
      return malformed();
    budget.report({ inputTokens, outputTokens });
  }
  if (
    response.kind === "final" &&
    record(response, ["kind", "attribution", "usage", "text"]) &&
    typeof response.text === "string" &&
    response.text.trim()
  ) {
    return { kind: "final" as const, text: response.text };
  }
  if (response.kind === "tools" && record(response, ["kind", "attribution", "usage", "requests"])) {
    const requests = boundedArray(response.requests, 64);
    if (!requests?.length) return malformed();
    if (requests.length > 16) budget.fail("toolAttempts");
    return { kind: "tools" as const, requests };
  }
  if (
    response.kind === "unavailable" &&
    record(response, ["kind", "attribution", "usage", "reason"]) &&
    oneOf(response.reason, ["transient", "unavailable"] as const)
  ) {
    return { kind: "unavailable" as const, reason: response.reason };
  }
  return malformed();
}

function emptyBudget() {
  return new Budget(effectiveLimits({}, {}));
}

/** Host must authenticate the policy and bind all adapters to the authorized scope. */
export async function runInstruction(
  host: unknown,
  request: unknown,
  adapters: SessionPorts = {},
  options: SessionOptions = {},
): Promise<SessionResult> {
  const started = performance.now();
  let policy: HostPolicy | undefined;
  let instruction: SessionRequest | undefined;
  let config: SessionOptions | undefined;
  let ports: SessionPorts | undefined;
  let budget = emptyBudget();
  let provenance: SessionProvenance = { policyRevision: POLICY_REVISION };
  let dispatcher: Dispatcher | undefined;
  let summary: SummaryContext | undefined;
  let deadline: Deadline | undefined;
  function evidence() {
    let summaryStatus: SessionProvenance["summaryStatus"];
    if (summary?.status === "available") {
      summaryStatus = provenance.summary ? "available" : "not_delivered";
    } else if (summary) {
      summaryStatus = summary.status;
    } else if (config?.summary && policy && instruction) {
      summaryStatus = policy.mode === "assessment_locked" ? "denied" : "not_delivered";
    }
    return {
      usage: budget.usage(),
      provenance: {
        ...provenance,
        ...(dispatcher?.source ? { lesson: dispatcher.source } : {}),
        ...(summaryStatus ? { summaryStatus } : {}),
      },
      toolOutcomes: dispatcher?.outcomes ?? [],
    };
  }
  function invalid(): SessionResult {
    return { status: "invalid_input", reason: "invalid_session_input", ...evidence() };
  }
  try {
    try {
      policy = validateHostPolicy(host);
      config = sessionOptions(options);
      ports = sessionPorts(adapters);
      instruction = sessionRequest(request);
    } catch {
      return invalid();
    }
    if (!policy || !config || !ports || !instruction) return invalid();
    budget = new Budget(effectiveLimits(config.limits ?? {}, instruction.limits ?? {}));
    try {
      const input = snapshot(
        { text: instruction.text, history: instruction.history ?? [] },
        budget.limits.inputBytes,
      );
      budget.inputContext(input.bytes);
    } catch (error) {
      if (error instanceof DataFault && error.kind === "limit") budget.fail("inputBytes");
      if (error instanceof DataFault && error.kind === "structure") budget.fail("structure");
      return invalid();
    }
    const installed = policy.installed.filter(
      (capability) =>
        (capability === "lesson.read" && ports?.lesson !== undefined) ||
        (capability === "practice.suggest" && ports?.practice !== undefined) ||
        (capability === "memory.recall" && ports?.memory?.recall !== undefined) ||
        (capability === "memory.remember" && ports?.memory?.remember !== undefined) ||
        (capability === "memory.forget" && ports?.memory?.forget !== undefined),
    );
    policy = { ...policy, installed };
    const plan = planInstruction(policy, {
      assistance: "plan",
      ...(instruction.intent ? { intent: instruction.intent } : {}),
    });
    if (plan.status !== "completed") return invalid();
    if (config.signal?.aborted) throw new RunFault({ status: "cancelled", reason: "cancelled" });
    if (plan.mode === "assessment_locked" || instruction.assistance === "plan")
      return { status: "completed", plan, ...evidence() };
    const model = ports.model;
    if (!model) return { status: "unavailable", reason: "model_unavailable", ...evidence() };
    deadline = new Deadline(started, budget.limits.elapsedMs, config.signal);
    deadline.check();
    budget.checkModelRequest();
    const identity = { provider: model.provider, model: model.model };
    dispatcher = new Dispatcher(policy, plan, ports, budget, deadline);
    const input = (): ModelInput => {
      const remaining = budget.remaining(deadline?.elapsed() ?? 0);
      return {
        policy: {
          policyRevision: plan.policyRevision,
          mode: plan.mode,
          strategy: plan.strategy,
          nextActions: plan.nextActions,
        },
        context: {
          learner: { role: "learner", text: instruction?.text ?? "" },
          history: instruction?.history ?? [],
          toolResults: dispatcher?.context ?? [],
          ...(summary ? { committedSummary: summary } : {}),
        },
        tools: descriptors(plan),
        // The envelope describes the budget after the proposed invocation.
        remaining: { ...remaining, modelRequests: remaining.modelRequests - 1 },
      };
    };
    const preflight = (): ModelInput => {
      deadline?.check();
      budget.checkModelRequest();
      const next = input();
      budget.modelContext(next);
      return next;
    };
    // Reject an oversized initial envelope before fetching even required context.
    preflight();
    if (config.requiredLesson) {
      const result = await dispatcher.requiredLesson();
      deadline.check();
      if (result.status === "denied")
        return { status: "denied", reason: "required_lesson_denied", ...evidence() };
      if (result.status !== "completed")
        return {
          status: "incomplete_context",
          reason: "required_lesson_unavailable",
          plan,
          ...evidence(),
        };
    }
    if (config.summary) {
      preflight();
      summary = await readSummary(config.summary, ports.summary, budget, deadline);
      preflight();
    }
    for (;;) {
      const next = structuredClone(preflight());
      const raw = await deadline.invoke((signal) => {
        // The deadline has checked cancellation immediately before this callback.
        budget.modelRequest();
        dispatcher?.noteModelInvocation(next.context.toolResults);
        const delivered = next.context.committedSummary;
        provenance = {
          policyRevision: POLICY_REVISION,
          model: identity,
          ...(delivered?.status === "available"
            ? {
                summary: {
                  decisionId: delivered.summary.decisionId,
                  sourceRef: delivered.summary.sourceRef,
                  revision: delivered.summary.revision,
                  sourcePolicyRevision: delivered.summary.sourcePolicyRevision,
                },
              }
            : {}),
        };
        return model.generate(next, signal);
      });
      const reply = modelReply(budget.modelResponse(raw), identity, budget);
      deadline.check();
      if (reply.kind === "final") {
        if (dispatcher.incomplete)
          return {
            status: "incomplete_context",
            reason: "tool_context_incomplete",
            plan,
            advisory: reply.text,
            ...evidence(),
          };
        if (summary && summary.status !== "available")
          return {
            status: "incomplete_context",
            reason: "summary_context_incomplete",
            plan,
            advisory: reply.text,
            ...evidence(),
          };
        return { status: "completed", plan, advisory: reply.text, ...evidence() };
      }
      if (reply.kind === "unavailable") {
        if (
          reply.reason === "transient" &&
          budget.remaining(deadline.elapsed()).modelRequests > 0 &&
          budget.retry()
        )
          continue;
        return { status: "unavailable", reason: "model_unavailable", ...evidence() };
      }
      // Do not start protected tool work when a follow-up turn is impossible.
      preflight();
      for (const call of reply.requests) {
        await dispatcher.dispatch(call);
        // Preserve the completed outcome, but stop before any further tool work
        // if the assembled next model envelope no longer fits.
        preflight();
      }
    }
  } catch (error) {
    if (error instanceof RunFault) return { ...error.failure, ...evidence() };
    return { status: "unavailable", reason: "malformed_response", ...evidence() };
  } finally {
    deadline?.close();
  }
}
