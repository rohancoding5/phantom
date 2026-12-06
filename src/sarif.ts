import type { ScanResult, Severity } from "./types.js";

const LEVEL: Record<Severity, string> = { high: "error", medium: "warning", low: "note" };

function location(where: string): { uri: string; line?: number } {
  const match = where.match(/^(.*):(\d+)$/);
  return match ? { uri: match[1], line: Number(match[2]) } : { uri: where };
}

export function toSarif(result: ScanResult): object {
  const rules = [...new Set(result.findings.map((f) => f.rule))].sort();
  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "phantom",
            informationUri: "https://github.com/rohancoding5/phantom",
            rules: rules.map((id) => ({ id, shortDescription: { text: id.replace(/-/g, " ") } })),
          },
        },
        results: result.findings.map((f) => ({
          ruleId: f.rule,
          level: LEVEL[f.severity],
          message: { text: `${f.package} (${f.ecosystem}): ${f.detail}` },
          locations: f.where.map((where) => {
            const { uri, line } = location(where);
            return {
              physicalLocation: {
                artifactLocation: { uri },
                ...(line ? { region: { startLine: line } } : {}),
              },
            };
          }),
        })),
      },
    ],
  };
}
