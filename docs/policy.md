# Instructional policy

Use `planInstruction(host, request)` to choose a teaching strategy and determine which operations the tutor may use. Planning is deterministic and requires no model, storage or network connection.

The host authenticates the session and supplies its mode, grants, consent, installed capability names and, where needed, the exact lesson reference. Pass learner intent separately. Do not derive authority from learner text or model output.

## Plan a session

```ts
import { type HostPolicy, planInstruction, POLICY_REVISION } from "@0xbuff/preceptor";

const host: HostPolicy = {
  policyRevision: POLICY_REVISION,
  sessionId: "example",
  mode: "guided_learning",
  grants: [],
  consent: [],
  installed: [],
};

const result = planInstruction(host, { assistance: "plan", intent: "question" });
if (result.status === "completed") {
  console.log(result.nextActions[0]?.text);
}
```

A completed plan contains the policy version, mode, strategy, selection reason, effective capability set, typed denials and fixed prompts. These prompts do not inspect work or claim to have read lessons. With `assistance: "generate"`, the pure planner returns `model_unavailable` except in locked mode. Use [session integration](sessions.md) for model-assisted instruction.

## Modes and strategies

| Host mode             | Default    | Other supported strategies                |
| --------------------- | ---------- | ----------------------------------------- |
| `guided_learning`     | `explain`  | `question`, `hint`, `practice`, `reflect` |
| `ungraded_practice`   | `practice` | `question`, `hint`, `reflect`             |
| `retrieval_coaching`  | `retrieve` | `question`, `reflect`, `practice`         |
| `defense_preparation` | `question` | `reflect`, `hint`                         |
| `assessment_locked`   | `pause`    | None                                      |

Unsupported intents fall back to the mode default. A locked assessment always returns fixed public process guidance and an empty capability set. Optional non-credit difficulty (`low`, `medium`, `high`) and progress (`starting`, `practicing`, `reviewing`) signals can affect fixed prompts, never permissions.

## Capabilities

The closed operation vocabulary is `lesson.read`, `practice.suggest`, `memory.recall`, `memory.remember` and `memory.forget`. An operation must be within the mode ceiling, appear in the grants and consent lists, and be installed. Empty lists grant nothing. Defense preparation denies memory writes and forget operations.

Lesson access requires an exact document reference and revision with `visibility` (`public` or `restricted`) and `kind` (`lesson` or `assessment_criteria`). Defense preparation accepts only public assessment criteria. The host must authenticate and attest the classification of the exact revision. Missing classification rejects the input.

Installed capability names describe availability. The session engine also checks that the corresponding callable adapter is present.

## Validation

Use `POLICY_REVISION` from the package. Unknown fields, modes, revisions, intents, duplicate capabilities, invalid references and malformed data are rejected with fixed diagnostic reasons. Identifiers must be nonempty, trimmed and at most 256 UTF-8 bytes.

Pass inert plain data from a bounded transport. Validation rejects accessors and unusual prototypes; it is not a sandbox for executable proxies. Authenticate requests, scope adapters and enforce consent in the host.
