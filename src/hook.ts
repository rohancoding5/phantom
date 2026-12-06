import { readAllowList } from "./allow.js";
import { checkPackages, type CheckOptions } from "./check.js";
import { packagesInCommand } from "./installs.js";
import type { Finding } from "./types.js";

export interface HookDecision {
  decision: "allow" | "ask" | "deny";
  reason: string;
}

function describe(findings: Finding[]): string {
  return findings.map((f) => `${f.package} (${f.ecosystem}): ${f.detail}`).join("\n");
}

export async function decide(input: unknown, options: CheckOptions = {}): Promise<HookDecision> {
  const payload = (typeof input === "object" && input !== null ? input : {}) as { tool_name?: unknown; tool_input?: { command?: unknown } };
  const command = payload.tool_input?.command;
  if (payload.tool_name !== "Bash" || typeof command !== "string") return { decision: "allow", reason: "" };

  const packages = packagesInCommand(command);
  if (packages.length === 0) return { decision: "allow", reason: "" };

  const { findings } = await checkPackages(packages, { where: "install command", ...options });
  const high = findings.filter((f) => f.severity === "high");
  if (high.length) {
    return {
      decision: "deny",
      reason: `phantom stopped this install.\n${describe(high)}\nCheck the package name against the project's docs before trying again.`,
    };
  }
  const medium = findings.filter((f) => f.severity === "medium");
  if (medium.length) return { decision: "ask", reason: `phantom wants a second look before this install.\n${describe(medium)}` };
  return { decision: "allow", reason: "" };
}

export async function runHook(stdin: string, cwd: string): Promise<string> {
  let input: unknown;
  try {
    input = JSON.parse(stdin);
  } catch {
    return "";
  }
  const allowList = await readAllowList(cwd, []).catch(() => undefined);
  const { decision, reason } = await decide(input, { allowList });
  if (decision === "allow") return "";
  return JSON.stringify({
    hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason },
  });
}
