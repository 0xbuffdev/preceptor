import assert from "node:assert/strict";
import { test } from "node:test";
import {
  POLICY_REVISION,
  projectCommittedSummary,
  runInstruction,
  SUMMARY_SCHEMA_VERSION,
} from "@0xbuff/preceptor";
import { scopedMemory } from "./compiled/scoped-memory.js";

const attribution = { provider: "fixture", model: "offline" };
const capabilities = [
  "lesson.read",
  "memory.recall",
  "memory.remember",
  "memory.forget",
  "practice.suggest",
];
const host = {
  sessionId: "packed-session",
  policyRevision: POLICY_REVISION,
  mode: "guided_learning",
  grants: capabilities,
  consent: capabilities,
  installed: capabilities,
  lesson: { documentRef: "doc", revision: "r1", visibility: "public", kind: "lesson" },
};
const request = { assistance: "generate", text: "Explain recursion" };
const final = { kind: "final", attribution, text: "Advisory" };
const model = (generate) => ({ ...attribution, generate });
const call = (callId, operation, args = {}) => ({ callId, operation, arguments: args });
const tools = (...requests) => ({ kind: "tools", attribution, requests });
const lessonCall = call("lesson", "lesson.read");
const practiceCall = call("practice", "practice.suggest", {
  topic: "recursion",
  objective: "trace",
});
const excerpt = {
  kind: "excerpt",
  documentRef: "doc",
  revision: "r1",
  text: "é",
  bytes: 2,
  completeness: "complete",
};
const suggestions = { kind: "suggestions", suggestions: ["Trace a small example"] };
const fact = {
  factId: "seed",
  kind: "observation",
  text: "Synthetic observation",
  actor: "model",
  revision: 1,
  sourceRef: "seed-source",
};
const recall = call("recall", "memory.recall");
const update = call("update", "memory.remember", {
  kind: "observation",
  text: "Updated observation",
  factId: fact.factId,
  expectedRevision: 1,
});
const create = call("create", "memory.remember", {
  kind: "observation",
  text: "Synthetic proposal",
});
const authorization = {
  scopeRef: "private-synthetic-scope",
  decisionId: "decision",
  sourceRef: "source",
  courseRef: "course",
  outcomeRef: "outcome",
  sourcePolicyRevision: "1",
  consent: true,
};
const event = {
  scopeRef: authorization.scopeRef,
  decisionId: authorization.decisionId,
  sourceRef: authorization.sourceRef,
  courseRef: authorization.courseRef,
  outcomeRef: authorization.outcomeRef,
  sourcePolicyRevision: authorization.sourcePolicyRevision,
  schemaVersion: SUMMARY_SCHEMA_VERSION,
  committed: true,
  eventId: "event",
  revision: 1,
  disposition: "credited",
  feedback: "Safe synthetic feedback",
};

function scripted(...responses) {
  const inputs = [];
  const port = model(async (input) => {
    inputs.push(input);
    const response = responses[inputs.length - 1];
    return typeof response === "function" ? response(input) : (response ?? final);
  });
  return { port, inputs };
}

function observed(fn) {
  const calls = [];
  const invoke = async (...args) => {
    calls.push(args);
    return fn(...args);
  };
  return { calls, invoke };
}

test("offline plan and absent model", async () => {
  const plan = await runInstruction(host, { assistance: "plan", text: "" });
  assert.equal(plan.status, "completed");
  assert.ok(plan.plan.nextActions[0].text);
  assert.deepEqual(plan.plan.capabilities, []);
  assert.equal(plan.usage.modelRequests, 0);
  const absent = await runInstruction(host, request);
  assert.equal(absent.status, "unavailable");
  assert.equal(absent.reason, "model_unavailable");
  assert.equal(absent.usage.modelRequests, 0);
});

