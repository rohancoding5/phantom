import { readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";

const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".venv",
  "venv",
  "env",
  "__pycache__",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
  "site-packages",
]);

const MAX_FILE_BYTES = 1_000_000;

export interface ProjectFiles {
  root: string;
  files: string[];
  localNames: Set<string>;
}

export async function listProjectFiles(root: string): Promise<ProjectFiles> {
  const files: string[] = [];
  const localNames = new Set<string>();

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        localNames.add(entry.name);
        await walk(full);
      } else if (entry.isFile()) {
        const dot = entry.name.lastIndexOf(".");
        localNames.add(dot > 0 ? entry.name.slice(0, dot) : entry.name);
        const info = await stat(full).catch(() => null);
        if (info && info.size <= MAX_FILE_BYTES) files.push(full);
      }
    }
  }

  await walk(root);
  files.sort();
  return { root, files, localNames };
}

export function shortPath(root: string, file: string): string {
  return relative(root, file) || file;
}
