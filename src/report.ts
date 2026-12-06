import type { ScanResult, Severity } from "./types.js";

const LABEL: Record<Severity, string> = { high: "HIGH", medium: "MEDIUM", low: "LOW" };
const MAX_LOCATIONS = 4;

export function renderResult(result: ScanResult): string {
  const lines: string[] = [];
  const count = result.findings.length;
  lines.push(`phantom checked ${result.checked} package${result.checked === 1 ? "" : "s"}${result.root ? ` in ${result.root}` : ""}`);
  lines.push("");

  for (const note of result.notes) lines.push(`note: ${note}`);
  if (result.notes.length) lines.push("");

  if (count === 0) {
    lines.push("nothing looks made up. every package exists and none of them look off.");
    return lines.join("\n");
  }

  const verdicts = new Map((result.verdicts ?? []).map((v) => [v.package, v]));

  for (const finding of result.findings) {
    lines.push(`[${LABEL[finding.severity]}] ${finding.package} (${finding.ecosystem}) / ${finding.rule}`);
    lines.push(`  ${finding.detail}`);
    const shown = finding.where.slice(0, MAX_LOCATIONS);
    const extra = finding.where.length - shown.length;
    lines.push(`  in: ${shown.join(", ")}${extra > 0 ? ` and ${extra} more` : ""}`);
    const verdict = verdicts.get(finding.package);
    if (verdict) {
      verdicts.delete(finding.package);
      lines.push(`  claude: ${verdict.verdict.replace(/_/g, " ")}. ${verdict.reasoning}`);
      if (verdict.suggestedPackage) lines.push(`  try instead: ${verdict.suggestedPackage}`);
    }
    lines.push("");
  }

  const high = result.findings.filter((f) => f.severity === "high").length;
  lines.push(`${count} finding${count === 1 ? "" : "s"}, ${high} high.`);
  return lines.join("\n");
}
