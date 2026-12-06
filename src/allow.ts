import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Ecosystem } from "./types.js";

export interface AllowList {
  patterns: string[];
  privateScopes: string[];
  privatePypiIndex: boolean;
}

const PUBLIC_NPM = /registry\.npmjs\.org|registry\.yarnpkg\.com/;
const PRIVATE_PYPI = /--(extra-)?index-url|^\s*-i\s|\[\[tool\.(uv\.index|poetry\.source)\]\]/m;

export function parseNpmrc(text: string): string[] {
  const scopes: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^(@[^:\s]+):registry\s*=\s*(\S+)/);
    if (match && !PUBLIC_NPM.test(match[2])) scopes.push(match[1]);
  }
  return scopes;
}

export function parsePhantomrc(text: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(".phantomrc.json isn't valid JSON");
  }
  const allow = (parsed as { allow?: unknown }).allow;
  if (allow === undefined) return [];
  if (!Array.isArray(allow) || allow.some((item) => typeof item !== "string")) {
    throw new Error('"allow" in .phantomrc.json should be a list of package names');
  }
  return allow as string[];
}

function wildcard(pattern: string): RegExp {
  const escaped = pattern.toLowerCase().replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`);
}

export function isAllowed(name: string, ecosystem: Ecosystem, list: AllowList): boolean {
  const lower = name.toLowerCase();
  if (ecosystem === "npm" && list.privateScopes.some((scope) => lower.startsWith(scope.toLowerCase() + "/"))) return true;
  return list.patterns.some((raw) => {
    const prefixed = raw.match(/^(npm|pypi):(.+)$/);
    if (prefixed && prefixed[1] !== ecosystem) return false;
    return wildcard(prefixed ? prefixed[2] : raw).test(lower);
  });
}

export async function readAllowList(root: string, files: string[]): Promise<AllowList> {
  const rc = await readFile(join(root, ".phantomrc.json"), "utf8").catch(() => null);
  const npmrc = await readFile(join(root, ".npmrc"), "utf8").catch(() => null);

  let privatePypiIndex = false;
  for (const file of files) {
    const name = basename(file);
    if (!/^requirements.*\.(txt|in)$/.test(name) && name !== "pyproject.toml") continue;
    const text = await readFile(file, "utf8").catch(() => "");
    if (PRIVATE_PYPI.test(text)) privatePypiIndex = true;
  }

  return {
    patterns: rc === null ? [] : parsePhantomrc(rc),
    privateScopes: npmrc === null ? [] : parseNpmrc(npmrc),
    privatePypiIndex,
  };
}
