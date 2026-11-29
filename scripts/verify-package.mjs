import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const nodeDir = path.dirname(process.execPath);
const npmEntry = [
  path.join(nodeDir, "node_modules/npm/bin/npm-cli.js"),
  path.join(nodeDir, "../lib/node_modules/npm/bin/npm-cli.js"),
  path.join(nodeDir, "../node_modules/npm/bin/npm-cli.js"),
].find((candidate) => existsSync(candidate));
assert.ok(npmEntry, "Use Node.js with its bundled npm CLI");

function run(args, cwd) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      npm_config_offline: "true",
      npm_config_audit: "false",
      npm_config_fund: "false",
      npm_config_update_notifier: "false",
    },
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.message || result.stderr || result.stdout || "Command failed");
  }
  return result.stdout;
}

const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
assert.equal(manifest.name, "@0xbuff/preceptor");
assert.equal(manifest.private, false);
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.deepEqual(manifest.publishConfig, {
  access: "public",
  registry: "https://registry.npmjs.org/",
});
assert.equal(manifest.license, "Apache-2.0");
assert.equal(manifest.type, "module");
assert.deepEqual(manifest.exports, {
  ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
});
for (const field of [
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "bundledDependencies",
  "bundleDependencies",
]) {
  assert.equal(Object.keys(manifest[field] ?? {}).length, 0, field);
}
for (const spec of Object.values(manifest.devDependencies ?? {})) {
  assert.match(spec, /^\d+\.\d+\.\d+$/);
}
for (const script of [
  "preinstall",
  "install",
  "postinstall",
  "prepare",
  "prepack",
  "postpack",
  "prepublish",
  "prepublishOnly",
  "publish",
  "postpublish",
]) {
  assert.ok(!Object.hasOwn(manifest.scripts, script), script);
}
// Check the explicit module graph before packaging.
const sourceEdges = {
  "index.ts": [
    "./contracts/memory",
    "./contracts/policy",
    "./contracts/session",
    "./contracts/summary",
    "./policy/plan",
    "./ports/memory",
    "./ports/session",
    "./ports/summary",
    "./session/run",
    "./summaries/project",
  ],
  "contracts/policy.ts": ["./vocabulary"],
  "contracts/vocabulary.ts": [],
  "contracts/memory.ts": [],
  "contracts/session.ts": ["./memory", "./policy", "./summary"],
  "contracts/summary.ts": [],
  "validation/data.ts": [],
  "validation/policy.ts": ["../contracts/policy", "../contracts/vocabulary", "./data"],
  "validation/session.ts": [
    "../contracts/policy",
    "../contracts/session",
    "../contracts/vocabulary",
    "../ports/memory",
    "../ports/session",
    "./data",
    "./summary",
  ],
  "policy/capabilities.ts": ["../contracts/policy", "../contracts/vocabulary"],
  "strategy/select.ts": ["../contracts/policy"],
  "policy/plan.ts": [
    "../contracts/policy",
    "../strategy/select",
    "../validation/policy",
    "./capabilities",
  ],
  "ports/session.ts": [
    "../contracts/memory",
    "../contracts/policy",
    "../contracts/session",
    "../contracts/summary",
    "./memory",
    "./summary",
  ],
  "ports/memory.ts": ["../contracts/memory"],
  "ports/summary.ts": ["../contracts/summary"],
  "validation/summary.ts": ["../contracts/summary", "./data"],
  "summaries/project.ts": ["node:crypto", "../contracts/summary", "../validation/summary"],
  "session/summary.ts": [
    "../contracts/summary",
    "../ports/summary",
    "../validation/data",
    "../validation/summary",
    "./budget",
    "./deadline",
  ],
  "memory/validation.ts": ["../contracts/memory", "../validation/data"],
  "dispatch/memory.ts": [
    "../contracts/memory",
    "../contracts/session",
    "../memory/validation",
    "../ports/memory",
    "../ports/session",
    "../session/budget",
    "../session/deadline",
    "../validation/data",
  ],
  "session/budget.ts": ["../contracts/session", "../validation/data"],
  "session/deadline.ts": ["./budget"],
  "dispatch/tools.ts": [
    "../contracts/policy",
    "../contracts/session",
    "../contracts/vocabulary",
    "../ports/session",
    "../session/budget",
    "../session/deadline",
    "../validation/data",
    "./memory",
  ],
  "session/run.ts": [
    "../contracts/policy",
    "../contracts/session",
    "../contracts/summary",
    "../dispatch/tools",
    "../policy/plan",
    "../ports/session",
    "../validation/data",
    "../validation/policy",
    "../validation/session",
    "./budget",
    "./deadline",
    "./summary",
  ],
};
const ts = require("typescript");
const src = path.join(root, "src");
async function listSource(directory, prefix = "") {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory())
      paths.push(...(await listSource(path.join(directory, entry.name), `${relative}/`)));
    else {
      assert.ok(entry.isFile(), "Unexpected non-file source entry");
      paths.push(relative);
    }
  }
  return paths;
}
assert.deepEqual((await listSource(src)).sort(), Object.keys(sourceEdges).sort());
for (const [file, allowed] of Object.entries(sourceEdges)) {
  const contents = await readFile(path.join(src, file), "utf8");
  const ast = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
  const imports = [];
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) {
        assert.ok(ts.isStringLiteral(node.moduleSpecifier));
        imports.push(node.moduleSpecifier.text);
      }
    }
    if (ts.isImportEqualsDeclaration(node)) assert.fail("Import equals is not allowed");
    if (ts.isIdentifier(node) && node.text === "process") {
      assert.fail(`Unexpected process access in ${file}`);
    }
    if (ts.isCallExpression(node)) {
      assert.notEqual(node.expression.kind, ts.SyntaxKind.ImportKeyword, "Dynamic import");
      if (ts.isIdentifier(node.expression)) assert.notEqual(node.expression.text, "require");
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.deepEqual(imports.sort(), [...allowed].sort(), file);
}

