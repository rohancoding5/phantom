import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePackageJson, parsePyproject, parseRequirements } from "../manifests.js";

test("parsePackageJson reads every dependency section and the package name", () => {
  const { name, dependencies } = parsePackageJson(
    JSON.stringify({
      name: "my-app",
      dependencies: { react: "^19.0.0", "@scope/thing": "1.0.0" },
      devDependencies: { vitest: "^3" },
      peerDependencies: { "react-dom": "*" },
    }),
  );
  assert.equal(name, "my-app");
  assert.deepEqual(dependencies.sort(), ["@scope/thing", "react", "react-dom", "vitest"]);
});

test("parsePackageJson skips local and git dependencies and follows npm: aliases", () => {
  const { dependencies } = parsePackageJson(
    JSON.stringify({
      dependencies: {
        shared: "workspace:*",
        local: "file:../local",
        forked: "github:someone/forked",
        renamed: "npm:string-width@^4.2.0",
      },
    }),
  );
  assert.deepEqual(dependencies, ["string-width"]);
});

test("parsePackageJson returns nothing for broken JSON instead of throwing", () => {
  assert.deepEqual(parsePackageJson("{ nope"), { name: null, dependencies: [] });
});

test("parseRequirements handles pins, extras, markers, comments and options", () => {
  const names = parseRequirements(`
# a comment
requests>=2.31  # trailing comment
uvicorn[standard]==0.30.0
numpy ; python_version >= "3.10"
-r other.txt
-e .
git+https://github.com/someone/thing.git
./local-wheel.whl
`);
  assert.deepEqual(names, ["requests", "uvicorn", "numpy"]);
});

test("parsePyproject reads project, optional, dependency-groups and poetry tables", () => {
  const names = parsePyproject(`
[project]
name = "demo"
dependencies = [
  "httpx>=0.27",
  "pydantic[email]>=2",
]

[project.optional-dependencies]
dev = ["pytest", "ruff>=0.5"]

[dependency-groups]
docs = ["mkdocs"]

[tool.poetry.dependencies]
python = "^3.11"
rich = "^13"

[tool.poetry.group.test.dependencies]
hypothesis = "*"

[tool.ruff]
line-length = 100
`);
  assert.deepEqual(names, ["httpx", "pydantic", "pytest", "ruff", "mkdocs", "rich", "hypothesis"]);
});
