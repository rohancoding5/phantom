import { test } from "node:test";
import assert from "node:assert/strict";
import { renderResult } from "../report.js";

test("renderResult says so plainly when nothing turned up", () => {
  const output = renderResult({ root: "/p", checked: 12, findings: [], notes: [] });
  assert.match(output, /checked 12 packages in \/p/);
  assert.match(output, /nothing looks made up/);
});

test("renderResult lists findings with where they came from and Claude's take", () => {
  const output = renderResult({
    root: "/p",
    checked: 3,
    notes: ["offline mode: skipped the registry lookups, so only name checks ran."],
    findings: [
      {
        package: "expresss",
        ecosystem: "npm",
        severity: "high",
        rule: "lookalike",
        detail: "expresss is very close to the popular express.",
        where: ["package.json", "a.ts:1", "b.ts:1", "c.ts:1", "d.ts:1", "e.ts:1"],
      },
    ],
    verdicts: [{ package: "expresss", verdict: "likely_made_up", reasoning: "an extra s.", suggestedPackage: "express" }],
  });
  assert.match(output, /note: offline mode/);
  assert.match(output, /\[HIGH\] expresss \(npm\) \/ lookalike/);
  assert.match(output, /in: package.json, a.ts:1, b.ts:1, c.ts:1 and 2 more/);
  assert.match(output, /claude: likely made up. an extra s./);
  assert.match(output, /try instead: express/);
  assert.match(output, /1 finding, 1 high\./);
});