const workspace = await mkdtemp(path.join(tmpdir(), "preceptor-consumer-"));
try {
  const archiveDir = path.join(workspace, "archive");
  const consumerDir = path.join(workspace, "consumer");
  await mkdir(archiveDir);
  await mkdir(consumerDir);
  const packed = JSON.parse(
    run(
      [
        npmEntry,
        "pack",
        "--offline",
        "--ignore-scripts",
        "--json",
        "--pack-destination",
        archiveDir,
      ],
      root,
    ),
  );
  assert.equal(packed.length, 1);
  const item = packed[0];
  assert.equal(item.name, manifest.name);
  assert.equal(item.version, manifest.version);
  assert.match(item.filename, /^[A-Za-z0-9._-]+\.tgz$/);
  assert.deepEqual(item.files.map((file) => file.path).sort(), [
    "CHANGELOG.md",
    "COPYRIGHT.md",
    "LICENSE",
    "README.md",
    "dist/index.d.ts",
    "dist/index.js",
    "package.json",
  ]);

  const archive = path.join(archiveDir, item.filename);
  const archiveBytes = await readFile(archive);
  const sha256 = createHash("sha256").update(archiveBytes).digest("hex");
  const integrity = `sha512-${createHash("sha512").update(archiveBytes).digest("base64")}`;
  assert.equal(item.integrity, integrity);
  assert.equal(item.size, archiveBytes.length);

  await writeFile(
    path.join(consumerDir, "package.json"),
    JSON.stringify({ private: true, type: "module" }),
  );
  run(
    [
      npmEntry,
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--no-package-lock",
      "--no-save",
      "--omit=dev",
      path.join(archiveDir, item.filename),
    ],
    consumerDir,
  );
  const modules = path.join(consumerDir, "node_modules");
  assert.deepEqual(
    (await readdir(modules)).filter((name) => !name.startsWith(".")),
    ["@0xbuff"],
  );
  assert.deepEqual(await readdir(path.join(modules, "@0xbuff")), ["preceptor"]);
  const installed = path.join(modules, "@0xbuff/preceptor");
  assert.deepEqual(
    JSON.parse(await readFile(path.join(installed, "package.json"), "utf8")),
    manifest,
  );
  assert.deepEqual(
    (await listSource(installed)).sort(),
    item.files.map((file) => file.path).sort(),
  );
  for (const file of item.files) {
    if (file.path === "package.json") continue;
    assert.deepEqual(
      await readFile(path.join(installed, file.path)),
      await readFile(path.join(root, file.path)),
      file.path,
    );
  }
  for (const file of ["dist/index.js", "dist/index.d.ts"]) {
    const contents = await readFile(path.join(installed, file), "utf8");
    assert.doesNotMatch(contents, /sourceMappingURL\s*=|sourceURL\s*=|"sourcesContent"\s*:/);
    const ast = ts.createSourceFile(file, contents, ts.ScriptTarget.Latest, true);
    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) {
        assert.ok(ts.isStringLiteral(node.moduleSpecifier));
        assert.equal(node.moduleSpecifier.text, "node:crypto");
      }
      if (ts.isImportEqualsDeclaration(node)) assert.fail("Import equals in packed output");
      if (ts.isImportTypeNode(node)) {
        assert.ok(ts.isLiteralTypeNode(node.argument));
        assert.ok(ts.isStringLiteral(node.argument.literal));
        assert.equal(node.argument.literal.text, "node:crypto");
      }
      if (ts.isCallExpression(node)) {
        assert.notEqual(node.expression.kind, ts.SyntaxKind.ImportKeyword, "Dynamic import");
        if (ts.isIdentifier(node.expression)) assert.notEqual(node.expression.text, "require");
      }
      ts.forEachChild(node, visit);
    }
    visit(ast);
    assert.equal(ast.referencedFiles.length, 0);
    assert.equal(ast.typeReferenceDirectives.length, 0);
  }
  for (const file of ["LICENSE", "COPYRIGHT.md"]) {
    assert.equal(
      await readFile(path.join(installed, file), "utf8"),
      await readFile(path.join(root, file), "utf8"),
    );
  }
  assert.match(
    await readFile(path.join(installed, "LICENSE"), "utf8"),
    /Apache License\s+Version 2\.0/,
  );
  assert.match(
    await readFile(path.join(installed, "COPYRIGHT.md"), "utf8"),
    /Copyright 2026 0xBUFF/,
  );
  for (const file of ["consumer.mjs", "consumer.ts", "import-purity.mjs"]) {
    await copyFile(path.join(root, "tests/consumer", file), path.join(consumerDir, file));
  }
  run(["import-purity.mjs"], consumerDir);
  run(["consumer.mjs"], consumerDir);
  await copyFile(
    path.join(root, "tests/consumer/integration.mjs"),
    path.join(consumerDir, "integration.mjs"),
  );
  // Reuse the synthetic host fixture, changing only its type-only import to the installed API.
  const fixture = await readFile(path.join(root, "tests/fixtures/scoped-memory.ts"), "utf8");
  assert.equal(fixture.split('"../../src/index"').length, 2);
  await writeFile(
    path.join(consumerDir, "scoped-memory.ts"),
    fixture.replace('"../../src/index"', '"@0xbuff/preceptor"'),
  );
  const readme = await readFile(path.join(installed, "README.md"), "utf8");
  const quickStart = readme.match(/## Quick start\n[\s\S]*?```ts\n([\s\S]*?)\n```/);
  assert.ok(quickStart?.[1], "README quick start missing");
  await writeFile(path.join(consumerDir, "quick-start.ts"), quickStart[1]);
  const examples = ["model-free", "custom-model", "custom-memory", "custom-summary"];
  const exampleFiles = [];
  for (const example of examples) {
    const relative = `examples/${example}/index.ts`;
    await mkdir(path.dirname(path.join(consumerDir, relative)), { recursive: true });
    await copyFile(path.join(root, relative), path.join(consumerDir, relative));
    exampleFiles.push(relative);
  }
  run(
    [
      require.resolve("typescript/bin/tsc"),
      "--strict",
      "--types",
      "node",
      "--typeRoots",
      path.join(root, "node_modules/@types"),
      "--noEmitOnError",
      "--rootDir",
      ".",
      "--outDir",
      "compiled",
      "--target",
      "ES2022",
      "--module",
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
      "consumer.ts",
      "quick-start.ts",
      "scoped-memory.ts",
      ...exampleFiles,
    ],
    consumerDir,
  );
  console.log(run(["compiled/quick-start.js"], consumerDir));
  console.log(run(["compiled/consumer.js"], consumerDir));
  console.log(run(["--test", "integration.mjs"], consumerDir));
  for (const example of examples) {
    console.log(`Installed example: ${example}`);
    console.log(run([`compiled/examples/${example}/index.js`], consumerDir));
  }
  console.log("Independent offline ESM and TypeScript package checks passed.");
  console.log(`Verified archive SHA-256: ${sha256}`);
  if (process.env.PRECEPTOR_CANDIDATE === "1") {
    const git = (args) => {
      const result = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 10_000 });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    const commit = git(["rev-parse", "HEAD"]);
    assert.match(commit, /^[a-f0-9]{40}$/);
    assert.equal(commit, process.env.PRECEPTOR_CANDIDATE_SHA);
    assert.equal(git(["status", "--porcelain", "--untracked-files=all"]), "");
    const output = path.join(root, ".candidate");
    await rm(output, { recursive: true, force: true });
    await mkdir(output);
    await copyFile(archive, path.join(output, item.filename));
    await writeFile(
      path.join(output, "evidence.json"),
      `${JSON.stringify(
        {
          commit,
          name: item.name,
          version: item.version,
          filename: item.filename,
          sha256,
          integrity,
          bytes: archiveBytes.length,
          files: item.files.map((file) => file.path).sort(),
          node: process.version,
          platform: process.platform,
        },
        null,
        2,
      )}\n`,
    );
  }
} finally {
  await rm(workspace, { recursive: true, force: true });
}
