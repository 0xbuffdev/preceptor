import type { SummaryContext, SummaryReadAuthorization } from "../contracts/summary";
import type { SummaryReadPort } from "../ports/summary";
import { record } from "../validation/data";
import { SUMMARY_READ_BYTES, sameLineage, summaryProjection } from "../validation/summary";
import { type Budget, RunFault } from "./budget";
import type { Deadline } from "./deadline";

export async function readSummary(
  authorization: SummaryReadAuthorization,
  port: SummaryReadPort | undefined,
  budget: Budget,
  deadline: Deadline,
): Promise<SummaryContext> {
  if (!authorization.consent) return { status: "denied" };
  if (!port) return { status: "unavailable" };
  deadline.check();
  let raw: unknown;
  try {
    raw = await deadline.invoke((signal) =>
      port({ ...authorization }, Math.min(SUMMARY_READ_BYTES, budget.limits.contextBytes), signal),
    );
  } catch (error) {
    if (error instanceof RunFault && error.failure.reason === "provider_failure")
      return { status: "unavailable" };
    throw error;
  }
  let data: unknown;
  try {
    data = budget.read(
      raw,
      Math.min(SUMMARY_READ_BYTES, budget.limits.contextBytes),
      "contextBytes",
    ).value;
  } catch (error) {
    if (error instanceof RunFault && error.failure.reason === "malformed_response")
      return { status: "malformed" };
    throw error;
  }
  const unavailable = record(data, ["kind", "reason"]);
  if (unavailable?.kind === "unavailable") {
    if (unavailable.reason === "denied") return { status: "denied" };
    if (unavailable.reason === "unavailable") return { status: "unavailable" };
    return { status: "malformed" };
  }
  const response = record(data, ["kind", "projection"]);
  if (response?.kind !== "projection") return { status: "malformed" };
  let projection: ReturnType<typeof summaryProjection>;
  try {
    projection = summaryProjection(response.projection);
  } catch {
    return { status: "malformed" };
  }
  if (!projection) return { status: "malformed" };
  if (!sameLineage(authorization, projection)) return { status: "denied" };
  if (
    projection.revision !== authorization.revision ||
    projection.sourcePolicyRevision !== authorization.sourcePolicyRevision
  )
    return { status: "stale" };
  if (projection.status !== "active") return { status: projection.status };
  return { status: "available", summary: projection.summary };
}
