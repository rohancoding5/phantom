#!/usr/bin/env node
import { stat } from "node:fs/promises";
import { readAllowList } from "./allow.js";
import { checkPackages } from "./check.js";
import { HELP, parseArgs, parseCheckArgs } from "./config.js";
import { runHook } from "./hook.js";
import { toSarif } from "./sarif.js";
import { renderResult } from "./report.js";
import { scan } from "./scan.js";
import { isSemanticReviewAvailable, semanticReview } from "./semanticReview.js";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function check(argv: string[]): Promise<void> {
  const args = parseCheckArgs(argv);
  const allowList = await readAllowList(process.cwd(), []);
  const { findings, unreachable } = await checkPackages(args.packages, { offline: args.offline, allowList });
  const result = {
    root: "",
    checked: args.packages.length,
    findings,
    notes: unreachable.length ? [`couldn't reach the registry for ${unreachable.join(", ")}, those only got name checks.`] : [],
  };
  console.log(args.json ? JSON.stringify(result, null, 2) : renderResult(result));
  if (findings.some((f) => f.severity === "high")) process.exitCode = 1;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "hook") {
    const out = await runHook(await readStdin(), process.cwd()).catch(() => "");
    if (out) console.log(out);
    return;
  }
  if (argv[0] === "check" && !argv.includes("--help")) return check(argv.slice(1));

  const options = parseArgs(argv);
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

  if (options.sarif) console.log(JSON.stringify(toSarif(result), null, 2));
  else console.log(options.json ? JSON.stringify(result, null, 2) : renderResult(result));

  const failing = options.strict ? result.findings.length > 0 : result.findings.some((f) => f.severity === "high");
  if (failing) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(`phantom: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
