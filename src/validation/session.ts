import type { InstructionIntent } from "../contracts/policy";
import {
  type HistoryMessage,
  SESSION_LIMITS,
  type SessionLimits,
  type SessionOptions,
  type SessionRequest,
} from "../contracts/session";
import { INTENTS } from "../contracts/vocabulary";
import type { MemoryPort } from "../ports/memory";
import type { ModelPort, SessionPorts } from "../ports/session";
import { boundedArray, identifier, oneOf, record } from "./data";
import { summaryReadAuthorization } from "./summary";

const keys = Object.keys(SESSION_LIMITS) as (keyof SessionLimits)[];

export function limits(value: unknown): Partial<SessionLimits> | undefined {
  const data = record(value, keys);
  if (!data) return;
  const result: Partial<Record<keyof SessionLimits, number>> = {};
  for (const key of keys) {
    if (!Object.hasOwn(data, key)) continue;
    const item = data[key];
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0) return;
    result[key] = item;
  }
  return result;
}

export function effectiveLimits(
  host: Partial<SessionLimits>,
  request: Partial<SessionLimits>,
): SessionLimits {
  const result: Record<keyof SessionLimits, number> = { ...SESSION_LIMITS };
  for (const key of keys) {
    result[key] = Math.min(SESSION_LIMITS[key], host[key] ?? Infinity, request[key] ?? Infinity);
  }
  return result;
}

export function sessionOptions(value: unknown): SessionOptions | undefined {
  const data = record(value, ["limits", "requiredLesson", "signal", "summary"]);
  if (!data) return;
  const result = {
    limits: Object.hasOwn(data, "limits") ? limits(data.limits) : {},
    requiredLesson: Object.hasOwn(data, "requiredLesson") ? data.requiredLesson : false,
  };
  if (!result.limits || typeof result.requiredLesson !== "boolean") return;
  if (Object.hasOwn(data, "signal") && !(data.signal instanceof AbortSignal)) return;
  const summary = Object.hasOwn(data, "summary")
    ? summaryReadAuthorization(data.summary)
    : undefined;
  if (Object.hasOwn(data, "summary") && !summary) return;
  return {
    ...(summary ? { summary } : {}),
    limits: result.limits,
    requiredLesson: result.requiredLesson,
    ...(data.signal instanceof AbortSignal ? { signal: data.signal } : {}),
  };
}

export function sessionRequest(value: unknown): SessionRequest | undefined {
  const data = record(value, ["assistance", "intent", "text", "history", "limits"]);
  if (
    !data ||
    !oneOf(data.assistance, ["plan", "generate"] as const) ||
    typeof data.text !== "string"
  )
    return;
  let intent: InstructionIntent | undefined;
  if (Object.hasOwn(data, "intent")) {
    if (!oneOf(data.intent, INTENTS)) return;
    intent = data.intent;
  }
  const history: HistoryMessage[] = [];
  if (Object.hasOwn(data, "history")) {
    const entries = boundedArray(data.history, 64);
    if (!entries || entries.length % 2 !== 0) return;
    for (const [index, entry] of entries.entries()) {
      const message = record(entry, ["role", "text"]);
      const role = index % 2 === 0 ? "learner" : "assistant";
      if (!message || message.role !== role || typeof message.text !== "string") return;
      history.push({ role, text: message.text });
    }
  }
  const narrowed = Object.hasOwn(data, "limits") ? limits(data.limits) : {};
  if (!narrowed) return;
  return {
    assistance: data.assistance,
    text: data.text,
    ...(intent ? { intent } : {}),
    history,
    limits: narrowed,
  };
}

export function sessionPorts(value: unknown): SessionPorts | undefined {
  const data = record(value, ["model", "lesson", "practice", "memory", "summary"]);
  if (!data) return;
  let model: ModelPort | undefined;
  if (Object.hasOwn(data, "model")) {
    const adapter = record(data.model, ["provider", "model", "generate"]);
    if (
      !adapter ||
      !identifier(adapter.provider) ||
      !identifier(adapter.model) ||
      typeof adapter.generate !== "function"
    )
      return;
    model = {
      provider: adapter.provider,
      model: adapter.model,
      generate: adapter.generate as ModelPort["generate"],
    };
  }
  let memory: MemoryPort | undefined;
  if (Object.hasOwn(data, "memory")) {
    const adapter = record(data.memory, ["recall", "remember", "forget"]);
    if (!adapter) return;
    for (const key of ["recall", "remember", "forget"] as const) {
      if (Object.hasOwn(adapter, key) && typeof adapter[key] !== "function") return;
    }
    memory = {
      ...(typeof adapter.recall === "function"
        ? { recall: adapter.recall as NonNullable<MemoryPort["recall"]> }
        : {}),
      ...(typeof adapter.remember === "function"
        ? { remember: adapter.remember as NonNullable<MemoryPort["remember"]> }
        : {}),
      ...(typeof adapter.forget === "function"
        ? { forget: adapter.forget as NonNullable<MemoryPort["forget"]> }
        : {}),
    };
  }
  if (Object.hasOwn(data, "lesson") && typeof data.lesson !== "function") return;
  if (Object.hasOwn(data, "practice") && typeof data.practice !== "function") return;
  if (Object.hasOwn(data, "summary") && typeof data.summary !== "function") return;
  return {
    ...(model ? { model } : {}),
    ...(typeof data.summary === "function"
      ? { summary: data.summary as NonNullable<SessionPorts["summary"]> }
      : {}),
    ...(memory ? { memory } : {}),
    ...(typeof data.lesson === "function"
      ? { lesson: data.lesson as NonNullable<SessionPorts["lesson"]> }
      : {}),
    ...(typeof data.practice === "function"
      ? { practice: data.practice as NonNullable<SessionPorts["practice"]> }
      : {}),
  };
}
