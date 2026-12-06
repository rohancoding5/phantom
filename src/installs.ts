import type { Ecosystem } from "./types.js";

export interface RequestedPackage {
  name: string;
  ecosystem: Ecosystem;
}

const NPM_INSTALL = new Set(["install", "i", "add", "in", "isntall"]);
const NPM_VALUE_FLAGS = new Set(["--registry", "--prefix", "-w", "--workspace", "--tag", "--cache", "--userconfig", "-C", "--dir", "--filter", "--cwd"]);
const PIP_VALUE_FLAGS = new Set([
  "-r", "--requirement", "-e", "--editable", "-c", "--constraint", "-i", "--index-url", "--extra-index-url",
  "-t", "--target", "--prefix", "-f", "--find-links", "--python", "-p", "--group", "--extra", "--index", "--with",
]);
const SPLITTERS = /&&|\|\||;|\||\n/;

function words(segment: string): string[] {
  return (segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((word) => word.replace(/^["']|["']$/g, ""));
}

function dropPrefix(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]) || tokens[i] === "sudo" || tokens[i] === "time" || tokens[i] === "exec")) i++;
  return tokens.slice(i);
}

function positional(tokens: string[], valueFlags: Set<string>): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.startsWith("-")) {
      if (valueFlags.has(token)) i++;
      continue;
    }
    out.push(token);
  }
  return out;
}

export function npmName(spec: string): string | null {
  if (/^(\.|\/|~|file:|link:|git|https?:|github:|workspace:)/.test(spec) || /\.(tgz|tar\.gz)$/.test(spec)) return null;
  const alias = spec.match(/^[^@]+@npm:(.+)$/) ?? spec.match(/^@[^/]+\/[^@]+@npm:(.+)$/);
  if (alias) return npmName(alias[1]);
  const scoped = spec.match(/^(@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*)(@.*)?$/i);
  if (scoped) return scoped[1].toLowerCase();
  if (spec.includes("/")) return null;
  const plain = spec.match(/^([a-z0-9][\w.-]*)(@.*)?$/i);
  return plain ? plain[1].toLowerCase() : null;
}

export function pypiName(spec: string): string | null {
  if (/^(\.|\/|~|git\+|https?:|file:)/.test(spec) || /\.(whl|tar\.gz|zip)$/.test(spec) || spec.includes("/")) return null;
  const match = spec.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)/);
  return match ? match[1] : null;
}

function fromSegment(tokens: string[]): RequestedPackage[] {
  const [tool, sub, third] = tokens;
  const npm = (specs: string[]) => specs.map(npmName).filter((n): n is string => n !== null).map((name) => ({ name, ecosystem: "npm" as const }));
  const pypi = (specs: string[]) => specs.map(pypiName).filter((n): n is string => n !== null).map((name) => ({ name, ecosystem: "pypi" as const }));

  if (["npm", "pnpm", "yarn", "bun"].includes(tool)) {
    if (tool === "yarn" && sub === "global" && third === "add") return npm(positional(tokens.slice(3), NPM_VALUE_FLAGS));
    if (NPM_INSTALL.has(sub)) return npm(positional(tokens.slice(2), NPM_VALUE_FLAGS));
    if ((tool === "pnpm" || tool === "yarn") && sub === "dlx") return npm(positional(tokens.slice(2), NPM_VALUE_FLAGS).slice(0, 1));
    if (tool === "npm" && sub === "exec") return npx(tokens.slice(2));
    return [];
  }
  if (["npx", "pnpx", "bunx"].includes(tool)) return npx(tokens.slice(1));

  const pipAt = tokens.findIndex((t, i) => /^pip3?$/.test(t) && (i === 0 || tokens[i - 1] === "-m" || tokens[i - 1] === "uv"));
  if (pipAt >= 0 && tokens[pipAt + 1] === "install") return pypi(positional(tokens.slice(pipAt + 2), PIP_VALUE_FLAGS));
  if ((tool === "uv" || tool === "poetry" || tool === "pdm" || tool === "rye") && sub === "add") return pypi(positional(tokens.slice(2), PIP_VALUE_FLAGS));
  if (tool === "uv" && sub === "tool" && (third === "install" || third === "run")) return pypi(positional(tokens.slice(3), PIP_VALUE_FLAGS).slice(0, third === "run" ? 1 : undefined));
  if (tool === "pipx" && (sub === "install" || sub === "run")) return pypi(positional(tokens.slice(2), PIP_VALUE_FLAGS).slice(0, sub === "run" ? 1 : undefined));
  if (tool === "uvx") return pypi(positional(tokens.slice(1), PIP_VALUE_FLAGS).slice(0, 1));
  return [];

  function npx(rest: string[]): RequestedPackage[] {
    const named: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === "-p" || rest[i] === "--package") named.push(rest[i + 1] ?? "");
      else if (rest[i].startsWith("--package=")) named.push(rest[i].slice(10));
    }
    if (named.length) return npm(named);
    return npm(positional(rest, NPM_VALUE_FLAGS).slice(0, 1));
  }
}

export function packagesInCommand(command: string): RequestedPackage[] {
  const seen = new Set<string>();
  const out: RequestedPackage[] = [];
  for (const segment of command.split(SPLITTERS)) {
    for (const pkg of fromSegment(dropPrefix(words(segment)))) {
      const id = `${pkg.ecosystem}:${pkg.name.toLowerCase()}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(pkg);
    }
  }
  return out;
}
