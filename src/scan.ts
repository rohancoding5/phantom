import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isAllowed, readAllowList, type AllowList } from "./allow.js";
import { apiFindings, findTsc, parseTscOutput, runTsc } from "./apis.js";
import { listProjectFiles } from "./files.js";
import { collectImports, readTsconfigAliases } from "./imports.js";
import { readManifests } from "./manifests.js";
import {
  PYTHON_IMPORT_TO_PACKAGE,
  closestPopular,
  gluedFrom,
  isPopular,
  isPopularElsewhere,
  normalizePython,
  pythonStdlib,
  scopeLookalike,
} from "./names.js";
import { lookup, mapWithLimit, type RegistryOptions } from "./registry.js";
import type { Dependency, Ecosystem, Finding, PackageInfo, ScanResult, Severity } from "./types.js";

export interface ScanOptions {
  offline: boolean;
  checkApis: boolean;
  tscPath: string | null;
  registry?: RegistryOptions;
  now?: Date;
  allowList?: AllowList;
}

const NEW_PACKAGE_DAYS = 30;
const LOW_WEEKLY_DOWNLOADS = 50;
const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

const REGISTRY_NAME: Record<Ecosystem, string> = { npm: "npm", pypi: "PyPI" };

function key(name: string, ecosystem: Ecosystem): string {
  return `${ecosystem}:${ecosystem === "pypi" ? normalizePython(name) : name}`;
}

function joinWords(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function importLabel(dep: Dependency): string {
  return dep.importedAs && dep.importedAs !== dep.name ? `${dep.importedAs} (package ${dep.name})` : dep.name;
}

function daysOld(createdAt: string | null, now: Date): number | null {
  if (!createdAt) return null;
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return null;
  return Math.floor((now.getTime() - created) / 86_400_000);
}

export function assess(dep: Dependency, info: PackageInfo | null, now: Date, privatePypiIndex = false): Finding[] {
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, detail: string) =>
    findings.push({ package: dep.name, ecosystem: dep.ecosystem, severity, rule, detail, where: dep.where });

  if (isPopular(dep.name, dep.ecosystem)) return findings;

  const registry = REGISTRY_NAME[dep.ecosystem];
  const near = closestPopular(dep.name, dep.ecosystem);
  const scope = dep.ecosystem === "npm" ? scopeLookalike(dep.name) : null;
  const glued = gluedFrom(dep.name, dep.ecosystem);
  const lookalike = scope ?? near;

  if (info && !info.exists) {
    const hints: string[] = [];
    if (lookalike) hints.push(`did you mean ${lookalike}?`);
    const elsewhere = isPopularElsewhere(dep.name, dep.ecosystem);
    if (elsewhere) hints.push(`there is a popular ${REGISTRY_NAME[elsewhere]} package with this name, so it may be from the wrong language.`);
    const lead = dep.declared
      ? `nothing called ${dep.name} exists on ${registry}. Installing it fails today, and anyone can register the name tomorrow.`
      : `${importLabel(dep)} is imported but nothing by that name exists on ${registry}.`;
    if (dep.ecosystem === "pypi" && privatePypiIndex) {
      hints.push("you also install from a private index, so it may be hosted there. If it is, add it to .phantomrc.json.");
      add("medium", "does-not-exist", [lead, ...hints].join(" "));
      return findings;
    }
    add(dep.declared ? "high" : dep.ecosystem === "pypi" ? "medium" : "high", "does-not-exist", [lead, ...hints].join(" "));
    return findings;
  }

  if (info?.removedForSecurity) {
    add("high", "removed-as-malware", `npm took ${dep.name} down and left an empty placeholder in its place. That is what npm does when a package is caught doing something malicious. Remove it, and check any machine that installed it.`);
    return findings;
  }

  const age = info ? daysOld(info.createdAt, now) : null;
  const isNew = age !== null && age < NEW_PACKAGE_DAYS;
  const isQuiet = info?.weeklyDownloads !== null && info?.weeklyDownloads !== undefined && info.weeklyDownloads < LOW_WEEKLY_DOWNLOADS;
  const thin = isNew || isQuiet || (info !== null && !info.hasRepository);

  const why: string[] = [];
  if (isNew) why.push(`it was first published ${age} day${age === 1 ? "" : "s"} ago`);
  if (isQuiet) why.push(`it gets ${info?.weeklyDownloads} downloads a week`);
  if (info && !info.hasRepository) why.push("it links to no source code");
  const reasons = why.length ? `, and ${joinWords(why)}` : "";

  if (lookalike) {
    const severity: Severity = info && thin ? "high" : "medium";
    add(severity, "lookalike", `${dep.name} is very close to the popular ${lookalike}${reasons}. Typos and made-up names like this are what squatters register.`);
  } else if (glued && (isNew || isQuiet)) {
    const severity: Severity = why.length >= 2 ? "high" : "medium";
    add(severity, "glued-name", `${dep.name} reads like ${glued[0]} stuck onto part of ${glued[1]}${reasons}. AI tools invent names this way, and squatters register them.`);
  }

  if (!info) return findings;

  if (info.deprecated) {
    const message = info.deprecated.length > 160 ? info.deprecated.slice(0, 157) + "..." : info.deprecated;
    const rule = dep.ecosystem === "pypi" ? "yanked" : "deprecated";
    const lead = dep.ecosystem === "pypi" ? `the latest release of ${dep.name} was yanked from PyPI` : `the author of ${dep.name} marked it deprecated`;
    add("medium", rule, `${lead}: "${message}". AI tools learned from old code, so they still suggest packages like this.`);
  }

  if (info.hasInstallScript && (isNew || isQuiet)) {
    add("high", "install-script", `${dep.name} runs a script when it is installed, and it is ${isNew ? "brand new" : "barely used"}. That is the usual shape of a malicious package.`);
  }

  if (lookalike || (glued && (isNew || isQuiet))) return findings;

  if (isNew) {
    add("medium", "brand-new", `${dep.name} was first published ${age} day${age === 1 ? "" : "s"} ago. Worth a look before you trust it.`);
  } else if (isQuiet) {
    const source = info.hasRepository ? "" : " and links to no source code";
    add("low", "barely-used", `${dep.name} gets ${info.weeklyDownloads} downloads a week on ${registry}${source}.`);
  }

  return findings;
}

