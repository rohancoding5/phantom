#!/usr/bin/env node
import { stat } from "node:fs/promises";
import { HELP, parseArgs } from "./config.js";
import { renderResult } from "./report.js";
import { scan } from "./scan.js";
import { isSemanticReviewAvailable, semanticReview } from "./semanticReview.js";

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.log(HELP);
    return;
  }

  const info = await stat(options.path).catch(() => null);
  if (!info || !info.isDirectory()) throw new Error(`${options.path} isn't a folder`);

  const result = await scan(options.path, {
    offline: options.offline,
    checkApis: options.checkApis,
    tscPath: options.tscPath,
  });

  if (options.semantic && result.findings.length > 0) {
    if (!isSemanticReviewAvailable()) {
      result.notes.push("--semantic was passed but ANTHROPIC_API_KEY isn't set, so Claude didn't review anything.");
    } else {
      try {
        result.verdicts = await semanticReview(result.root, result.findings);
      } catch (err) {
        result.notes.push(`Claude's review failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  console.log(options.json ? JSON.stringify(result, null, 2) : renderResult(result));

  const failing = options.strict ? result.findings.length > 0 : result.findings.some((f) => f.severity === "high");
  if (failing) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(`phantom: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
