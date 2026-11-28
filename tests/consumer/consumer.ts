import {
  type HostPolicy,
  type InstructionRequest,
  type MemoryPort,
  type ModelPort,
  POLICY_REVISION,
  planInstruction,
  runInstruction,
  type SessionResult,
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
