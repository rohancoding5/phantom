import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { Finding } from "./types.js";

export interface MissingApi {
  package: string;
  symbol: string;
  where: string;
  message: string;
}

const LINE = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.+)$/;
const MISSING_EXPORT_CODES = new Set(["2305", "2614", "2724"]);
const MISSING_PROPERTY_CODES = new Set(["2339", "2551"]);

export function packageFromModulePath(modulePath: string): string | null {
  const afterNodeModules = modulePath.split("node_modules/").pop() ?? modulePath;
  const viaNodeModules = modulePath.includes("node_modules/");
  if (!viaNodeModules && (modulePath.startsWith(".") || modulePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(modulePath))) return null;
  const parts = afterNodeModules.split("/");
  const name = afterNodeModules.startsWith("@") ? `${parts[0]}/${parts[1] ?? ""}` : parts[0];
  if (!name || name.endsWith("/")) return null;
  return name.startsWith("@types/") ? name.slice(7).replace(/^(.+)__(.+)$/, "@$1/$2") : name;
}

export function parseTscOutput(output: string, root: string): MissingApi[] {
  const results: MissingApi[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const match = raw.trim().match(LINE);
    if (!match) continue;
    const [, file, line, , code, message] = match;

    let modulePath: string | null = null;
    let symbol: string | null = null;

    if (MISSING_EXPORT_CODES.has(code)) {
      modulePath = message.match(/^Module '"([^"]+)"'/)?.[1] ?? null;
      symbol = message.match(/(?:exported member|member named) '([^']+)'/)?.[1] ?? null;
    } else if (MISSING_PROPERTY_CODES.has(code)) {
      modulePath = message.match(/typeof import\("([^"]+)"\)/)?.[1] ?? null;
      symbol = message.match(/^Property '([^']+)'/)?.[1] ?? null;
    }

    if (!modulePath || !symbol) continue;
    const pkg = packageFromModulePath(modulePath);
    if (!pkg) continue;
    const shortFile = isAbsolute(file) ? relative(root, file) : file;
    results.push({ package: pkg, symbol, where: `${shortFile}:${line}`, message });
  }
  return results;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

export async function findTsc(root: string, override: string | null): Promise<string | null> {
  if (override) return (await exists(override)) ? override : null;
  const local = join(root, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
  return (await exists(local)) ? local : null;
}

export function runTsc(tsc: string, root: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      tsc,
      ["--noEmit", "--pretty", "false", "-p", root],
      { cwd: root, timeout: 180_000, maxBuffer: 64 * 1024 * 1024 },
      (_error, stdout, stderr) => resolve(`${stdout}\n${stderr}`),
    );
  });
}

export function apiFindings(missing: MissingApi[]): Finding[] {
  const grouped = new Map<string, MissingApi[]>();
  for (const item of missing) {
    const key = `${item.package}\u0000${item.symbol}`;
    grouped.set(key, [...(grouped.get(key) ?? []), item]);
  }
  return [...grouped.values()].map((items) => ({
    package: items[0].package,
    ecosystem: "npm",
    severity: "medium",
    rule: "missing-export",
    detail: `the code uses ${items[0].symbol} from ${items[0].package}, but the installed version has no such export. TypeScript says: ${items[0].message}`,
    where: items.map((item) => item.where),
  }));
}
