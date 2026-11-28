import {
  type HostPolicy,
  type MemoryFact,
  type MemoryPort,
  type ModelPort,
  POLICY_REVISION,
  runInstruction,
} from "../../src/index";

const host: HostPolicy = {
  policyRevision: POLICY_REVISION,
  sessionId: "example-session",
  mode: "guided_learning",
  grants: ["memory.recall"],
  consent: ["memory.recall"],
  installed: ["memory.recall"],
};

// This synthetic read-only fixture represents an already authorized host scope.
const fact: MemoryFact = {
  factId: "example-fact",
  kind: "preference",
  text: "Prefers small worked examples.",
  actor: "learner",
  revision: 1,
  sourceRef: "example-source",
};
const memory: MemoryPort = {
  recall: async (query) => {
    const fits =
      query.limit > 0 &&
      new TextEncoder().encode(JSON.stringify(fact)).length <= query.maxFactBytes;
    return {
      kind: "facts",
      facts: fits ? [fact] : [],
      completeness: fits ? "complete" : "truncated",
    };
  },
};

const model: ModelPort = {
  provider: "example",
  model: "offline",
  generate: async (input) => {
    const attribution = { provider: "example", model: "offline" };
    if (input.context.toolResults.length === 0)
      return {
        kind: "tools",
        attribution,
        requests: [{ callId: "recall", operation: "memory.recall", arguments: { limit: 1 } }],
      };
    return { kind: "final", attribution, text: "Try a small worked example." };
  },
};

console.log(
  await runInstruction(
    host,
    { assistance: "generate", text: "Help me practice" },
    { memory, model },
  ),
);
