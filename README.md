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

### Options

```
[path]          project folder to scan (default: the current folder)
--offline       skip the npm and PyPI lookups, only run the name checks
--no-apis       skip the TypeScript check for made-up exports
--tsc <path>    use this tsc instead of the project's node_modules/.bin/tsc
--semantic      ask Claude to look over anything flagged, needs ANTHROPIC_API_KEY
--strict        exit with 1 on any finding, not only high ones
--json          print JSON instead of the report
--help          show this message
```

## What it checks

- **Packages that don't exist.** The name isn't on npm or PyPI. If the same name is popular in the other ecosystem, it tells you, since that usually means a Python package ended up in `package.json` or the other way round.
- **Lookalikes.** The name is one or two letters off from a popular package (`expresss`, `reqeusts`), or the same package under a slightly different scope (`@anthropic/sdk` instead of `@anthropic-ai/sdk`).
- **Glued names.** A popular name stuck onto part of another one, like `react-codeshift`. This is how AI tools tend to invent names.
- **New and quiet packages.** First published in the last 30 days, under 50 downloads a week, or no link to any source code.
- **Install scripts.** A new or barely used package that runs code the moment you install it.
- **Undeclared imports.** Code that imports a package your manifest never lists. For Python it knows the usual mismatches, like `yaml` coming from `pyyaml` and `cv2` from `opencv-python`, and it skips the standard library and your own modules.
- **Made-up exports.** If the project has a `tsconfig.json` and TypeScript installed, phantom runs your own `tsc` and keeps only the errors where code uses something a package doesn't export, like `import { magicSort } from "lodash"`.

With `--semantic`, everything flagged goes to Claude along with the lines of code that use it. Claude says whether each one looks made up, worth a look, or fine, and suggests the package you probably meant. Without a key, phantom still runs every other check.

## Known limitations

- Private registries and internal packages will show up as "does not exist". `--semantic` usually spots those as fine, but there's no allowlist yet.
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
