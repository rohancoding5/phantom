import { readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { extname } from "node:path";
import { shortPath } from "./files.js";
import type { Ecosystem } from "./types.js";

export interface ImportSite {
  name: string;
  ecosystem: Ecosystem;
  where: string;
}

const JS_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte", ".astro"]);
const PY_EXTENSIONS = new Set([".py"]);
const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, name.split("/")[0]]));

const JS_PATTERNS = [
  /\bimport\s+(?:type\s+)?[\w*${}\s,]+?\s+from\s+["']( +)["']/dg,
  /\bimport\s+["']( +)["']/dg,
  /\bexport\s+(?:type\s+)?[\w*${}\s,]+?\s+from\s+["']( +)["']/dg,
  /\brequire\s*\(\s*["']( +)["']\s*\)/dg,
  /\bimport\s*\(\s*["']( +)["']\s*\)/dg,
];

export function packageFromSpecifier(specifier: string, aliases: string[] = []): string | null {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("#")) return null;
  if (specifier.startsWith("~") || specifier.startsWith("@/") || specifier.includes(":")) return null;
  if (aliases.some((alias) => specifier === alias || specifier.startsWith(alias + "/"))) return null;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? (parts.length > 1 ? `${parts[0]}/${parts[1]}` : null) : parts[0];
  if (!name || NODE_BUILTINS.has(name)) return null;
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) return null;
  return name;
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function startsRegex(text: string, slash: number): boolean {
  let j = slash - 1;
  while (j >= 0 && (text[j] === " " || text[j] === "\t")) j--;
  if (j < 0) return true;
  if ("(,=:[!&|?{};+-*%<>~^\n".includes(text[j])) return true;
  const word = text.slice(Math.max(0, j - 9), j + 1).match(/\b(return|typeof|case|in|of|delete|void|throw|new)$/);
  return word !== null;
}

function skipRegex(text: string, slash: number, blank: (i: number) => void): number {
  let inClass = false;
  for (let i = slash + 1; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\n") return slash;
    if (ch === "\\") {
      blank(i);
      blank(i + 1);
      i++;
      continue;
    }
    if (ch === "[") inClass = true;
    else if (ch === "]") inClass = false;
    else if (ch === "/" && !inClass) return i;
    blank(i);
  }
  return slash;
}

function blankNonCode(text: string): string {
  const out = text.split("");
  const blank = (i: number) => {
    if (out[i] !== "\n") out[i] = " ";
  };
  let state: "code" | "line" | "block" | "'" | '"' | "`" = "code";

  for (let i = 0; i < out.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        blank(i);
      } else if (ch === "/" && next === "*") {
        state = "block";
        blank(i);
      } else if (ch === "'" || ch === '"' || ch === "`") {
        state = ch;
      } else if (ch === "/" && startsRegex(text, i)) {
        i = skipRegex(text, i, blank);
      }
    } else if (state === "line") {
      if (ch === "\n") state = "code";
      else blank(i);
    } else if (state === "block") {
      blank(i);
      if (ch === "*" && next === "/") {
        blank(i + 1);
        i++;
        state = "code";
      }
    } else if (ch === "\\") {
      blank(i);
      blank(i + 1);
      i++;
    } else if (ch === state) {
      state = "code";
    } else if (ch === "\n" && state !== "`") {
      state = "code";
    } else {
      blank(i);
    }
  }
  return out.join("");
}

export function findJsImports(text: string, aliases: string[] = []): { name: string; line: number }[] {
  const code = blankNonCode(text);
  const found: { name: string; line: number }[] = [];
  for (const pattern of JS_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const span = match.indices?.[1];
      if (!span) continue;
      const name = packageFromSpecifier(text.slice(span[0], span[1]), aliases);
      if (name) found.push({ name, line: lineOf(code, match.index ?? 0) });
    }
  }
  return found;
}

export function findPythonImports(text: string): { name: string; line: number }[] {
  const found: { name: string; line: number }[] = [];
  const lines = text.split(/\r?\n/);
  let inDocstring = false;

  lines.forEach((raw, index) => {
    const quotes = (raw.match(/"""|'''/g) ?? []).length;
    if (inDocstring) {
      if (quotes % 2 === 1) inDocstring = false;
      return;
    }
    if (quotes % 2 === 1) {
      inDocstring = true;
      return;
    }

    const line = raw.replace(/#.*$/, "");
    const fromMatch = line.match(/^\s*from\s+([A-Za-z_][\w]*)(?:\.[\w.]*)?\s+import\b/);
    if (fromMatch) {
      found.push({ name: fromMatch[1], line: index + 1 });
      return;
    }
    const importMatch = line.match(/^\s*import\s+(.+)$/);
    if (importMatch) {
      for (const part of importMatch[1].split(",")) {
        const module = part.trim().split(/\s+/)[0]?.split(".")[0];
        if (module && /^[A-Za-z_]\w*$/.test(module)) found.push({ name: module, line: index + 1 });
      }
    }
  });

  return found;
}

export function readTsconfigAliases(text: string): string[] {
  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"\\])\/\/[^\n]*/g, "$1")
    .replace(/,(\s*[}\]])/g, "$1");
  try {
    const parsed = JSON.parse(stripped) as { compilerOptions?: { paths?: Record<string, unknown> } };
    const paths = parsed.compilerOptions?.paths ?? {};
    return Object.keys(paths)
      .map((key) => key.replace(/\/?\*$/, ""))
      .filter((key) => key.length > 0);
  } catch {
    return [];
  }
}

export async function collectImports(root: string, files: string[], aliases: string[]): Promise<ImportSite[]> {
  const sites: ImportSite[] = [];
  for (const file of files) {
    const ext = extname(file);
    const isJs = JS_EXTENSIONS.has(ext) && !file.endsWith(".d.ts");
    const isPy = PY_EXTENSIONS.has(ext);
    if (!isJs && !isPy) continue;
    const text = await readFile(file, "utf8").catch(() => "");
    const short = shortPath(root, file);
    const found = isJs ? findJsImports(text, aliases) : findPythonImports(text);
    for (const { name, line } of found) {
      sites.push({ name, ecosystem: isJs ? "npm" : "pypi", where: `${short}:${line}` });
    }
  }
  return sites;
}
