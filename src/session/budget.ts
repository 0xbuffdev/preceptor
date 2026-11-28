import type {
  ReportedUsage,
  SessionFailure,
  SessionLimits,
  SessionUsage,
} from "../contracts/session";
import { DataFault, snapshot } from "../validation/data";

export class RunFault extends Error {
  constructor(readonly failure: SessionFailure) {
    super(failure.reason);
  }
}

export class Budget {
  private requests = 0;
  private attempts = 0;
  private retryCount = 0;
  private context = 0;
  private output = 0;
  private toolBytes = 0;
  private toolResponseCredit = 0;
  private input = 0;
  private recalled = 0;
  private reported: ReportedUsage[] = [];

  constructor(readonly limits: SessionLimits) {}

  fail(reason: keyof SessionLimits | "structure"): never {
    throw new RunFault({ status: "limit_exhausted", reason });
  }

  checkModelRequest() {
    if (this.requests >= this.limits.modelRequests) this.fail("modelRequests");
    if (this.limits.responseBytes === 0) this.fail("responseBytes");
    if (this.output >= this.limits.outputBytes) this.fail("outputBytes");
  }

  modelRequest() {
    this.checkModelRequest();
    this.requests++;
  }

  toolAttempt() {
    if (this.attempts >= this.limits.toolAttempts) this.fail("toolAttempts");
    this.attempts++;
    this.toolResponseCredit = 0;
  }

  retry(): boolean {
    if (this.retryCount >= this.limits.retries) return false;
    this.retryCount++;
    return true;
  }

  read(
    value: unknown,
    limit: number,
    reason: keyof SessionLimits,
  ): { value: unknown; bytes: number } {
    try {
      return snapshot(value, limit);
    } catch (error) {
      if (error instanceof DataFault) {
        if (error.kind === "limit") this.fail(reason);
        if (error.kind === "structure") this.fail("structure");
      }
      throw new RunFault({ status: "unavailable", reason: "malformed_response" });
    }
  }

  modelResponse(value: unknown): unknown {
    const remaining = this.limits.outputBytes - this.output;
    const limit = Math.min(this.limits.responseBytes, remaining);
    const result = this.read(
      value,
      limit,
      remaining < this.limits.responseBytes ? "outputBytes" : "responseBytes",
    );
    this.output += result.bytes;
    return result.value;
  }

  toolResponse(value: unknown): unknown {
    const result = this.read(
      value,
      this.limits.toolResultBytes - this.toolBytes,
      "toolResultBytes",
    );
    this.toolBytes += result.bytes;
    this.toolResponseCredit = result.bytes;
    return result.value;
  }

  toolContext(value: unknown) {
    const result = this.read(
      value,
      this.limits.toolResultBytes - this.toolBytes + this.toolResponseCredit,
      "toolResultBytes",
    );
    // The adapter envelope and the normalized context describe the same result.
    // Charge the larger envelope, not two copies; previous retry responses stay charged.
    this.toolBytes += Math.max(0, result.bytes - this.toolResponseCredit);
    this.toolResponseCredit = 0;
  }

  recallItems(count: number) {
    if (count > this.limits.memoryItems - this.recalled) this.fail("memoryItems");
    this.recalled += count;
  }

  inputContext(bytes: number) {
    this.input = bytes;
  }

  modelContext(value: unknown) {
    const result = this.read(value, this.limits.contextBytes, "contextBytes");
    this.context = Math.max(this.context, result.bytes);
  }

  report(value: ReportedUsage) {
    this.reported.push({ ...value });
  }

  remaining(elapsedMs: number): SessionLimits {
    return {
      ...this.limits,
      memoryItems: this.limits.memoryItems - this.recalled,
      modelRequests: this.limits.modelRequests - this.requests,
      toolAttempts: this.limits.toolAttempts - this.attempts,
      retries: this.limits.retries - this.retryCount,
      outputBytes: this.limits.outputBytes - this.output,
      responseBytes: Math.min(this.limits.responseBytes, this.limits.outputBytes - this.output),
      toolResultBytes: this.limits.toolResultBytes - this.toolBytes,
      elapsedMs: Math.max(0, this.limits.elapsedMs - Math.ceil(elapsedMs)),
    };
  }

  usage(): SessionUsage {
    return {
      modelRequests: this.requests,
      toolAttempts: this.attempts,
      retries: this.retryCount,
      contextBytes: this.context,
      inputBytes: this.input,
      modelOutputBytes: this.output,
      toolResultBytes: this.toolBytes,
      memoryItems: this.recalled,
      adapterReportedUsage: this.reported.map((entry) => ({ ...entry })),
    };
  }
}
