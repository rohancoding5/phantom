import { test } from "node:test";
import assert from "node:assert/strict";
import { assess, scan } from "../scan.js";
import type { Finding } from "../types.js";
import { daysAgo, fakeFetcher, withTempDir, writeTree } from "./test-utils.js";

const NOW = new Date("2026-12-01T00:00:00Z");

function rules(findings: Finding[]): string[] {
  return findings.map((f) => `${f.severity} ${f.package} ${f.rule}`);
}

test("assess skips popular packages without asking anything", () => {
  assert.deepEqual(assess({ name: "react", ecosystem: "npm", declared: true, where: ["package.json"] }, null, NOW), []);
});

test("assess calls a new, quiet lookalike high", () => {
  const findings = assess(
    { name: "expresss", ecosystem: "npm", declared: true, where: ["package.json"] },
    { exists: true, createdAt: daysAgo(3), weeklyDownloads: 4, hasRepository: false, hasInstallScript: false },
    NOW,
  );
  assert.deepEqual(rules(findings), ["high expresss lookalike"]);
  assert.match(findings[0].detail, /3 days ago, it gets 4 downloads a week and it links to no source code/);
});

test("assess flags an install script on a brand new package", () => {
  const findings = assess(
    { name: "quiet-helper-thing", ecosystem: "npm", declared: true, where: ["package.json"] },
    { exists: true, createdAt: daysAgo(2), weeklyDownloads: 1000, hasRepository: true, hasInstallScript: true },
    NOW,
  );
  assert.deepEqual(rules(findings), ["high quiet-helper-thing install-script", "medium quiet-helper-thing brand-new"]);
});

test("assess leaves an established, unpopular package alone", () => {
  const findings = assess(
    { name: "some-niche-lib", ecosystem: "npm", declared: true, where: ["package.json"] },
    { exists: true, createdAt: daysAgo(900), weeklyDownloads: 3000, hasRepository: true, hasInstallScript: false },
    NOW,
  );
  assert.deepEqual(findings, []);
});

test("assess points a missing name at the other ecosystem when it fits", () => {
  const findings = assess(
    { name: "numpy", ecosystem: "npm", declared: true, where: ["package.json"] },
    { exists: false, createdAt: null, weeklyDownloads: null, hasRepository: false, hasInstallScript: false },
    NOW,
  );
  assert.equal(findings[0].rule, "does-not-exist");
  assert.match(findings[0].detail, /popular PyPI package/);
});

test("scan finds made-up, lookalike and undeclared packages across npm and python", async () => {
  await withTempDir(async (root) => {
    await writeTree(root, {
      "package.json": JSON.stringify({
        name: "demo",
        dependencies: { react: "^19", "react-codeshift": "^1", "invented-pkg-zz": "^1" },
      }),
      "src/app.ts": `import React from "react";\nimport chalk from "chalk";\nimport made from "made-up-import-qq";\nimport { thing } from "demo";\n`,
      "requirements.txt": "requests\nhuggingface-utils-pro\n",
      "tools/run.py": "import os\nimport requests\nimport yaml\nimport helpers\nfrom fancy_agent_kit import Agent\n",
      "tools/helpers.py": "x = 1\n",
    });
    const { fetcher } = fakeFetcher({
      "https://registry.npmjs.org/react-codeshift": {
        time: { created: daysAgo(400) },
        "dist-tags": { latest: "1.0.0" },
        versions: { "1.0.0": {} },
      },
      "https://api.npmjs.org/downloads/point/last-week/react-codeshift": { downloads: 18 },
    });
    const result = await scan(root, { offline: false, checkApis: false, tscPath: null, registry: { fetcher, cacheDir: null }, now: NOW });

    assert.deepEqual(rules(result.findings), [
      "high huggingface-utils-pro does-not-exist",
      "high invented-pkg-zz does-not-exist",
      "high made-up-import-qq does-not-exist",
      "high react-codeshift glued-name",
      "medium chalk not-declared",
      "medium fancy_agent_kit does-not-exist",
      "medium pyyaml not-declared",
    ]);
    assert.deepEqual(result.findings.find((f) => f.package === "chalk")?.where, ["src/app.ts:2"]);
    assert.match(result.findings.find((f) => f.package === "pyyaml")?.detail ?? "", /^yaml \(package pyyaml\)/);
  });
});

test("scan in offline mode only runs the name checks and says so", async () => {
  await withTempDir(async (root) => {
    await writeTree(root, { "package.json": JSON.stringify({ dependencies: { expresss: "1", "invented-pkg-zz": "1" } }) });
    const { fetcher, calls } = fakeFetcher({});
    const result = await scan(root, { offline: true, checkApis: false, tscPath: null, registry: { fetcher, cacheDir: null }, now: NOW });
    assert.equal(calls.length, 0);
    assert.deepEqual(rules(result.findings), ["medium expresss lookalike"]);
    assert.match(result.notes[0], /offline/);
  });
});

test("scan keeps going when the registry can't be reached", async () => {
  await withTempDir(async (root) => {
    await writeTree(root, { "package.json": JSON.stringify({ dependencies: { "some-pkg-abc": "1" } }) });
    const fetcher = async () => {
      throw new Error("network down");
    };
    const result = await scan(root, { offline: false, checkApis: false, tscPath: null, registry: { fetcher, cacheDir: null }, now: NOW });
    assert.deepEqual(result.findings, []);
    assert.match(result.notes[0], /couldn't reach the registry for 1 package/);
  });
});
