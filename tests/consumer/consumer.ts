import {
  type CommittedSummaryEvent,
  type HostPolicy,
  type InstructionRequest,
  type MemoryPort,
  type ModelPort,
  POLICY_REVISION,
  planInstruction,
  projectCommittedSummary,
  runInstruction,
  type SessionResult,
  SUMMARY_SCHEMA_VERSION,
  type SummaryAuthorization,
  type SummaryReadPort,
  type SummaryReference,
} from "@0xbuff/preceptor";

const host: HostPolicy = {
  policyRevision: POLICY_REVISION,
  sessionId: "typed-consumer",
  mode: "retrieval_coaching",
  grants: ["memory.recall"],
  consent: ["memory.recall"],
  installed: ["memory.recall"],
  lesson: {
    documentRef: "example",
    revision: "1",
    visibility: "public",
    kind: "lesson",
  },
};
const request: InstructionRequest = { assistance: "plan" };
const result = planInstruction(host, request);
if (result.status !== "completed") throw new Error("Planning failed");
const strategy: string = result.strategy;
const prompt: string | undefined = result.nextActions[0]?.text;
if (!strategy || !prompt) throw new Error("Missing plan");

let modelCalls = 0;
let recalls = 0;
const adapter: ModelPort = {
  provider: "fixture",
  model: "offline",
  generate: async (input) => {
    modelCalls++;
    const attribution = { provider: "fixture", model: "offline" };
    if (input.context.toolResults.length === 0)
      return {
        kind: "tools",
        attribution,
        requests: [{ callId: "recall", operation: "memory.recall", arguments: { limit: 1 } }],
      };
    return { kind: "final", attribution, text: input.context.learner.text };
  },
};
const memory: MemoryPort = {
  recall: async () => {
    recalls++;
    return { kind: "facts", facts: [], completeness: "complete" };
  },
};
const session: SessionResult = await runInstruction(
  host,
  { assistance: "generate", text: "Recall" },
  { model: adapter, memory },
);
if (
  session.status !== "completed" ||
  session.advisory !== "Recall" ||
  session.usage.modelRequests !== 2 ||
  session.usage.toolAttempts !== 1 ||
  modelCalls !== 2 ||
  recalls !== 1
)
  throw new Error("Typed memory consumer failed");

const authorization: SummaryAuthorization = {
  scopeRef: "synthetic-scope",
  decisionId: "synthetic-decision",
  sourceRef: "synthetic-source",
  courseRef: "synthetic-course",
  outcomeRef: "synthetic-outcome",
  sourcePolicyRevision: "1",
  consent: true,
};
const committed: CommittedSummaryEvent = {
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
};
const projected = projectCommittedSummary(authorization, undefined, committed);
if (!("projection" in projected)) throw new Error("Summary projection failed");
const projection = projected.projection;
const summary: SummaryReadPort = async () => ({ kind: "projection", projection });
const summaryModel: ModelPort = {
  ...adapter,
  generate: async (input) => ({
    kind: "final",
    attribution: { provider: "fixture", model: "offline" },
    text: input.context.committedSummary?.status ?? "missing",
  }),
};
const summarySession = await runInstruction(
  host,
  { assistance: "generate", text: "Explain" },
  { model: summaryModel, summary },
  { summary: { ...authorization, revision: 1 } },
);
const reference: SummaryReference | undefined = summarySession.provenance.summary;
if (
  summarySession.status !== "completed" ||
  summarySession.advisory !== "available" ||
  reference?.revision !== 1
)
  throw new Error("Typed summary consumer failed");
console.log("Typed installed consumer passed.");