function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.package.localeCompare(b.package) || a.rule.localeCompare(b.rule),
  );
}

export async function scan(target: string, options: ScanOptions): Promise<ScanResult> {
  const root = resolve(target);
  const now = options.now ?? new Date();
  const notes: string[] = [];
  const { files, localNames } = await listProjectFiles(root);
  const manifests = await readManifests(root, files);
  const allowList: AllowList = options.allowList ?? (await readAllowList(root, files));

  const tsconfigText = await readFile(join(root, "tsconfig.json"), "utf8").catch(() => null);
  const aliases = tsconfigText ? readTsconfigAliases(tsconfigText) : [];
  const sites = await collectImports(root, files, aliases);

  const deps = new Map<string, Dependency>();
  const declaredPython = new Set<string>();

  for (const item of manifests.declared) {
    const id = key(item.name, item.ecosystem);
    const dep = deps.get(id) ?? { name: item.name, ecosystem: item.ecosystem, declared: true, where: [] };
    if (!dep.where.includes(item.file)) dep.where.push(item.file);
    deps.set(id, dep);
    if (item.ecosystem === "pypi") declaredPython.add(normalizePython(item.name));
  }

  const undeclared: Finding[] = [];

  for (const site of sites) {
    let name = site.name;
    if (site.ecosystem === "npm") {
      if (manifests.workspaceNames.has(name)) continue;
    } else {
      if (pythonStdlib.has(name) || name === "__future__") continue;
      if (localNames.has(name)) continue;
      const mapped = PYTHON_IMPORT_TO_PACKAGE[name];
      const normalized = normalizePython(name);
      const isDeclared =
        declaredPython.has(normalized) ||
        (mapped !== undefined && declaredPython.has(normalizePython(mapped))) ||
        [...declaredPython].some((declared) => declared.startsWith(normalized + "-"));
      if (isDeclared) continue;
      if (mapped) name = mapped;
    }

    const id = key(name, site.ecosystem);
    const existing = deps.get(id);
    if (existing) {
      if (existing.declared && site.ecosystem === "pypi") continue;
      if (!existing.where.includes(site.where)) existing.where.push(site.where);
      continue;
    }
    deps.set(id, { name, ecosystem: site.ecosystem, declared: false, where: [site.where], importedAs: site.name });
  }

  for (const dep of deps.values()) {
    if (dep.declared) continue;
    const hasManifest = dep.ecosystem === "npm" ? manifests.hasNpmManifest : manifests.hasPythonManifest;
    if (!hasManifest) continue;
    const file = dep.ecosystem === "npm" ? "package.json" : "your requirements";
    undeclared.push({
      package: dep.name,
      ecosystem: dep.ecosystem,
      severity: "medium",
      rule: "not-declared",
      detail: `${importLabel(dep)} is imported but not listed in ${file}. Either a dependency is missing or the import was invented.`,
      where: dep.where,
    });
  }

  let skipped = 0;
  for (const [id, dep] of deps) {
    if (isAllowed(dep.name, dep.ecosystem, allowList)) {
      deps.delete(id);
      skipped++;
    }
  }
  if (skipped) notes.push(`skipped ${skipped} private package${skipped === 1 ? "" : "s"} from .phantomrc.json or .npmrc.`);
  const allowedNames = new Set(undeclared.filter((f) => isAllowed(f.package, f.ecosystem, allowList)).map((f) => key(f.package, f.ecosystem)));
  const stillUndeclared = undeclared.filter((f) => !allowedNames.has(key(f.package, f.ecosystem)));

  const list = [...deps.values()];
  let infos: (PackageInfo | null)[] = list.map(() => null);

  if (options.offline) {
    notes.push("offline mode: skipped the registry lookups, so only name checks ran.");
  } else {
    const toLookUp = list.map((dep) => !isPopular(dep.name, dep.ecosystem));
    let failures = 0;
    infos = await mapWithLimit(list, 8, async (dep, index) => {
      if (!toLookUp[index]) return null;
      try {
        return await lookup(dep.name, dep.ecosystem, options.registry);
      } catch {
        failures++;
        return null;
      }
    });
    if (failures) notes.push(`couldn't reach the registry for ${failures} package${failures === 1 ? "" : "s"}, those only got name checks.`);
  }

  const findings: Finding[] = [...stillUndeclared];
  list.forEach((dep, index) => findings.push(...assess(dep, infos[index], now, allowList.privatePypiIndex)));

  if (options.checkApis && tsconfigText !== null) {
    const tsc = await findTsc(root, options.tscPath);
    if (!tsc) {
      notes.push("found a tsconfig.json but no local TypeScript, so made-up exports weren't checked. Run npm install first, or pass --tsc.");
    } else {
      findings.push(...apiFindings(parseTscOutput(await runTsc(tsc, root), root)));
    }
  }

  const missing = new Set(findings.filter((f) => f.rule === "does-not-exist").map((f) => key(f.package, f.ecosystem)));
  const kept = findings.filter((f) => !(f.rule === "not-declared" && missing.has(key(f.package, f.ecosystem))));

  return { root, checked: list.length, findings: sortFindings(kept), notes };
}
