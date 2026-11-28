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
  grants: [],
  consent: [],
  installed: [],
  lesson: {
    documentRef: "example",
    revision: "1",
    visibility: "public",
    kind: "lesson",
  },
};
const request: InstructionRequest = { assistance: "plan" };
const result = planInstruction(host, request);
if (result.status === "completed") {
  const strategy: string = result.strategy;
  const prompt: string | undefined = result.nextActions[0]?.text;
  console.log(strategy, prompt);
}

const adapter: ModelPort = {
  provider: "fixture",
  model: "offline",
  generate: async (input) => ({
    kind: "final",
    attribution: { provider: "fixture", model: "offline" },
    text: input.context.learner.text,
  }),
};
const memory: MemoryPort = {
  recall: async () => ({ kind: "facts", facts: [], completeness: "complete" }),
};
const session: SessionResult = await runInstruction(
  host,
  { assistance: "generate", text: "Recall" },
  { model: adapter, memory },
);
if (session.status === "completed") console.log(session.advisory);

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
if ("projection" in projected) {
  const projection = projected.projection;
  const summary: SummaryReadPort = async () => ({ kind: "projection", projection });
  const session = await runInstruction(
    host,
    { assistance: "generate", text: "Explain" },
    { model: adapter, summary },
    { summary: { ...authorization, revision: 1 } },
  );
  const reference: SummaryReference | undefined = session.provenance.summary;
  console.log(reference?.revision);
}
