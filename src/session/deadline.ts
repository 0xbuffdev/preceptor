import { RunFault } from "./budget";

export class Deadline {
  private readonly controller = new AbortController();
  private readonly timer: ReturnType<typeof setTimeout>;
  private readonly onCancel = () => this.controller.abort();
  private readonly expires: number;

  constructor(
    private readonly started: number,
    limit: number,
    private readonly external?: AbortSignal,
  ) {
    this.expires = started + limit;
    this.timer = setTimeout(
      () => this.controller.abort(),
      Math.max(0, this.expires - performance.now()),
    );
    external?.addEventListener("abort", this.onCancel, { once: true });
    if (external?.aborted) this.onCancel();
  }

  elapsed(): number {
    return performance.now() - this.started;
  }

  check() {
    if (this.external?.aborted) {
      this.controller.abort();
      throw new RunFault({ status: "cancelled", reason: "cancelled" });
    }
    if (this.controller.signal.aborted || performance.now() >= this.expires) {
      this.controller.abort();
      throw new RunFault({ status: "deadline_exceeded", reason: "deadline_exceeded" });
    }
  }

  async invoke<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.check();
    const signal = this.controller.signal;
    let rejectAbort: (() => void) | undefined;
    const termination = new Promise<never>((_, reject) => {
      rejectAbort = () => reject(new Error("terminated"));
      signal.addEventListener("abort", rejectAbort, { once: true });
      if (signal.aborted) rejectAbort();
    });
    try {
      const work = Promise.resolve().then(() => {
        this.check();
        return operation(signal);
      });
      const result = await Promise.race([work, termination]);
      this.check();
      return result;
    } catch {
      this.check();
      throw new RunFault({ status: "unavailable", reason: "provider_failure" });
    } finally {
      if (rejectAbort) signal.removeEventListener("abort", rejectAbort);
    }
  }

  close() {
    clearTimeout(this.timer);
    this.external?.removeEventListener("abort", this.onCancel);
  }
}
