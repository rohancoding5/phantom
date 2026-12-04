import { test } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { apiFindings, findTsc, packageFromModulePath, parseTscOutput, runTsc } from "../apis.js";
import { withTempDir, writeTree } from "./test-utils.js";

test("packageFromModulePath turns resolved paths and type packages into package names", () => {
  assert.equal(packageFromModulePath("zod"), "zod");
  assert.equal(packageFromModulePath("/repo/node_modules/@scope/pkg/dist/index"), "@scope/pkg");
  assert.equal(packageFromModulePath("/repo/node_modules/@types/node/fs"), "node");
  assert.equal(packageFromModulePath("/repo/node_modules/@types/babel__core/index"), "@babel/core");
  assert.equal(packageFromModulePath("./local"), null);
  assert.equal(packageFromModulePath("/repo/src/local"), null);
});

test("parseTscOutput keeps missing exports from packages and drops everything else", () => {
  const output = [
    `src/a.ts(1,10): error TS2305: Module '"zod"' has no exported member 'zstring'.`,
    `src/a.ts(2,10): error TS2724: '"openai"' has no exported member named 'ChatClient'. Did you mean 'Chat'?`,
    `src/b.ts(5,7): error TS2339: Property 'magicSort' does not exist on type 'typeof import("/r/node_modules/lodash/index")'.`,
    `src/c.ts(3,1): error TS2305: Module '"./local"' has no exported member 'nope'.`,
    `src/d.ts(9,9): error TS2322: Type 'string' is not assignable to type 'number'.`,
  ].join("\n");
  const found = parseTscOutput(output, "/r");
  assert.deepEqual(
    found.map((f) => `${f.package}.${f.symbol} @ ${f.where}`),
    ["zod.zstring @ src/a.ts:1", "lodash.magicSort @ src/b.ts:5"],
  );
});

test("apiFindings groups repeated uses of the same missing export", () => {
  const findings = apiFindings([
    { package: "zod", symbol: "zstring", where: "a.ts:1", message: "m" },
    { package: "zod", symbol: "zstring", where: "b.ts:4", message: "m" },
  ]);
  assert.equal(findings.length, 1);
  assert.deepEqual(findings[0].where, ["a.ts:1", "b.ts:4"]);
  assert.equal(findings[0].rule, "missing-export");
});

test("runTsc catches an export the installed package doesn't have", async () => {
  const tsc = await findTsc(resolve("."), join(resolve("."), "node_modules", ".bin", "tsc"));
  assert.ok(tsc, "this test needs phantom's own dev dependencies installed");
  await withTempDir(async (root) => {
    await writeTree(root, {
      "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "NodeNext", moduleResolution: "NodeNext", noEmit: true }, include: ["src"] }),
      "package.json": JSON.stringify({ name: "api-demo", type: "module", dependencies: { "tiny-math": "1.0.0" } }),
      "node_modules/tiny-math/package.json": JSON.stringify({ name: "tiny-math", version: "1.0.0", type: "module", types: "index.d.ts", exports: { ".": { types: "./index.d.ts", default: "./index.js" } } }),
      "node_modules/tiny-math/index.d.ts": "export declare function add(a: number, b: number): number;\n",
      "src/main.ts": `import { add, multiplyAll } from "tiny-math";\nimport * as math from "tiny-math";\nexport const a = add(1, 2);\nexport const b = math.average([1, 2]);\n`,
    });
    const found = parseTscOutput(await runTsc(tsc!, root), root);
    assert.deepEqual(found.map((f) => `${f.package}.${f.symbol}`).sort(), ["tiny-math.average", "tiny-math.multiplyAll"]);
  });
});
