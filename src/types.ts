export type Ecosystem = "npm" | "pypi";

export type Severity = "low" | "medium" | "high";

export interface Dependency {
  name: string;
  ecosystem: Ecosystem;
  declared: boolean;
  where: string[];
  importedAs?: string;
}

export interface PackageInfo {
  exists: boolean;
  createdAt: string | null;
  weeklyDownloads: number | null;
  hasRepository: boolean;
  hasInstallScript: boolean;
  removedForSecurity?: boolean;
  deprecated?: string | null;
}

export interface Finding {
  package: string;
  ecosystem: Ecosystem;
  severity: Severity;
  rule: string;
  detail: string;
  where: string[];
}

export interface Verdict {
  package: string;
  verdict: "likely_made_up" | "suspicious" | "probably_fine";
  reasoning: string;
  suggestedPackage: string | null;
}

export interface ScanResult {
  root: string;
  checked: number;
  findings: Finding[];
  notes: string[];
  verdicts?: Verdict[];
}
