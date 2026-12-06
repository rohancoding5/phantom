import { isAllowed, type AllowList } from "./allow.js";
import type { RequestedPackage } from "./installs.js";
import { isPopular } from "./names.js";
import { lookup, mapWithLimit, type RegistryOptions } from "./registry.js";
import { assess } from "./scan.js";
import type { Finding, PackageInfo } from "./types.js";

export interface CheckOptions {
  offline?: boolean;
  registry?: RegistryOptions;
  now?: Date;
  allowList?: AllowList;
  where?: string;
}

export interface CheckResult {
  findings: Finding[];
  unreachable: string[];
}

export async function checkPackages(packages: RequestedPackage[], options: CheckOptions = {}): Promise<CheckResult> {
  const now = options.now ?? new Date();
  const where = options.where ?? "command line";
  const unreachable: string[] = [];
  const wanted = packages.filter((pkg) => !options.allowList || !isAllowed(pkg.name, pkg.ecosystem, options.allowList));

  const infos = await mapWithLimit(wanted, 8, async (pkg): Promise<PackageInfo | null> => {
    if (options.offline || isPopular(pkg.name, pkg.ecosystem)) return null;
    try {
      return await lookup(pkg.name, pkg.ecosystem, options.registry);
    } catch {
      unreachable.push(pkg.name);
      return null;
    }
  });

  const findings = wanted.flatMap((pkg, index) =>
    assess({ name: pkg.name, ecosystem: pkg.ecosystem, declared: true, where: [where] }, infos[index], now, options.allowList?.privatePypiIndex ?? false),
  );
  return { findings, unreachable };
}
