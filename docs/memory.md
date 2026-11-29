# Narrative memory

Add a `MemoryPort` to `SessionPorts.memory` to recall learner preferences, struggles and observations or propose changes. Install and authorize each operation separately. Planning and model assistance work without memory. Locked assessments never call a memory port.

## Operations

| Operation         | Model request                                                          |
| ----------------- | ---------------------------------------------------------------------- |
| `memory.recall`   | Optional topic and item limit                                          |
| `memory.remember` | Kind and text, with an exact fact ID and expected revision for updates |
| `memory.forget`   | Fact ID and expected revision                                          |

A remember request without an update target creates a fact. It is not an upsert. Updates and forget requests target only model-owned revisions already delivered to the model during the current run. The model cannot choose the actor, source lineage, durable operation identity, scope or consent epoch.

The engine validates requests and responses, bounds UTF-8 envelopes and the remaining recall count, and counts every attempt. The fact-size limit applies to serialized proposals and returned facts; the adapter receives the maximum and must also bound admitted facts.

See the [custom memory example](../examples/custom-memory/index.ts) for a synthetic read-only adapter.

## Bind memory to the host

Bind each adapter to one authenticated scope and current consent/session epoch. Reauthorize every operation. Atomically assign the model actor, source lineage and durable operation ID. The run-local session ID and attempt are correlation coordinates, not durable authorization; model call IDs must not determine storage identity.

When authorized, identical operation replay returns its previous receipt. Decline conflicting payloads, stale revisions, learner-edited targets and revoked consent. Never automatically retry mutations. Return active facts only and report truncation accurately.

A newer recalled revision or successful mutation removes superseded facts from subsequent model context while preserving unrelated facts. The recall identity and completeness still describe the original recall. Usage already charged is not refunded.

## Deletion and consent

Retraction removes a fact from active recall. The host must prevent old source, operation and session lineage from recreating deleted facts, including after a cache rebuild or restore. Keep minimal opaque suppression markers; do not retain deleted prose as a denylist.

Use `MemoryLifecyclePort` for a separate authenticated export/deletion boundary. It is not a session adapter or model-callable operation. The host manages retention, backup deletion, consent and physical erasure. Preceptor supplies contracts and validates the session boundary, but does not implement storage or certify deletion.

## Reconcile mutations

A validated applied receipt appears in tool outcomes even if later generation fails. Cancellation, deadline expiry, malformed or oversized responses can leave the remote mutation outcome unknown. Reconcile that outcome in the host without creating a new operation identity. Start a fresh authorized session after scope or consent changes.

Narrative observations remain advisory. Keep them separate from [committed academic summaries](summaries.md), transcripts and scheduling data.
