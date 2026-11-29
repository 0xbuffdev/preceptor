import assert from "node:assert/strict";
import * as preceptor from "@0xbuff/preceptor";

assert.deepEqual(Object.keys(preceptor).sort(), [
  "POLICY_REVISION",
  "SESSION_LIMITS",
  "SUMMARY_SCHEMA_VERSION",
  "planInstruction",
  "projectCommittedSummary",
  "runInstruction",
]);
const host = {
  policyRevision: preceptor.POLICY_REVISION,
  sessionId: "offline-example",
  mode: "guided_learning",
  grants: [],
  consent: [],
  installed: [],
};
const plan = preceptor.planInstruction(host, { assistance: "plan", intent: "question" });
assert.equal(plan.status, "completed");
assert.equal(plan.strategy, "question");
assert.ok(plan.nextActions[0].text.length > 0);
assert.deepEqual(plan.capabilities, []);
assert.deepEqual(preceptor.planInstruction(host, { assistance: "generate" }), {
  status: "unavailable",
  policyRevision: preceptor.POLICY_REVISION,
  reason: "model_unavailable",
});
const defense = {
  ...host,
  mode: "defense_preparation",
  grants: ["lesson.read"],
  consent: ["lesson.read"],
  installed: ["lesson.read"],
  lesson: { documentRef: "example", revision: "1", visibility: "public", kind: "lesson" },
};
const denied = preceptor.planInstruction(defense, { assistance: "plan" });
assert.equal(denied.status, "completed");
assert.deepEqual(denied.capabilities, []);
assert.ok(denied.denials.some((entry) => entry.reason === "public_criteria_required"));
const permitted = preceptor.planInstruction(
  {
    ...defense,
    lesson: { ...defense.lesson, kind: "assessment_criteria" },
  },
  { assistance: "plan" },
);
assert.equal(permitted.status, "completed");
assert.deepEqual(permitted.capabilities, ["lesson.read"]);
await assert.rejects(import("@0xbuff/preceptor/dist/index.js"), {
  code: "ERR_PACKAGE_PATH_NOT_EXPORTED",
});

const session = await preceptor.runInstruction(
  host,
  { assistance: "generate", text: "Explain" },
  {
    model: {
      provider: "fixture",
      model: "offline",
      generate: async (input) => ({
        kind: "final",
        attribution: { provider: "fixture", model: "offline" },
        text: input.context.learner.text,
      }),
    },
  },
);
assert.equal(session.status, "completed");
assert.equal(session.advisory, "Explain");
assert.equal(session.usage.modelRequests, 1);

const summaryAuth = {
  scopeRef: "scope",
  decisionId: "decision",
  sourceRef: "source",
  courseRef: "course",
  outcomeRef: "outcome",
  sourcePolicyRevision: "1",
  consent: true,
};
const { consent, ...refs } = summaryAuth;
assert.equal(consent, true);
const projected = preceptor.projectCommittedSummary(summaryAuth, undefined, {
  ...refs,
  schemaVersion: preceptor.SUMMARY_SCHEMA_VERSION,
  committed: true,
  eventId: "event",
  revision: 1,
  disposition: "credited",
});
assert.equal(projected.status, "applied");
assert.equal(projected.projection.summary.disposition, "credited");
