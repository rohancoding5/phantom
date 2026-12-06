import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPackages } from "../check.js";
import { decide } from "../hook.js";
import { toSarif } from "../sarif.js";
import { daysAgo, fakeFetcher } from "./test-utils.js";

const now = new Date("2026-12-01T00:00:00Z");

test("the hook blocks an install of a package that doesn't exist", async () => {
  const { fetcher } = fakeFetcher({});
  const result = await decide(
    { tool_name: "Bash", tool_input: { command: "npm install totally-invented-pkg" } },
    { registry: { fetcher, cacheDir: null }, now },
  );
  assert.equal(result.decision, "deny");
  assert.match(result.reason, /totally-invented-pkg/);
});

test("the hook asks before installing a brand new package", async () => {
  const { fetcher } = fakeFetcher({
    "https://pypi.org/pypi/fresh-tool/json": {
      info: { project_urls: { Source: "https://github.com/a/fresh-tool" } },
      releases: { "0.1.0": [{ upload_time_iso_8601: daysAgo(4) }] },
    },
    "https://pypistats.org/api/packages/fresh-tool/recent": { data: { last_week: 900 } },
  });
  const result = await decide({ tool_name: "Bash", tool_input: { command: "pip install fresh-tool" } }, { registry: { fetcher, cacheDir: null }, now });
  assert.equal(result.decision, "ask");
});

test("the hook lets everything else through without a lookup", async () => {
  const { fetcher, calls } = fakeFetcher({});
  assert.equal((await decide({ tool_name: "Bash", tool_input: { command: "npm install react" } }, { registry: { fetcher, cacheDir: null }, now })).decision, "allow");
  assert.equal((await decide({ tool_name: "Edit", tool_input: {} }, { registry: { fetcher, cacheDir: null }, now })).decision, "allow");
  assert.equal((await decide({ tool_name: "Bash", tool_input: { command: "ls -la" } }, { registry: { fetcher, cacheDir: null }, now })).decision, "allow");
  assert.equal(calls.length, 0);
});

test("checkPackages flags a package npm took down as malware", async () => {
  const { fetcher } = fakeFetcher({
    "https://registry.npmjs.org/evil-helper": { time: { created: "2026-10-01T00:00:00.000Z" }, "dist-tags": { latest: "0.0.1-security" }, versions: { "0.0.1-security": {} } },
  });
  const { findings } = await checkPackages([{ name: "evil-helper", ecosystem: "npm" }], { registry: { fetcher, cacheDir: null }, now });
  assert.equal(findings[0].rule, "removed-as-malware");
  assert.equal(findings[0].severity, "high");
});

test("toSarif turns file:line locations into regions", () => {
  const sarif = toSarif({
    root: "/x",
    checked: 1,
    notes: [],
    findings: [{ package: "yaml", ecosystem: "pypi", severity: "medium", rule: "not-declared", detail: "d", where: ["py/app.py:3", "requirements.txt"] }],
  }) as { runs: { results: { level: string; locations: { physicalLocation: { region?: { startLine: number } } }[] }[] }[] };
  const [first] = sarif.runs[0].results;
  assert.equal(first.level, "warning");
  assert.equal(first.locations[0].physicalLocation.region?.startLine, 3);
  assert.equal(first.locations[1].physicalLocation.region, undefined);
});
