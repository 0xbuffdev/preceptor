# Session integration

Call `runInstruction(host, request, ports, options)` for bounded advisory assistance. Supply authenticated host policy separately from the learner's text. Planning needs no adapter. An assessment lock never invokes any port, including a configured model or summary reader.

## Connect a model

The `ModelPort` declares its provider and model identity and implements `generate(input, signal)`. Its input separates policy from untrusted learner text, alternating prior learner/assistant messages, tool results and optional committed summary context. The model receives typed operation descriptors, not callable functions.

Return one of the following response variants with matching attribution:

| Kind          | Contents                                   |
| ------------- | ------------------------------------------ |
| `final`       | Nonempty advisory text                     |
| `tools`       | A bounded list of typed operation requests |
| `unavailable` | `transient` or `unavailable` reason        |

Each response can include adapter-reported input/output token counts. These counts are informational, not independently enforced token limits. See the [custom model example](../examples/custom-model/index.ts).

## Lesson and practice

A lesson adapter receives the exact host-authorized reference, maximum excerpt size and abort signal. Return the matching document and revision, UTF-8 excerpt, actual byte count and completeness (`complete` or `truncated`), or a typed unavailable response. Preceptor never attempts an alternate lookup.

Set `options.requiredLesson: true` when generation requires a complete source. Otherwise the model may request `lesson.read` with empty arguments. Practice requests contain only topic and objective; return advisory suggestion strings. Enforce the source classification, scope and current access rights inside the adapter.

Add a scoped [memory port](memory.md) only when required. Committed academic summaries use the separate host-only [summary integration](summaries.md).

## Limits and usage

Both the host and request may narrow the nonnegative integer limits. The effective value is the smallest of the request, host and frozen library ceiling. Import `SESSION_LIMITS` for the versioned defaults.

| Limit             | Default |
| ----------------- | ------: |
| `inputBytes`      |  16,384 |
| `contextBytes`    |  65,536 |
| `lessonBytes`     |  16,384 |
| `toolResultBytes` |  32,768 |
| `responseBytes`   |  16,384 |
| `outputBytes`     |  65,536 |
| `memoryItems`     |      32 |
| `memoryFactBytes` |   2,048 |
| `modelRequests`   |       8 |
| `toolAttempts`    |      16 |
| `retries`         |       2 |
| `elapsedMs`       |  60,000 |

Input text/history, each model context, each model response and cumulative model output are measured as UTF-8 JSON envelopes. Tool result accounting charges the larger of the adapter response and normalized result envelope, including retry responses. Usage reports input bytes, peak model context, cumulative output and tool-result bytes, request and attempt counts, retries and memory items.

Structured input is limited to depth 8, 4,096 nodes, 32 object keys and 64 array elements. Tool batches are capped at 16. History must contain complete alternating learner/assistant pairs. Pass inert data, not executable proxies.

## Dispatch and termination

The dispatcher runs tool requests sequentially. Unknown, denied, invalid and duplicate calls consume an attempt; a valid call ID is reserved for the run even when its envelope is rejected. Before dispatch and after each result, the engine checks whether a follow-up model request fits the remaining budget. Usage and model provenance are recorded when the adapter is invoked. The model receives the remaining request count after its current invocation.

Only explicit transient model responses and idempotent lesson reads may be retried within the shared limits. Practice and memory mutations are never automatically replayed.

An abort signal and one monotonic deadline bound local waiting, even for noncooperative promises. Late results are discarded and dispatch stops. Synchronous adapter code cannot be preempted. The host controls transport limits, remote cancellation, provider quotas and actual costs.

## Handle the result

| Status               | Meaning                                                                               |
| -------------------- | ------------------------------------------------------------------------------------- |
| `completed`          | Plan or advisory result completed                                                     |
| `incomplete_context` | A requested context source was unavailable, denied, truncated or otherwise incomplete |
| `unavailable`        | Generation unavailable or provider/model response failed                              |
| `denied`             | Required lesson access was denied                                                     |
| `invalid_input`      | Invalid session input                                                                 |
| `limit_exhausted`    | A named resource or structure limit was exceeded                                      |
| `cancelled`          | Host cancellation                                                                     |
| `deadline_exceeded`  | Local deadline expired                                                                |

A required unavailable or truncated lesson stops generation. Optional tool failures or truncation yield incomplete context even if the model returns text. Inspect status, reason, tool outcomes, usage and provenance together. Completed outcomes remain visible if a later limit stops the run.

Memory admissions are not rolled back when later generation fails. Reconcile ambiguous remote outcomes in the host. Session advice cannot grant grades, enrollment or scheduling changes.
