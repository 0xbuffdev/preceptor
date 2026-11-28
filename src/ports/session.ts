import type { InstructionPlan, LessonReference } from "../contracts/policy";
import type {
  HistoryMessage,
  ModelIdentity,
  ReportedUsage,
  SessionLimits,
  ToolOutcome,
} from "../contracts/session";

export type ToolDescriptor =
  | { readonly operation: "lesson.read"; readonly arguments: readonly [] }
  | {
      readonly operation: "practice.suggest";
      readonly arguments: readonly ["topic", "objective"];
    };

export type ToolRequest =
  | {
      readonly callId: string;
      readonly operation: "lesson.read";
      readonly arguments: Readonly<Record<string, never>>;
    }
  | {
      readonly callId: string;
      readonly operation: "practice.suggest";
      readonly arguments: PracticeRequest;
    };

export interface PracticeRequest {
  readonly topic: string;
  readonly objective: string;
}

export type LessonResponse =
  | {
      readonly kind: "excerpt";
      readonly documentRef: string;
      readonly revision: string;
      readonly text: string;
      readonly bytes: number;
      readonly completeness: "complete" | "truncated";
    }
  | {
      readonly kind: "unavailable";
      readonly reason: "not_found" | "denied" | "unavailable" | "transient";
    };

export type PracticeResponse =
  | { readonly kind: "suggestions"; readonly suggestions: readonly string[] }
  | { readonly kind: "unavailable"; readonly reason: "denied" | "unavailable" | "transient" };

export type ToolContext = ToolOutcome & {
  readonly callId?: string;
  readonly lesson?: Extract<LessonResponse, { kind: "excerpt" }>;
  readonly suggestions?: readonly string[];
};

export interface ModelInput {
  readonly policy: Pick<InstructionPlan, "policyRevision" | "mode" | "strategy" | "nextActions">;
  readonly context: {
    readonly learner: { readonly role: "learner"; readonly text: string };
    readonly history: readonly HistoryMessage[];
    readonly toolResults: readonly ToolContext[];
  };
  readonly tools: readonly ToolDescriptor[];
  readonly remaining: SessionLimits;
}

type Attribution = {
  readonly attribution: ModelIdentity;
  readonly usage?: ReportedUsage;
};

export type ModelResponse = Attribution &
  (
    | { readonly kind: "final"; readonly text: string }
    | { readonly kind: "tools"; readonly requests: readonly ToolRequest[] }
    | { readonly kind: "unavailable"; readonly reason: "transient" | "unavailable" }
  );

export interface ModelPort extends ModelIdentity {
  readonly generate: (input: ModelInput, signal: AbortSignal) => Promise<ModelResponse>;
}

export interface SessionPorts {
  readonly model?: ModelPort;
  readonly lesson?: (
    reference: LessonReference,
    maxBytes: number,
    signal: AbortSignal,
  ) => Promise<LessonResponse>;
  readonly practice?: (
    request: PracticeRequest,
    signal: AbortSignal,
  ) => Promise<PracticeResponse>;
}
