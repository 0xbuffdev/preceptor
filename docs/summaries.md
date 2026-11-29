# Committed host-result summaries

Preceptor can use minimal feedback from an already committed host decision to personalize instruction. The official academic record stays with the host. The library cannot authenticate a grade, assess a submission or award credit.

## Project a committed event

Call `projectCommittedSummary(authorization, previous, event, knownEvent)` only in the authenticated host ingestion path.

The authorization identifies the permitted scope, decision, source, course, outcome, source-policy revision and consent. Events use `SUMMARY_SCHEMA_VERSION`, a committed marker, unique event ID, positive revision and disposition. Optional safe feedback is limited to 2,048 UTF-8 bytes. Corrections and revocations are full snapshots with an explicit earlier superseded revision. A revocation carries no feedback.

The reducer checks the JSON envelope size (8 KiB per incoming event and 16 KiB per stored projection) and validates the produced projection before returning it. The stored projection accommodates escaped identifiers and digests. Read responses are bounded to 16 KiB plus 64 bytes and any narrower session context limit.

See the [custom summary example](../examples/custom-summary/index.ts).

## Apply the projection atomically

Load the current decision projection and scope-wide receipt for the event ID in the same host transaction. Pass an undefined receipt only when the ID is genuinely unused. Persist returned projection and new receipt atomically; never replace an existing receipt.

| Delivery                                                    | Behavior                                   |
| ----------------------------------------------------------- | ------------------------------------------ |
| Exact replay                                                | No change                                  |
| Lower revision                                              | Current projection retained                |
| Conflicting content at the same revision or reused event ID | Decision withheld                          |
| Authorized newer full snapshot                              | Replaces or revokes the current projection |

If the reducer returns `conflictingDecisionId`, withhold that other decision in the same transaction. Resolve a conflict only with a newer independently authorized full snapshot referencing the withheld revision or later. Preserve revision and event markers across corrections and revocations.

Receipt digests use Node's built-in SHA-256 and hold no historic prose. They identify content; they do not authenticate events or prove erasure.

## Deliver context to a session

Provide the exact expected revision and source policy in host-only `options.summary` (`SummaryReadAuthorization`) and a scoped `ports.summary` (`SummaryReadPort`). Recheck authentication and consent when reading the current projection.

A session reads one bounded snapshot. Cancel active sessions and invalidate caches when authority or consent changes. Planning and locked assessments never invoke the summary adapter. Ordinary instruction works without one.

A requested missing, denied, stale, conflicting, revoked or unavailable projection produces explicitly incomplete context. Only an active matching summary reaches the model; scope keys and receipt markers are excluded. Feedback remains untrusted text. There is no model-callable summary ingestion or read operation.

## Inspect provenance

Session provenance reports `summaryStatus` and, when an active summary was delivered to a model invocation, the exact decision, source, snapshot revision and source-policy revision in `summary`. This reference is preserved even if generation subsequently fails. A requested but undelivered summary reports `not_delivered` when applicable. Provenance omits feedback and private receipt or scope data.

The host screens feedback for protected material, authenticates settled events, and enforces isolation, consent and deletion. Raw technical findings, hidden rubrics, private test cases and official record writes do not belong in this integration.
