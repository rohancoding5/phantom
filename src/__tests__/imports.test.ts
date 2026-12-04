import { test } from "node:test";
import assert from "node:assert/strict";
import { findJsImports, findPythonImports, packageFromSpecifier, readTsconfigAliases } from "../imports.js";

test("packageFromSpecifier keeps the package part and drops everything local", () => {
  assert.equal(packageFromSpecifier("lodash/fp"), "lodash");
  assert.equal(packageFromSpecifier("@tanstack/react-query/devtools"), "@tanstack/react-query");
  assert.equal(packageFromSpecifier("./utils"), null);
  assert.equal(packageFromSpecifier("node:fs"), null);
  assert.equal(packageFromSpecifier("fs/promises"), null);
  assert.equal(packageFromSpecifier("@/components/Button"), null);
  assert.equal(packageFromSpecifier("#internal"), null);
  assert.equal(packageFromSpecifier("@app/ui", ["@app"]), null);
});

test("findJsImports catches import, export from, require and dynamic import", () => {
  const found = findJsImports(`import React from "react";
import type { Foo } from "foo-types";
import "side-effect";
export { thing } from "re-exported";
const pad = require("left-pad");
const lazy = await import("lazy-lib");
`);
  assert.deepEqual(
    found.map((f) => f.name).sort(),
    ["foo-types", "lazy-lib", "left-pad", "re-exported", "react", "side-effect"],
  );
  assert.equal(found.find((f) => f.name === "left-pad")?.line, 5);
});

test("findJsImports ignores imports that only appear in comments", () => {
  const found = findJsImports(`// import nope from "commented-out";
/* const x = require("also-commented"); */
const url = "https://example.com/import-me";
import yes from "kept";
`);
  assert.deepEqual(found.map((f) => f.name), ["kept"]);
});

test("findPythonImports reads import and from lines and skips relative imports and docstrings", () => {
  const found = findPythonImports(`"""
import not_real_because_docstring
"""
import os, sys as system
import numpy.linalg
from pandas.io import json
from . import sibling
from .pkg import thing
    import indented_one  # comment
`);
  assert.deepEqual(found.map((f) => f.name), ["os", "sys", "numpy", "pandas", "indented_one"]);
});

test("readTsconfigAliases reads path aliases even with comments and trailing commas", () => {
  const aliases = readTsconfigAliases(`{
  // editor comment
  "compilerOptions": {
    "paths": { "@app/*": ["src/*"], "~lib": ["lib/index.ts"], },
  },
}`);
  assert.deepEqual(aliases, ["@app", "~lib"]);
});

test("findJsImports ignores import lines written inside template strings", () => {
  const found = findJsImports("const fixture = `import fake from \"inside-a-string\";\\nconst x = require(\"also-inside\");`;\nimport used from \"outside\";\n");
  assert.deepEqual(found.map((f) => f.name), ["outside"]);
});

test("findJsImports ignores import text inside regex literals but still reads division", () => {
  const found = findJsImports(["assert.match(out, /import x from \"in-a-regex\"/);", "const half = total / 2; const r = require(\"after-division\");", ""].join("\n"));
  assert.deepEqual(found.map((f) => f.name), ["after-division"]);
});
