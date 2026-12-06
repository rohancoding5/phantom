import { test } from "node:test";
import assert from "node:assert/strict";
import { npmName, packagesInCommand, pypiName } from "../installs.js";

const names = (command: string) => packagesInCommand(command).map((p) => `${p.ecosystem}:${p.name}`);

test("reads packages out of npm, pnpm, yarn and bun installs", () => {
  assert.deepEqual(names("npm install --save-dev expresss lodash@4.17.21"), ["npm:expresss", "npm:lodash"]);
  assert.deepEqual(names("pnpm add -D @acme/ui@^2 --filter web"), ["npm:@acme/ui"]);
  assert.deepEqual(names("yarn add react-codeshift && yarn global add tsx"), ["npm:react-codeshift", "npm:tsx"]);
  assert.deepEqual(names("bun add zod"), ["npm:zod"]);
  assert.deepEqual(names("npm install"), []);
  assert.deepEqual(names("npm run build"), []);
});

test("treats npx and dlx as installs, since they download and run the package", () => {
  assert.deepEqual(names("npx create-thing@latest my-app"), ["npm:create-thing"]);
  assert.deepEqual(names("npx -p cowsay-plus cowsay hi"), ["npm:cowsay-plus"]);
  assert.deepEqual(names("pnpm dlx some-cli init"), ["npm:some-cli"]);
});

test("reads packages out of pip, uv, poetry and pipx", () => {
  assert.deepEqual(names("pip install -r requirements.txt reqeusts==2.0 'fastapi[all]>=0.110'"), ["pypi:reqeusts", "pypi:fastapi"]);
  assert.deepEqual(names("python3 -m pip install --upgrade huggingface-utils-pro"), ["pypi:huggingface-utils-pro"]);
  assert.deepEqual(names("uv pip install numpy && uv add polars"), ["pypi:numpy", "pypi:polars"]);
  assert.deepEqual(names("poetry add --group dev pytest-magic"), ["pypi:pytest-magic"]);
  assert.deepEqual(names("uvx ruff check ."), ["pypi:ruff"]);
});

test("skips env vars, sudo, paths, urls and git sources", () => {
  assert.deepEqual(names("CI=1 sudo npm i -g ./local-tool github:user/repo https://x.dev/a.tgz left-pad"), ["npm:left-pad"]);
  assert.deepEqual(names("pip install -e . ./wheels/a.whl git+https://github.com/x/y"), []);
});

test("npmName and pypiName strip versions and aliases", () => {
  assert.equal(npmName("my-alias@npm:real-pkg@1.0.0"), "real-pkg");
  assert.equal(npmName("@scope/pkg@next"), "@scope/pkg");
  assert.equal(npmName("user/repo"), null);
  assert.equal(pypiName("Django>=5;python_version>'3.10'"), "Django");
});
