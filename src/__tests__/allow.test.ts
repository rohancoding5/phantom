import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowed, parseNpmrc, parsePhantomrc, readAllowList } from "../allow.js";
import { scan } from "../scan.js";
import { fakeFetcher, withTempDir, writeTree } from "./test-utils.js";

test("parseNpmrc keeps scopes that point at a private registry", () => {
  const scopes = parseNpmrc("@acme:registry=https://npm.acme.internal/\n@public:registry=https://registry.npmjs.org/\nalways-auth=true");
  assert.deepEqual(scopes, ["@acme"]);
});

test("parsePhantomrc rejects anything that isn't a list of names", () => {
  assert.deepEqual(parsePhantomrc('{"allow": ["internal-*"]}'), ["internal-*"]);
  assert.throws(() => parsePhantomrc('{"allow": "internal"}'), /list/);
  assert.throws(() => parsePhantomrc("{nope"), /valid JSON/);
});

test("isAllowed matches wildcards, ecosystem prefixes and private scopes", () => {
  const list = { patterns: ["internal-*", "pypi:corp-tools"], privateScopes: ["@acme"], privatePypiIndex: false };
  assert.equal(isAllowed("internal-auth", "npm", list), true);
  assert.equal(isAllowed("corp-tools", "pypi", list), true);
  assert.equal(isAllowed("corp-tools", "npm", list), false);
  assert.equal(isAllowed("@acme/ui", "npm", list), true);
  assert.equal(isAllowed("@other/ui", "npm", list), false);
});

test("scan skips private packages and softens missing PyPI names when a private index is set", async () => {
  await withTempDir(async (root) => {
    await writeTree(root, {
      "package.json": JSON.stringify({ dependencies: { "@acme/ui": "1.0.0", "internal-auth": "1.0.0" } }),
      ".npmrc": "@acme:registry=https://npm.acme.internal/",
      ".phantomrc.json": JSON.stringify({ allow: ["internal-*"] }),
      "requirements.txt": "--extra-index-url https://pypi.acme.internal/simple\nacme-billing==1.2\n",
    });
    const { fetcher, calls } = fakeFetcher({});
    const result = await scan(root, { offline: false, checkApis: false, tscPath: null, registry: { fetcher, cacheDir: null } });
    assert.equal(calls.some((url) => url.includes("acme%2Fui") || url.includes("internal-auth")), false);
    const billing = result.findings.find((f) => f.package === "acme-billing");
    assert.equal(billing?.severity, "medium");
    assert.match(result.notes.join(" "), /skipped 2 private packages/);
    const list = await readAllowList(root, [root + "/requirements.txt"]);
    assert.equal(list.privatePypiIndex, true);
  });
});
