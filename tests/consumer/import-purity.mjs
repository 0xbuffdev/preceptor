import assert from "node:assert/strict";
import crypto from "node:crypto";
import { registerHooks, syncBuiltinESMExports } from "node:module";

const packageRoot = new URL("./node_modules/@0xbuff/preceptor/", import.meta.url).href;
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith(packageRoot)) {
      assert.equal(specifier, "node:crypto", "Unexpected package import");
    }
    return nextResolve(specifier, context);
  },
});

function forbidden() {
  throw new Error("Package import attempted an effect");
}

const originals = {
  fetch: globalThis.fetch,
  setTimeout: globalThis.setTimeout,
  setInterval: globalThis.setInterval,
  setImmediate: globalThis.setImmediate,
  createHash: crypto.createHash,
};
try {
  globalThis.fetch = forbidden;
  globalThis.setTimeout = forbidden;
  globalThis.setInterval = forbidden;
  globalThis.setImmediate = forbidden;
  crypto.createHash = forbidden;
  syncBuiltinESMExports();
  const before = Reflect.ownKeys(globalThis);
  const api = await import("@0xbuff/preceptor");
  assert.equal(typeof api.planInstruction, "function");
  assert.deepEqual(Reflect.ownKeys(globalThis), before);
} finally {
  globalThis.fetch = originals.fetch;
  globalThis.setTimeout = originals.setTimeout;
  globalThis.setInterval = originals.setInterval;
  globalThis.setImmediate = originals.setImmediate;
  crypto.createHash = originals.createHash;
  syncBuiltinESMExports();
  hooks.deregister();
}
