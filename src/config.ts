export interface Options {
  path: string;
  json: boolean;
  sarif: boolean;
  offline: boolean;
  semantic: boolean;
  strict: boolean;
  checkApis: boolean;
  tscPath: string | null;
}

export const HELP = `phantom [path] [options]
phantom check <package...> [--pypi] [--json]
phantom hook

checks a project for dependencies an AI assistant may have made up:
packages that don't exist, packages registered a few days ago,
names one letter off from a popular package, imports nobody declared,
and functions the installed package doesn't export.

  [path]          project folder to scan (default: the current folder)
  --offline       skip the npm and PyPI lookups, only run the name checks
  --no-apis       skip the TypeScript check for made-up exports
  --tsc <path>    use this tsc instead of the project's node_modules/.bin/tsc
  --semantic      ask Claude to look over anything flagged, needs ANTHROPIC_API_KEY
  --strict        exit with 1 on any finding, not only high ones
  --json          print JSON instead of the report
  --sarif         print SARIF, for GitHub code scanning
  --help          show this message

check looks up packages before you install them. Names are npm unless you pass
--pypi, or write them as pypi:name.

hook reads a Claude Code PreToolUse event on stdin. When the agent runs npm, pnpm,
yarn, bun, npx, pip, uv, poetry or pipx to install something, phantom checks the
packages first, blocks anything high and asks you about anything medium.

examples:
  phantom
  phantom ./my-app --strict
  phantom . --json > phantom.json
  phantom check expresss pypi:reqeusts
`;

export function parseArgs(argv: string[]): Options | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;

  const options: Options = {
    path: ".",
    json: false,
    sarif: false,
    offline: false,
    semantic: false,
    strict: false,
    checkApis: true,
    tscPath: null,
  };
  let sawPath = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") options.json = true;
    else if (arg === "--sarif") options.sarif = true;
    else if (arg === "--offline") options.offline = true;
    else if (arg === "--semantic") options.semantic = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--no-apis") options.checkApis = false;
    else if (arg === "--tsc") {
      const value = argv[i + 1];
      if (value === undefined) throw new Error("--tsc needs a path");
      options.tscPath = value;
      i += 1;
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown flag "${arg}", try --help`);
    } else if (!sawPath) {
      options.path = arg;
      sawPath = true;
    } else {
      throw new Error(`only one path at a time, got "${options.path}" and "${arg}"`);
    }
  }

  return options;
}

export interface CheckArgs {
  packages: { name: string; ecosystem: "npm" | "pypi" }[];
  json: boolean;
  offline: boolean;
}

export function parseCheckArgs(argv: string[]): CheckArgs {
  const pypi = argv.includes("--pypi");
  const args: CheckArgs = { packages: [], json: argv.includes("--json"), offline: argv.includes("--offline") };
  for (const arg of argv) {
    if (arg === "--pypi" || arg === "--json" || arg === "--offline") continue;
    if (arg.startsWith("-")) throw new Error(`unknown flag "${arg}" for check, try --help`);
    const prefixed = arg.match(/^(npm|pypi):(.+)$/);
    if (prefixed) args.packages.push({ name: prefixed[2], ecosystem: prefixed[1] as "npm" | "pypi" });
    else args.packages.push({ name: arg, ecosystem: pypi ? "pypi" : "npm" });
  }
  if (args.packages.length === 0) throw new Error("check needs at least one package name");
  return args;
}