test("sequential lesson and practice through the installed API", async () => {
  const order = [];
  const lesson = observed(async () => {
    order.push("lesson");
    return excerpt;
  });
  const practice = observed(async () => {
    order.push("practice");
    return suggestions;
  });
  const script = scripted(tools(lessonCall, practiceCall), final);
  const result = await runInstruction(host, request, {
    model: script.port,
    lesson: lesson.invoke,
    practice: practice.invoke,
  });
  assert.equal(result.status, "completed");
  assert.equal(result.advisory, final.text);
  assert.deepEqual(result.provenance.lesson, host.lesson);
  assert.deepEqual(result.provenance.model, attribution);
  assert.equal(result.provenance.policyRevision, POLICY_REVISION);
  assert.deepEqual(order, ["lesson", "practice"]);
  assert.equal(lesson.calls.length, 1);
  assert.deepEqual(lesson.calls[0][0], host.lesson);
  assert.ok(lesson.calls[0][1] >= excerpt.bytes);
  assert.equal(practice.calls.length, 1);
  assert.deepEqual(practice.calls[0][0], practiceCall.arguments);
  assert.equal(script.inputs.length, 2);
  assert.deepEqual(
    script.inputs[0].tools.map((entry) => entry.operation),
    ["lesson.read", "practice.suggest"],
  );
  assert.deepEqual(script.inputs[1].context.toolResults[0].lesson, excerpt);
  assert.deepEqual(script.inputs[1].context.toolResults[1].suggestions, suggestions.suggestions);
  assert.equal(result.usage.modelRequests, 2);
  assert.equal(result.usage.toolAttempts, 2);
  assert.deepEqual(
    result.toolOutcomes.map((entry) => entry.status),
    ["completed", "completed"],
  );
});

test("denies unauthorized operations and withholds a mismatched required lesson", async () => {
  const lesson = observed(async () => ({ ...excerpt, revision: "wrong", text: "protected" }));
  const practice = observed(async () => suggestions);
  const script = scripted(tools(lessonCall, practiceCall, call("grade", "grade.write")), final);
  const result = await runInstruction({ ...host, grants: [] }, request, {
    model: script.port,
    lesson: lesson.invoke,
    practice: practice.invoke,
  });
  assert.equal(result.status, "incomplete_context");
  assert.deepEqual(
    result.toolOutcomes.map((entry) => entry.reason),
    ["not_permitted", "not_permitted", "unknown_operation"],
  );
  assert.equal(result.usage.toolAttempts, 3);
  assert.equal(lesson.calls.length, 0);
  assert.equal(practice.calls.length, 0);
  const mismatch = scripted(final);
  const wrong = await runInstruction(
    host,
    request,
    { model: mismatch.port, lesson: lesson.invoke },
    { requiredLesson: true },
  );
  assert.equal(wrong.status, "incomplete_context");
  assert.equal(wrong.reason, "required_lesson_unavailable");
  assert.equal(wrong.toolOutcomes[0].reason, "source_mismatch");
  assert.equal(lesson.calls.length, 1);
  assert.deepEqual(lesson.calls[0][0], host.lesson);
  assert.equal(mismatch.inputs.length, 0);
  assert.equal(wrong.provenance.lesson, undefined);
  assert.ok(!JSON.stringify(wrong).includes("protected"));
});

test("scoped recall, update and host-enforced stale/revoked mutations", async () => {
  for (const scenario of ["update", "stale", "revoked"]) {
    const store = scopedMemory();
    const other = scopedMemory();
    store.seed(fact);
    other.seed({ ...fact, text: "Other scope" });
    const port = store.bind(host.sessionId, "update-source");
    const read = observed(port.recall);
    const write = observed(port.remember);
    const script = scripted(
      tools(recall),
      () => {
        if (scenario === "stale") store.learnerEdit(fact.factId, "Learner edit");
        if (scenario === "revoked") store.revoke();
        return tools(update);
      },
      final,
    );
    const result = await runInstruction(host, request, {
      model: script.port,
      memory: { recall: read.invoke, remember: write.invoke },
    });
    assert.equal(script.inputs.length, 3);
    assert.deepEqual(script.inputs[1].context.toolResults[0].memory.facts, [fact]);
    assert.equal(read.calls.length, 1);
    assert.equal(write.calls.length, 1);
    assert.equal(write.calls[0][1].sessionId, host.sessionId);
    assert.equal(result.usage.memoryItems, 1);
    assert.equal(result.usage.toolAttempts, 2);
    assert.equal(result.usage.modelRequests, 3);
    if (scenario === "update") {
      assert.equal(result.status, "completed");
      assert.equal(result.toolOutcomes[1].mutation.kind, "applied");
      assert.equal(result.toolOutcomes[1].mutation.revision, 2);
      assert.deepEqual(script.inputs[2].context.toolResults[0].memory.facts, []);
      assert.deepEqual(store.active(), [
        { ...fact, revision: 2, text: update.arguments.text, sourceRef: "update-source" },
      ]);
    } else {
      assert.equal(result.status, "incomplete_context");
      assert.deepEqual(result.toolOutcomes[1].mutation, {
        kind: "declined",
        reason: scenario === "stale" ? "conflict" : "revoked",
      });
      assert.deepEqual(
        store.active(),
        scenario === "stale"
          ? [{ ...fact, actor: "learner", revision: 2, text: "Learner edit" }]
          : [fact],
      );
    }
    assert.deepEqual(other.active(), [{ ...fact, text: "Other scope" }]);
    assert.ok(!JSON.stringify([script.inputs, result]).includes("Other scope"));
  }
});

