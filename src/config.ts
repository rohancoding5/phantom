export interface Options {
  path: string;
  json: boolean;
  offline: boolean;
  semantic: boolean;
  strict: boolean;
  checkApis: boolean;
  tscPath: string | null;
}

export const HELP = `phantom [path] [options]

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
  --help          show this message

examples:
  phantom
  phantom ./my-app --strict
  phantom . --json > phantom.json
`;

export function parseArgs(argv: string[]): Options | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;

  const options: Options = {
    path: ".",
    json: false,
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
