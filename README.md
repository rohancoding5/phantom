# phantom

Finds dependencies in AI-written code that don't exist, were registered last week, or are one letter off from the package you meant.

```bash
phantom ./my-app
```

```
phantom checked 11 packages in ./my-app

[HIGH] react-codeshift (npm) / glued-name
  react-codeshift reads like react stuck onto part of jscodeshift, and it gets 18 downloads a week and it links to no source code. AI tools invent names this way, and squatters register them.
  in: package.json

[HIGH] huggingface-utils-pro (pypi) / does-not-exist
  nothing called huggingface-utils-pro exists on PyPI. Installing it fails today, and anyone can register the name tomorrow.
  in: py/requirements.txt

[HIGH] expresss (npm) / lookalike
  expresss is very close to the popular express, and it links to no source code. Typos and made-up names like this are what squatters register.
  in: package.json

[MEDIUM] pyyaml (pypi) / not-declared
  yaml (package pyyaml) is imported but not listed in your requirements. Either a dependency is missing or the import was invented.
  in: py/app.py:3

7 findings, 4 high.
```

## Why this exists

Coding assistants sometimes write `npm install` or `pip install` for packages that were never published. Studies of this keep landing on the same numbers: about one in five suggested packages doesn't exist, and a lot of the made-up names come back again and again for the same prompts. That makes them easy to predict. Someone registers the name, puts an install script in it, and waits. People call this slopsquatting. `react-codeshift` is a good example: no such package was ever meant to exist, it showed up in AI-written code anyway, and it got copied into a couple hundred repos.

Checking that a package exists isn't enough, because by the time you look, someone may have registered it. phantom looks at how old a package is, how many people use it, whether it links to any source code, whether it runs a script when installed, and whether its name is a near miss of something popular. It also checks the parts of your code that call into packages, so a function the AI imagined gets caught before it breaks at runtime.

## Install

Not published to npm yet, so clone and build it:

```bash
git clone https://github.com/rohancoding5/phantom.git
cd phantom
npm install
npm run build
node dist/cli.js /path/to/your/project
```

It needs Node 18 or newer. The registry lookups need internet access. Everything else works offline.

## Usage

```bash
phantom
phantom ./my-app --strict
phantom . --json > phantom.json
phantom . --semantic
```

phantom reads every `package.json`, `requirements*.txt` and `pyproject.toml` in the folder, plus the imports in your `.js`, `.ts`, `.py` and similar files. Then it looks up anything that isn't one of the 5,000 most downloaded packages on npm or PyPI. Lookups are cached in `~/.cache/phantom` for a day, so the second run is quick.

It exits with 1 when it finds something high, so you can drop it into CI before `npm install` runs.

### Check a package before you install it

```bash
phantom check expresss pypi:reqeusts
phantom check fastapi-magic --pypi
```

Names are npm unless you pass `--pypi` or write them as `pypi:name`.

### Stop your agent from installing it

Scanning after the fact is good. Never installing the package is better. `phantom hook` plugs into Claude Code as a PreToolUse hook. Whenever the agent runs `npm install`, `pnpm add`, `yarn add`, `bun add`, `npx`, `pip install`, `uv add`, `poetry add` or `pipx install`, phantom checks the packages first. Anything high gets blocked, and Claude is told why. Anything medium gets put to you before it runs. Everything else goes through without a pause.