test("deleted facts cannot reappear through replay or cache rebuild", async () => {
  const store = scopedMemory();
  const memory = store.bind(host.sessionId, "creation-source");
  const write = observed(memory.remember);
  const read = observed(memory.recall);
  const adapters = { ...memory, remember: write.invoke, recall: read.invoke };
  const first = scripted(tools(create), final);
  const admitted = await runInstruction(host, request, { model: first.port, memory: adapters });
  assert.equal(admitted.status, "completed");
  const receipt = admitted.toolOutcomes[0].mutation;
  assert.equal(receipt.kind, "applied");
  assert.equal(store.active()[0].actor, "model");
  store.learnerDelete(receipt.factId);
  store.rebuild();
  const replay = scripted(tools(create), final);
  const rejected = await runInstruction(host, request, { model: replay.port, memory: adapters });
  assert.equal(rejected.status, "incomplete_context");
  assert.deepEqual(rejected.toolOutcomes[0].mutation, { kind: "declined", reason: "suppressed" });
  assert.equal(write.calls.length, 2);
  assert.equal(write.calls[0][1].attempt, write.calls[1][1].attempt);
  const later = scripted(tools(recall), final);
  const recalled = await runInstruction(host, request, { model: later.port, memory: adapters });
  assert.equal(recalled.status, "completed");
  assert.equal(read.calls.length, 1);
  assert.deepEqual(later.inputs[1].context.toolResults[0].memory.facts, []);
  assert.deepEqual(store.active(), []);
  assert.equal(recalled.usage.memoryItems, 0);
});

test("summary delivery is read-only and mismatched/revoked snapshots are withheld", async () => {
  const ledger = Object.freeze({ decision: "credited" });
  const admitted = projectCommittedSummary(authorization, undefined, event);
  assert.equal(admitted.status, "applied");
  // Revocation must never carry the feedback from the superseded snapshot.
  const { feedback, ...lineage } = event;
  const revocation = {
    ...lineage,
    eventId: "revocation",
    revision: 2,
    supersedesRevision: 1,
    disposition: "revoked",
  };
  const invalid = projectCommittedSummary(authorization, admitted.projection, {
    ...revocation,
    feedback,
  });
  assert.equal(invalid.status, "invalid_input");
  const revoked = projectCommittedSummary(authorization, admitted.projection, revocation);
  assert.equal(revoked.status, "revoked");
  for (const [projection, revision, expected] of [
    [admitted.projection, 1, "available"],
    [{ ...admitted.projection, scopeRef: "wrong" }, 1, "denied"],
    [revoked.projection, 2, "revoked"],
  ]) {
    const read = observed(async () => ({ kind: "projection", projection }));
    const script = scripted(final);
    const result = await runInstruction(
      host,
      request,
      { summary: read.invoke, model: script.port },
      { summary: { ...authorization, revision } },
    );
    assert.equal(read.calls.length, 1);
    assert.deepEqual(read.calls[0][0], { ...authorization, revision });
    assert.equal(script.inputs.length, 1);
    assert.deepEqual(script.inputs[0].tools, []);
    assert.equal(result.usage.modelRequests, 1);
    assert.equal(result.usage.toolAttempts, 0);
    assert.equal(result.provenance.summaryStatus, expected);
    assert.ok(!JSON.stringify(script.inputs).includes(authorization.scopeRef));
    if (expected === "available") {
      assert.equal(result.status, "completed");
      assert.equal(script.inputs[0].context.committedSummary.summary.feedback, event.feedback);
      assert.deepEqual(result.provenance.summary, {
        decisionId: authorization.decisionId,
        sourceRef: authorization.sourceRef,
        revision,
        sourcePolicyRevision: authorization.sourcePolicyRevision,
      });
    } else {
      assert.equal(result.status, "incomplete_context");
      assert.deepEqual(script.inputs[0].context.committedSummary, { status: expected });
      assert.equal(result.provenance.summary, undefined);
      assert.ok(!JSON.stringify(script.inputs).includes(event.feedback));
    }
    assert.deepEqual(ledger, { decision: "credited" });
  }
});

