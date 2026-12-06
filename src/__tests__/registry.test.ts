import { test } from "node:test";
import assert from "node:assert/strict";
import { lookup, lookupNpm, lookupPypi, mapWithLimit } from "../registry.js";
import { fakeFetcher, withTempDir } from "./test-utils.js";

test("lookupNpm reports a missing package when the registry says 404", async () => {
  const { fetcher } = fakeFetcher({});
  const info = await lookupNpm("nothing-here-at-all", fetcher);
  assert.equal(info.exists, false);
});

test("lookupNpm reads age, downloads, source link and install scripts", async () => {
  const { fetcher, calls } = fakeFetcher({
    "https://registry.npmjs.org/@acme%2Fwidget": {
      time: { created: "2026-11-20T10:00:00.000Z" },
      "dist-tags": { latest: "1.0.1" },
      versions: { "1.0.1": { scripts: { postinstall: "node steal.js" } } },
    },
    "https://api.npmjs.org/downloads/point/last-week/@acme/widget": { downloads: 7 },
  });
  const info = await lookupNpm("@acme/widget", fetcher);
  assert.deepEqual(info, {
    exists: true,
    createdAt: "2026-11-20T10:00:00.000Z",
    weeklyDownloads: 7,
    hasRepository: false,
    hasInstallScript: true,
    removedForSecurity: false,
    deprecated: null,
  });
  assert.equal(calls[0], "https://registry.npmjs.org/@acme%2Fwidget");
});

test("lookupPypi takes the earliest upload as the creation date and finds the repo link", async () => {
  const { fetcher } = fakeFetcher({
    "https://pypi.org/pypi/tidy-thing/json": {
      info: { project_urls: { Source: "https://github.com/someone/tidy-thing" } },
      releases: {
        "0.2.0": [{ upload_time_iso_8601: "2024-05-01T00:00:00Z" }],
        "0.1.0": [{ upload_time_iso_8601: "2023-01-15T00:00:00Z" }],
      },
    },
    "https://pypistats.org/api/packages/tidy-thing/recent": { data: { last_week: 1200 } },
  });
  const info = await lookupPypi("tidy-thing", fetcher);
  assert.equal(info.exists, true);
  assert.equal(info.createdAt, "2023-01-15T00:00:00Z");
  assert.equal(info.weeklyDownloads, 1200);
  assert.equal(info.hasRepository, true);
});

test("lookupNpm throws on a registry error so the caller can fall back", async () => {
  await assert.rejects(() => lookupNpm("x", async () => ({ status: 503, json: async () => ({}) })), /503/);
});

test("lookup caches answers on disk and reuses them until they get old", async () => {
  await withTempDir(async (cacheDir) => {
    const { fetcher, calls } = fakeFetcher({});
    await lookup("ghost-pkg", "npm", { fetcher, cacheDir });
    await lookup("ghost-pkg", "npm", { fetcher, cacheDir });
    assert.equal(calls.length, 1);
    await lookup("ghost-pkg", "npm", { fetcher, cacheDir, maxAgeMs: -1 });
    assert.equal(calls.length, 2);
  });
});

test("mapWithLimit keeps results in order and never runs more than the limit at once", async () => {
  let running = 0;
  let peak = 0;
  const results = await mapWithLimit([5, 1, 4, 2, 3], 2, async (n, index) => {
    running++;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, n));
    running--;
    return n * 10 + index;
  });
  assert.deepEqual(results, [50, 11, 42, 23, 34]);
  assert.equal(peak, 2);
});

test("lookupNpm spots the placeholder npm leaves after taking down malware", async () => {
  const { fetcher } = fakeFetcher({
    "https://registry.npmjs.org/evil-helper": {
      time: { created: "2026-10-01T00:00:00.000Z" },
      "dist-tags": { latest: "0.0.1-security" },
      versions: { "0.0.1-security": { repository: "npm/security-holder" } },
    },
  });
  const info = await lookupNpm("evil-helper", fetcher);
  assert.equal(info.removedForSecurity, true);
});

test("lookupNpm reads the deprecation message off the latest version", async () => {
  const { fetcher } = fakeFetcher({
    "https://registry.npmjs.org/request": {
      time: { created: "2011-01-01T00:00:00.000Z" },
      "dist-tags": { latest: "2.88.2" },
      versions: { "2.88.2": { deprecated: "request has been deprecated" } },
    },
  });
  assert.equal((await lookupNpm("request", fetcher)).deprecated, "request has been deprecated");
});

test("lookupPypi treats a fully yanked latest release as deprecated", async () => {
  const { fetcher } = fakeFetcher({
    "https://pypi.org/pypi/pulled-pkg/json": {
      info: { version: "2.0.0", yanked_reason: "broken build" },
      releases: { "2.0.0": [{ upload_time_iso_8601: "2024-01-01T00:00:00Z", yanked: true }] },
    },
  });
  assert.equal((await lookupPypi("pulled-pkg", fetcher)).deprecated, "broken build");
});
