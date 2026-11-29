# Architecture

Preceptor exposes three operations from the package root:

| Operation                 | Responsibility                                            |
| ------------------------- | --------------------------------------------------------- |
| `planInstruction`         | Pure instructional strategy and permission selection      |
| `runInstruction`          | Bounded session orchestration with optional host ports    |
| `projectCommittedSummary` | Pure projection of an authorized, committed host decision |

The package also exports the policy and summary versions, library session ceilings and TypeScript contracts. Internal modules are not public entry points.

```mermaid
flowchart LR
    H[Host] --> V[Validate inputs]
    V --> P[Policy and strategy]
    P --> S[Session]
    S --> D[Dispatcher]
    S --> M[Model port]
    D --> L[Lesson / practice / memory]
    S --> R[Result]
```

Contracts and validation define inert input and output data. Policy and strategy are deterministic. The session layer owns the deadline, budget and per-run state. Dispatch validates each model request before invoking a specific installed operation. Adapter implementations belong to the consumer. The only built-in module imported by the runtime is Node's `node:crypto` for summary digests.

## Authority and context

The host supplies authenticated mode and scope. Grants, consent, the mode ceiling and installed operations determine the effective capability set. Retrieved material, previous messages and model requests cannot extend permissions. Locked mode returns fixed process guidance without invoking a port.

The model receives structured policy, bounded untrusted context and descriptors of allowed operations. It never receives callable host adapters or an identity selector.

## Data boundaries

```mermaid
flowchart LR
    H[Authenticated host] --> S[Committed summary]
    H --> N[Scoped narrative memory]
    S --> C[Session context]
    N --> C
    C --> A[Advisory result]
```

The official academic record, narrative facts, transcript and review schedule are separate. The host commits official decisions and may supply minimal authorized summaries. Narrative memory operations are proposals; the storage adapter admits them atomically. The host owns transcripts and schedules. The core does not persist any of these records or award credit.

## Integration checklist

- Authenticate the learner and bind the mode, lesson revision and storage scope outside model control.
- Enforce consent, permissions, privacy and provider transport limits in each adapter.
- Use only minimal authorized lesson excerpts, active narrative facts and settled feedback cleared for disclosure.
- Cancel sessions when authority changes. Reconcile uncertain remote mutations without replaying a new identity.
- Verify isolation, deletion, costs and academic record handling in the actual host environment.

See [policy](policy.md), [sessions](sessions.md), [memory](memory.md) and [summaries](summaries.md) for integration details.