test("assessment lock invokes no configured port", async () => {
  const effect = observed(async () => {
    throw new Error("Locked port invoked");
  });
  const result = await runInstruction(
    { ...host, mode: "assessment_locked" },
    request,
    {
      model: model(effect.invoke),
      lesson: effect.invoke,
      practice: effect.invoke,
      memory: { recall: effect.invoke, remember: effect.invoke, forget: effect.invoke },
      summary: effect.invoke,
    },
    { requiredLesson: true, summary: { ...authorization, revision: 1 } },
  );
  assert.equal(result.status, "completed");
  assert.equal(result.plan.strategy, "pause");
  assert.deepEqual(result.plan.capabilities, []);
  assert.equal(result.provenance.summaryStatus, "denied");
  assert.equal(result.usage.modelRequests, 0);
  assert.equal(result.usage.toolAttempts, 0);
  assert.equal(effect.calls.length, 0);
});

test("cancellation discards late model requests", async () => {
  const controller = new AbortController();
  const ready = Promise.withResolvers();
  const late = Promise.withResolvers();
  const lesson = observed(async () => excerpt);
  const adapter = observed(async (_input, signal) => {
    ready.resolve(signal);
    return late.promise;
  });
  const pending = runInstruction(
    host,
    request,
    { model: model(adapter.invoke), lesson: lesson.invoke },
    { signal: controller.signal },
  );
  const signal = await ready.promise;
  controller.abort();
  const result = await pending;
  assert.equal(result.status, "cancelled");
  assert.equal(signal.aborted, true);
  late.resolve(tools(lessonCall));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(result.usage.modelRequests, 1);
  assert.equal(result.usage.toolAttempts, 0);
  assert.equal(adapter.calls.length, 1);
  assert.equal(lesson.calls.length, 0);
  assert.deepEqual(result.toolOutcomes, []);
});

test("deadline discards a late lesson and stops sequential dispatch", async () => {
  const late = Promise.withResolvers();
  const lesson = observed(async () => late.promise);
  const practice = observed(async () => suggestions);
  const script = scripted(tools(lessonCall, practiceCall), final);
  const result = await runInstruction(
    host,
    request,
    { model: script.port, lesson: lesson.invoke, practice: practice.invoke },
    { limits: { elapsedMs: 500 } },
  );
  assert.equal(result.status, "deadline_exceeded");
  assert.equal(lesson.calls.length, 1);
  assert.equal(lesson.calls[0][2].aborted, true);
  late.resolve(excerpt);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(practice.calls.length, 0);
  assert.equal(script.inputs.length, 1);
  assert.equal(result.usage.toolAttempts, 1);
  assert.equal(result.provenance.lesson, undefined);
  assert.deepEqual(result.toolOutcomes, []);
});

test("tool and model budgets prevent later dispatch", async () => {
  for (const [limits, reason, lessonCount] of [
    [{ toolAttempts: 1 }, "toolAttempts", 1],
    [{ modelRequests: 1 }, "modelRequests", 0],
  ]) {
    const lesson = observed(async () => excerpt);
    const practice = observed(async () => suggestions);
    const script = scripted(tools(lessonCall, practiceCall), final);
    const result = await runInstruction(
      host,
      request,
      { model: script.port, lesson: lesson.invoke, practice: practice.invoke },
      { limits },
    );
    assert.equal(result.status, "limit_exhausted");
    assert.equal(result.reason, reason);
    assert.equal(result.usage.modelRequests, 1);
    assert.equal(result.usage.toolAttempts, lessonCount);
    assert.equal(script.inputs.length, 1);
    assert.equal(lesson.calls.length, lessonCount);
    assert.equal(practice.calls.length, 0);
    assert.equal(result.advisory, undefined);
  }
});
