import { readFile } from "node:fs/promises";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { SemanticReviewSchema } from "./schema.js";
import type { Finding, Verdict } from "./types.js";

const SYSTEM_PROMPT = `You review dependency findings from phantom, a tool that looks for packages an AI coding assistant may have made up. Rule-based checks already flagged each package below because it doesn't exist on its registry, is very new, gets almost no downloads, looks like a popular package with a typo, or is imported without being declared. You get the findings and the lines of code that use each package.

For each package, decide:
- likely_made_up: the name or the way it's used points to an invented package, an invented API, or a typo of a well known one.
- suspicious: it might be legitimate, but someone should look at it before installing.
- probably_fine: the flag is a false alarm, for example a private package, a monorepo workspace, a deliberate fork, or an import name that differs from its package name.

Keep reasoning to one or two plain sentences that point at something specific in the name or the code. If you know the package the author most likely meant, put its exact registry name in suggestedPackage, otherwise null. Return exactly one verdict per package you were given.`;

const CONTEXT_LINES = 2;
const MAX_SITES = 4;

async function snippet(root: string, where: string): Promise<string | null> {
  const match = where.match(/^(.+):(\d+)$/);
  if (!match) return null;
  const text = await readFile(join(root, match[1]), "utf8").catch(() => null);
  if (text === null) return null;
  const lines = text.split(/\r?\n/);
  const line = Number(match[2]);
  const start = Math.max(1, line - CONTEXT_LINES);
  const end = Math.min(lines.length, line + CONTEXT_LINES);
  const body: string[] = [];
  for (let i = start; i <= end; i++) body.push(`${String(i).padStart(4)} | ${lines[i - 1]}`);
  return `${match[1]}\n${body.join("\n")}`;
}

export async function buildReviewPrompt(root: string, findings: Finding[]): Promise<string> {
  const byPackage = new Map<string, Finding[]>();
  for (const finding of findings) byPackage.set(finding.package, [...(byPackage.get(finding.package) ?? []), finding]);

  const sections: string[] = [];
  for (const [name, items] of byPackage) {
    const reasons = items.map((item) => `- [${item.severity}] ${item.rule}: ${item.detail}`).join("\n");
    const sites = [...new Set(items.flatMap((item) => item.where))].slice(0, MAX_SITES);
    const code = (await Promise.all(sites.map((site) => snippet(root, site)))).filter((s): s is string => s !== null);
    sections.push(
      `<package name="${name}" ecosystem="${items[0].ecosystem}">\nFindings:\n${reasons}\n\nWhere it is used:\n${code.length ? code.join("\n\n") : sites.join(", ")}\n</package>`,
    );
  }
  return sections.join("\n\n");
}

export async function semanticReview(
  root: string,
  findings: Finding[],
  clientOptions?: ConstructorParameters<typeof Anthropic>[0],
): Promise<Verdict[]> {
  if (findings.length === 0) return [];
  const client = new Anthropic(clientOptions);
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(SemanticReviewSchema) },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: await buildReviewPrompt(root, findings) }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error("claude declined to review these packages");
  }
  if (!response.parsed_output) {
    throw new Error("claude didn't return verdicts in the expected shape");
  }
  return response.parsed_output.verdicts;
}

export function isSemanticReviewAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
