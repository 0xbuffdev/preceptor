import type { MemoryMutationResponse } from "./memory";
import type { Capability, InstructionIntent, InstructionPlan, LessonReference } from "./policy";
import type { SummaryContext, SummaryReadAuthorization, SummaryReference } from "./summary";

export interface SessionLimits {
  readonly contextBytes: number;
  readonly inputBytes: number;
  readonly lessonBytes: number;
  readonly toolResultBytes: number;
  readonly responseBytes: number;
  readonly outputBytes: number;
  readonly memoryItems: number;
  readonly memoryFactBytes: number;
  readonly modelRequests: number;
  readonly toolAttempts: number;
  readonly retries: number;
  readonly elapsedMs: number;
}

export const SESSION_LIMITS: Readonly<SessionLimits> = Object.freeze({
  contextBytes: 65_536,
  inputBytes: 16_384,
  lessonBytes: 16_384,
  toolResultBytes: 32_768,
  responseBytes: 16_384,
  outputBytes: 65_536,
  memoryItems: 32,
  memoryFactBytes: 2_048,
  modelRequests: 8,
  toolAttempts: 16,
  retries: 2,
  elapsedMs: 60_000,
});

export interface HistoryMessage {
  readonly role: "learner" | "assistant";
  readonly text: string;
}

export interface SessionRequest {
  readonly assistance: "plan" | "generate";
  readonly intent?: InstructionIntent;
  readonly text: string;
  readonly history?: readonly HistoryMessage[];
  readonly limits?: Partial<SessionLimits>;
}

export interface SessionOptions {
  readonly limits?: Partial<SessionLimits>;
  readonly requiredLesson?: boolean;
  readonly summary?: SummaryReadAuthorization;
  readonly signal?: AbortSignal;
}

export interface ModelIdentity {
  readonly provider: string;
  readonly model: string;
}

export interface ReportedUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface SessionUsage {
  readonly inputBytes: number;
  readonly modelRequests: number;
  readonly toolAttempts: number;
  readonly retries: number;
  readonly contextBytes: number;
  readonly modelOutputBytes: number;
  readonly toolResultBytes: number;
  readonly memoryItems: number;
  readonly adapterReportedUsage: readonly ReportedUsage[];
}

export type ToolReason =
  | "invalid_call"
  | "duplicate_call_id"
  | "unknown_operation"
  | "invalid_arguments"
  | "not_permitted"
  | "not_installed"
  | "truncated"
  | "source_mismatch"
  | "malformed_result"
  | "not_found"
  | "provider_denied"
  | "provider_unavailable"
  | "transient"
  | "provider_failure"
  | "memory_not_eligible"
  | "memory_declined";

export interface ToolOutcome {
  readonly operation?: Capability;
  readonly status: "completed" | "incomplete_context" | "denied" | "invalid_input" | "unavailable";
  readonly reason?: ToolReason;
  readonly mutation?: MemoryMutationResponse;
}

export interface SessionProvenance {
  readonly policyRevision: InstructionPlan["policyRevision"];
  readonly model?: ModelIdentity;
  readonly lesson?: LessonReference;
  readonly summaryStatus?: SummaryContext["status"] | "not_delivered";
  readonly summary?: SummaryReference;
}

interface SessionEvidence {
  readonly usage: SessionUsage;
  readonly provenance: SessionProvenance;
  readonly toolOutcomes: readonly ToolOutcome[];
}

export type SessionFailure =
  | { readonly status: "invalid_input"; readonly reason: "invalid_session_input" }
  | {
      readonly status: "unavailable";
      readonly reason: "model_unavailable" | "provider_failure" | "malformed_response";
    }
  | { readonly status: "denied"; readonly reason: "required_lesson_denied" }
  | { readonly status: "limit_exhausted"; readonly reason: keyof SessionLimits | "structure" }
  | { readonly status: "cancelled"; readonly reason: "cancelled" }
  | { readonly status: "deadline_exceeded"; readonly reason: "deadline_exceeded" };

export type SessionResult = SessionEvidence &
  (
    | { readonly status: "completed"; readonly plan: InstructionPlan; readonly advisory?: string }
    | {
        readonly status: "incomplete_context";
        readonly reason:
          | "required_lesson_unavailable"
          | "tool_context_incomplete"
          | "summary_context_incomplete";
        readonly plan: InstructionPlan;
        readonly advisory?: string;
      }
    | SessionFailure
  );
