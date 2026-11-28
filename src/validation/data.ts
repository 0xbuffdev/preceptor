export function record(
  value: unknown,
  allowed: readonly string[],
): Record<string, unknown> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return;
  const keys = Reflect.ownKeys(value);
  if (keys.length > allowed.length) return;
  const snapshot: Record<string, unknown> = Object.create(null);
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) return;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) return;
    snapshot[key] = descriptor.value;
  }
  return snapshot;
}

export function oneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return options.some((option) => option === value);
}

export function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value.trim() === value &&
    new TextEncoder().encode(value).length <= 256
  );
}

export class DataFault extends Error {
  constructor(readonly kind: "invalid" | "limit" | "structure") {
    super(kind);
  }
}

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function boundedArray(value: unknown, max: number): unknown[] | undefined {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return;
  const length: unknown = Object.getOwnPropertyDescriptor(value, "length")?.value;
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0 || length > max)
    return;
  if (Reflect.ownKeys(value).length !== length + 1) return;
  const items: unknown[] = [];
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) return;
    items.push(descriptor.value);
  }
  return items;
}

// Copy inert data and account its JSON UTF-8 envelope incrementally. Never stringify
// an untrusted object directly (toJSON, getters, cycles and unbounded depth).
export function snapshot(value: unknown, maximum: number): { value: unknown; bytes: number } {
  let bytes = 0;
  let nodes = 0;
  const ancestors = new Set<object>();
  function charge(amount: number) {
    bytes += amount;
    if (bytes > maximum) throw new DataFault("limit");
  }
  function stringBytes(text: string) {
    if (text.length > maximum - bytes) throw new DataFault("limit");
    charge(byteLength(JSON.stringify(text)));
  }
  function visit(item: unknown, depth: number): unknown {
    if (++nodes > 4096 || depth > 8) throw new DataFault("structure");
    if (item === null || typeof item === "boolean") {
      charge(item === null ? 4 : item ? 4 : 5);
      return item;
    }
    if (typeof item === "string") {
      stringBytes(item);
      return item;
    }
    if (typeof item === "number" && Number.isFinite(item)) {
      charge(byteLength(JSON.stringify(item)));
      return item;
    }
    if (typeof item !== "object" || item === null) throw new DataFault("invalid");
    if (ancestors.has(item)) throw new DataFault("invalid");
    ancestors.add(item);
    try {
      if (Array.isArray(item)) {
        const array = boundedArray(item, 64);
        if (!array) throw new DataFault("structure");
        charge(2 + Math.max(0, array.length - 1));
        return array.map((entry) => visit(entry, depth + 1));
      }
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw new DataFault("invalid");
      const keys = Reflect.ownKeys(item);
      if (keys.length > 32) throw new DataFault("structure");
      const output: Record<string, unknown> = Object.create(null);
      charge(2 + Math.max(0, keys.length - 1));
      for (const key of keys) {
        if (typeof key !== "string") throw new DataFault("invalid");
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value"))
          throw new DataFault("invalid");
        stringBytes(key);
        charge(1);
        output[key] = visit(descriptor.value, depth + 1);
      }
      return output;
    } finally {
      ancestors.delete(item);
    }
  }
  return { value: visit(value, 0), bytes };
}

export function envelopeBytes(value: unknown): number {
  return byteLength(JSON.stringify(value) ?? "");
}
