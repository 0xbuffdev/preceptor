import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerHooks, syncBuiltinESMExports } from "node:module";

const packageRoot = new URL("./node_modules/@0xbuff/preceptor/", import.meta.url).href;
const controlSource = [
  'try { await fetch("https://invalid.example"); } catch {}',
  'try { await import("node:fs"); } catch {}',
].join("\n");
const controlUrl = `data:text/javascript,${encodeURIComponent(controlSource)}`;
const attempts = [];

function forbidden(effect) {
  attempts.push(effect);
  throw new Error("Package import attempted an effect");
}

function assertNoEffects() {
  assert.equal(attempts.length, 0, `Import attempted effects: ${attempts.join(", ")}`);
}

function assertGlobals(before) {
  const after = Object.getOwnPropertyDescriptors(globalThis);
  assert.deepEqual(Reflect.ownKeys(after), Reflect.ownKeys(before));
  for (const key of Reflect.ownKeys(before)) {
    const previous = before[key];
    const current = after[key];
    assert.ok(current, `Missing global: ${String(key)}`);
    assert.deepEqual(Reflect.ownKeys(current), Reflect.ownKeys(previous), String(key));
    for (const field of Reflect.ownKeys(previous)) {
      assert.ok(Object.is(current[field], previous[field]), `Changed global: ${String(key)}`);
    }
  }
}

// Initialize Node's lazy Undici globals in the harness, without sending a request.
// The package must still leave all globals unchanged, including these symbols.
assert.equal(new Response().status, 200);

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (context.parentURL?.startsWith(packageRoot) || context.parentURL === controlUrl) &&
      specifier !== "node:crypto"
    ) {
      forbidden(`resolve:${specifier}`);
    }
    return nextResolve(specifier, context);
  },
});

const originals = {
  fetch: globalThis.fetch,
  setTimeout: globalThis.setTimeout,
  setInterval: globalThis.setInterval,
  setImmediate: globalThis.setImmediate,
  createHash: crypto.createHash,
};
try {
  globalThis.fetch = () => forbidden("fetch");
  globalThis.setTimeout = () => forbidden("setTimeout");
  globalThis.setInterval = () => forbidden("setInterval");
  globalThis.setImmediate = () => forbidden("setImmediate");
  crypto.createHash = () => forbidden("createHash");
  syncBuiltinESMExports();

  // Negative control: even a successful import that catches both failures must fail the gate.
  await import(controlUrl);
  assert.deepEqual(attempts, ["fetch", "resolve:node:fs"]);
  assert.throws(assertNoEffects, /Import attempted effects/);
  attempts.length = 0;

  // Negative control: same-key global replacement must also be detected.
  const before = Object.getOwnPropertyDescriptors(globalThis);
  const guardedFetch = globalThis.fetch;
  try {
    globalThis.fetch = () => forbidden("replacement");
    assert.throws(() => assertGlobals(before), /Changed global: fetch/);
  } finally {
    globalThis.fetch = guardedFetch;
  }

  // Check the harness itself has restored the original guarded state.
  assertGlobals(before);
  const api = await import("@0xbuff/preceptor");
  assert.equal(typeof api.planInstruction, "function");
  assertNoEffects();
  assertGlobals(before);
} finally {
  globalThis.fetch = originals.fetch;
  globalThis.setTimeout = originals.setTimeout;
  globalThis.setInterval = originals.setInterval;
  globalThis.setImmediate = originals.setImmediate;
  crypto.createHash = originals.createHash;
  syncBuiltinESMExports();
  hooks.deregister();
}
