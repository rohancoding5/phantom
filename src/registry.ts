import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Ecosystem, PackageInfo } from "./types.js";

export interface HttpResponse {
  status: number;
  json(): Promise<unknown>;
}

export type Fetcher = (url: string) => Promise<HttpResponse>;

export interface RegistryOptions {
  fetcher?: Fetcher;
  cacheDir?: string | null;
  maxAgeMs?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function defaultCacheDir(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "phantom");
}

const defaultFetcher: Fetcher = async (url) => {
  const response = await fetch(url, {
    headers: { accept: "application/json", "user-agent": "phantom-cli" },
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, json: () => response.json() };
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

async function getJson(fetcher: Fetcher, url: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetcher(url);
  if (response.status !== 200) return { status: response.status, body: {} };
  return { status: 200, body: record(await response.json()) };
}

function looksLikeRepo(value: unknown): boolean {
  if (typeof value === "string") return /github|gitlab|bitbucket|codeberg|sr\.ht|git/i.test(value);
  const url = record(value).url;
  return typeof url === "string" && url.length > 0;
}

export async function lookupNpm(name: string, fetcher: Fetcher): Promise<PackageInfo> {
  const encoded = name.startsWith("@") ? "@" + encodeURIComponent(name.slice(1)) : encodeURIComponent(name);
  const doc = await getJson(fetcher, `https://registry.npmjs.org/${encoded}`);
  if (doc.status === 404) {
    return { exists: false, createdAt: null, weeklyDownloads: null, hasRepository: false, hasInstallScript: false };
  }
  if (doc.status !== 200) throw new Error(`npm registry answered ${doc.status} for ${name}`);

  const time = record(doc.body.time);
  const latestTag = record(doc.body["dist-tags"]).latest;
  const latest = record(record(doc.body.versions)[typeof latestTag === "string" ? latestTag : ""]);
  const scripts = record(latest.scripts);
  const unpublished = Boolean(time.unpublished) && !latestTag;
  const removedForSecurity = typeof latestTag === "string" && /-security$/.test(latestTag);
  const deprecated = typeof latest.deprecated === "string" && latest.deprecated.trim() ? latest.deprecated.trim() : null;

  let weeklyDownloads: number | null = null;
  try {
    const downloads = await getJson(fetcher, `https://api.npmjs.org/downloads/point/last-week/${name}`);
    if (typeof downloads.body.downloads === "number") weeklyDownloads = downloads.body.downloads;
  } catch {
    weeklyDownloads = null;
  }

  return {
    exists: !unpublished,
    createdAt: typeof time.created === "string" ? time.created : null,
    weeklyDownloads,
    hasRepository: looksLikeRepo(doc.body.repository) || looksLikeRepo(latest.repository),
    hasInstallScript: ["preinstall", "install", "postinstall"].some((hook) => typeof scripts[hook] === "string"),
    removedForSecurity,
    deprecated,
  };
}

export async function lookupPypi(name: string, fetcher: Fetcher): Promise<PackageInfo> {
  const doc = await getJson(fetcher, `https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
  if (doc.status === 404) {
    return { exists: false, createdAt: null, weeklyDownloads: null, hasRepository: false, hasInstallScript: false };
  }
  if (doc.status !== 200) throw new Error(`PyPI answered ${doc.status} for ${name}`);

  const info = record(doc.body.info);
  let earliest: string | null = null;
  for (const files of Object.values(record(doc.body.releases))) {
    if (!Array.isArray(files)) continue;
    for (const file of files) {
      const uploaded = record(file).upload_time_iso_8601;
      if (typeof uploaded === "string" && (earliest === null || uploaded < earliest)) earliest = uploaded;
    }
  }

  const latestFiles = typeof info.version === "string" ? record(doc.body.releases)[info.version] : null;
  const allYanked = Array.isArray(latestFiles) && latestFiles.length > 0 && latestFiles.every((file) => record(file).yanked === true);
  const yankedReason = typeof info.yanked_reason === "string" && info.yanked_reason ? info.yanked_reason : "every file of the latest release was pulled";

  const urls = [info.home_page, info.project_url, ...Object.values(record(info.project_urls))];

  let weeklyDownloads: number | null = null;
  try {
    const stats = await getJson(fetcher, `https://pypistats.org/api/packages/${encodeURIComponent(name.toLowerCase())}/recent`);
    const lastWeek = record(stats.body.data).last_week;
    if (typeof lastWeek === "number") weeklyDownloads = lastWeek;
  } catch {
    weeklyDownloads = null;
  }

  return {
    exists: true,
    createdAt: earliest,
    weeklyDownloads,
    hasRepository: urls.some((url) => typeof url === "string" && /github|gitlab|bitbucket|codeberg|sr\.ht/i.test(url)),
    hasInstallScript: false,
    removedForSecurity: false,
    deprecated: allYanked ? yankedReason : null,
  };
}

function cacheFile(cacheDir: string, ecosystem: Ecosystem, name: string): string {
  return join(cacheDir, ecosystem, encodeURIComponent(name.toLowerCase()) + ".json");
}

async function readCached(file: string): Promise<{ savedAt: number; info: PackageInfo } | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as { savedAt: number; info: PackageInfo };
  } catch {
    return null;
  }
}

export async function lookup(name: string, ecosystem: Ecosystem, options: RegistryOptions = {}): Promise<PackageInfo> {
  const fetcher = options.fetcher ?? defaultFetcher;
  const cacheDir = options.cacheDir === undefined ? defaultCacheDir() : options.cacheDir;
  const maxAgeMs = options.maxAgeMs ?? DAY_MS;

  if (cacheDir) {
    const cached = await readCached(cacheFile(cacheDir, ecosystem, name));
    if (cached && Date.now() - cached.savedAt < maxAgeMs) return cached.info;
  }

  const info = ecosystem === "npm" ? await lookupNpm(name, fetcher) : await lookupPypi(name, fetcher);

  if (cacheDir) {
    const file = cacheFile(cacheDir, ecosystem, name);
    await mkdir(join(cacheDir, ecosystem), { recursive: true }).catch(() => undefined);
    await writeFile(file, JSON.stringify({ savedAt: Date.now(), info })).catch(() => undefined);
  }

  return info;
}

export async function mapWithLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