Add this to `.claude/settings.json` in your project, or to `~/.claude/settings.json` for every project:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [{ "type": "command", "command": "phantom hook" }]
      }
    ]
  }
}
```

If you haven't linked phantom globally, use the full path instead, like `node /path/to/phantom/dist/cli.js hook`. If the registry can't be reached, the hook lets the command through rather than getting in your way.

### Private packages

Anything under a scope that your `.npmrc` sends to a private registry is skipped on its own. For everything else, put a `.phantomrc.json` in the project:

```json
{
  "allow": ["internal-*", "@acme/*", "pypi:acme-billing"]
}
```

`*` matches anything, and an `npm:` or `pypi:` prefix limits a name to one registry. If your requirements use `--index-url` or `--extra-index-url`, or your `pyproject.toml` lists a uv index or a Poetry source, phantom knows you have a private PyPI too. Missing Python packages then come out as medium, not high.

### GitHub code scanning

`--sarif` prints SARIF, so findings show up on the pull request next to the line that caused them:

```yaml
- run: node phantom/dist/cli.js . --sarif > phantom.sarif
  continue-on-error: true
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: phantom.sarif
```

### Options

```
[path]          project folder to scan (default: the current folder)
--offline       skip the npm and PyPI lookups, only run the name checks
--no-apis       skip the TypeScript check for made-up exports
--tsc <path>    use this tsc instead of the project's node_modules/.bin/tsc
--semantic      ask Claude to look over anything flagged, needs ANTHROPIC_API_KEY
--strict        exit with 1 on any finding, not only high ones
--json          print JSON instead of the report
--sarif         print SARIF, for GitHub code scanning
--help          show this message

phantom check <package...> [--pypi] [--json] [--offline]
phantom hook
```

## What it checks

- **Packages that don't exist.** The name isn't on npm or PyPI. If the same name is popular in the other ecosystem, it tells you, since that usually means a Python package ended up in `package.json` or the other way round.
- **Lookalikes.** The name is one or two letters off from a popular package (`expresss`, `reqeusts`), or the same package under a slightly different scope (`@anthropic/sdk` instead of `@anthropic-ai/sdk`).
- **Glued names.** A popular name stuck onto part of another one, like `react-codeshift`. This is how AI tools tend to invent names.
- **New and quiet packages.** First published in the last 30 days, under 50 downloads a week, or no link to any source code.
- **Install scripts.** A new or barely used package that runs code the moment you install it.
- **Packages npm took down.** When npm removes a package for malware, it leaves an empty `0.0.1-security` version behind. phantom reads that as a sign the package did something bad.
- **Deprecated and yanked packages.** The author marked it deprecated, or every file of the latest PyPI release was pulled. Models learned from old code, so they still reach for these.
- **Undeclared imports.** Code that imports a package your manifest never lists. For Python it knows the usual mismatches, like `yaml` coming from `pyyaml` and `cv2` from `opencv-python`, and it skips the standard library and your own modules.
- **Made-up exports.** If the project has a `tsconfig.json` and TypeScript installed, phantom runs your own `tsc` and keeps only the errors where code uses something a package doesn't export, like `import { magicSort } from "lodash"`.

With `--semantic`, everything flagged goes to Claude along with the lines of code that use it. Claude says whether each one looks made up, worth a look, or fine, and suggests the package you probably meant. Without a key, phantom still runs every other check.

## Known limitations

- Private packages outside an `.npmrc` scope still need to go in `.phantomrc.json`, or they show up as "does not exist".
- The hook reads install commands with patterns. A package installed through a script, a Makefile or a lockfile the agent wrote by hand won't be seen until the next scan.
- The deprecation check only runs on packages outside the top 5,000, so a well known deprecated package like `request` isn't flagged.
- PyPI download numbers come from pypistats.org, which is sometimes slow or rate limited. When it doesn't answer, phantom skips the download check for that package and keeps going.
- Import detection reads the code with patterns, not a full parser. It skips comments, strings and regexes, but unusual setups like custom module loaders can slip past.
- The popular package lists are a snapshot. A package that got popular recently may get looked up when it didn't need to be. That costs a request, not a false alarm.

## Development

```bash
git clone https://github.com/rohancoding5/phantom.git
cd phantom
npm install
npm test
```

`npm test` builds the project and runs the suite with Node's built-in test runner. The registry tests use a fake fetcher, so they don't touch the network. The export check runs the TypeScript compiler on a small project with a fake package in `node_modules`. The Claude test points the Anthropic SDK at a local HTTP server, so it checks the request and the parsing without spending anything.

The popular package lists in `data/` come from [npm-high-impact](https://github.com/wooorm/npm-high-impact) and [top-pypi-packages](https://github.com/hugovk/top-pypi-packages).

## License

MIT
