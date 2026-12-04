import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { shortPath } from "./files.js";
import type { Ecosystem } from "./types.js";

export interface DeclaredPackage {
  name: string;
  ecosystem: Ecosystem;
  file: string;
}

export interface Manifests {
  declared: DeclaredPackage[];
  workspaceNames: Set<string>;
  hasNpmManifest: boolean;
  hasPythonManifest: boolean;
}

const NPM_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const NON_REGISTRY_PREFIXES = ["file:", "link:", "workspace:", "portal:", "git+", "git:", "github:", "http:", "https:"];
const PEP508_NAME = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/;

export function isPackageJson(file: string): boolean {
  return basename(file) === "package.json";
}

export function isRequirementsFile(file: string): boolean {
  const name = basename(file);
  return /^requirements.*\.(txt|in)$/.test(name);
}

export function isPyproject(file: string): boolean {
  return basename(file) === "pyproject.toml";
}

export function parsePackageJson(text: string): { name: string | null; dependencies: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { name: null, dependencies: [] };
  }
  if (typeof parsed !== "object" || parsed === null) return { name: null, dependencies: [] };
  const pkg = parsed as Record<string, unknown>;
  const dependencies: string[] = [];
  for (const section of NPM_SECTIONS) {
    const block = pkg[section];
    if (typeof block !== "object" || block === null) continue;
    for (const [name, spec] of Object.entries(block as Record<string, unknown>)) {
      if (typeof spec === "string" && NON_REGISTRY_PREFIXES.some((prefix) => spec.startsWith(prefix))) continue;
      if (typeof spec === "string" && spec.startsWith("npm:")) {
        const target = spec.slice(4).replace(/@[^@/]*$/, "");
        if (target) dependencies.push(target);
        continue;
      }
      dependencies.push(name);
    }
  }
  return { name: typeof pkg.name === "string" ? pkg.name : null, dependencies };
}

export function parseRequirements(text: string): string[] {
  const names: string[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\s#.*$/, "").trim();
    if (!line || line.startsWith("#") || line.startsWith("-") || line.includes("://")) continue;
    if (line.startsWith(".") || line.startsWith("/")) continue;
    const match = line.match(PEP508_NAME);
    if (match) names.push(match[1]);
  }
  return names;
}

export function parsePyproject(text: string): string[] {
  const names: string[] = [];
  let section = "";
  let inArray = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^\s+|\s+$/g, "");
    if (!line || line.startsWith("#")) continue;

    const header = line.match(/^\[\[?([^\]]+)\]\]?$/);
    if (header && !inArray) {
      section = header[1].trim();
      continue;
    }

    const isProjectDeps = section === "project" && /^dependencies\s*=/.test(line);
    const isOptionalGroup = section === "project.optional-dependencies" && /^[A-Za-z0-9_.-]+\s*=\s*\[/.test(line);
    const isDependencyGroup = section === "dependency-groups" && /^[A-Za-z0-9_.-]+\s*=\s*\[/.test(line);

    if (isProjectDeps || isOptionalGroup || isDependencyGroup || inArray) {
      for (const quoted of line.matchAll(/["']([^"']+)["']/g)) {
        const match = quoted[1].match(PEP508_NAME);
        if (match) names.push(match[1]);
      }
      const bare = line.replace(/["'][^"']*["']/g, "");
      if (!inArray && bare.includes("[") && !bare.includes("]")) inArray = true;
      else if (inArray && bare.includes("]")) inArray = false;
      continue;
    }

    const isPoetryDeps = /^tool\.poetry(\.group\.[^.]+)?\.(dev-)?dependencies$/.test(section);
    if (isPoetryDeps) {
      const key = line.match(/^["']?([A-Za-z0-9][A-Za-z0-9._-]*)["']?\s*=/);
      if (key && key[1].toLowerCase() !== "python") names.push(key[1]);
    }
  }

  return names;
}

export async function readManifests(root: string, files: string[]): Promise<Manifests> {
  const declared: DeclaredPackage[] = [];
  const workspaceNames = new Set<string>();
  let hasNpmManifest = false;
  let hasPythonManifest = false;

  for (const file of files) {
    const short = shortPath(root, file);
    if (isPackageJson(file)) {
      hasNpmManifest = true;
      const { name, dependencies } = parsePackageJson(await readFile(file, "utf8"));
      if (name) workspaceNames.add(name);
      for (const dep of dependencies) declared.push({ name: dep, ecosystem: "npm", file: short });
    } else if (isRequirementsFile(file)) {
      hasPythonManifest = true;
      for (const dep of parseRequirements(await readFile(file, "utf8"))) declared.push({ name: dep, ecosystem: "pypi", file: short });
    } else if (isPyproject(file)) {
      hasPythonManifest = true;
      for (const dep of parsePyproject(await readFile(file, "utf8"))) declared.push({ name: dep, ecosystem: "pypi", file: short });
    }
  }

  return { declared, workspaceNames, hasNpmManifest, hasPythonManifest };
}
