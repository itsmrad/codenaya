import { Template } from "e2b";

import { STARTER_PACKAGES } from "./starter-packages";

/**
 * What goes into the sandbox image, for our own accounts (`npm run e2b:template` and the
 * other providers' build scripts) and for the template built in a user's E2B account.
 *
 * The build scripts load this with plain Node, so it takes relative imports only. It goes to
 * users' accounts, so it reads no environment and nothing of ours but the starters.
 */

/**
 * Raise this with every change to the template below, a starter's package.json included: a
 * user's template built from an older version is then offered a new build. A test pins the two together.
 */
export const TEMPLATE_RECIPE_VERSION = 3;

/** The sandbox's size, which E2B fixes at build time. */
export const TEMPLATE_RESOURCES = { cpuCount: 2, memoryMB: 2048 };

/**
 * Installs every starter's dependencies once. A preview made from one takes the
 * installed packages over (`starterPackagesCommand`), and any other `npm install
 * --prefer-offline` finds them in the npm cache, ~/.npm (#338). Run as `user` with HOME=/home/user.
 */
export const STARTER_WARMUP_COMMANDS: string[] = STARTER_PACKAGES.flatMap(({ packageJson, dir }) => [
  `mkdir -p ${dir}`,
  `echo ${Buffer.from(packageJson).toString("base64")} | base64 -d > ${dir}/package.json`,
  `cd ${dir} && npm install --no-audit --no-fund`,
]);

/** The browser the build check opens the app in (open-app.ts), from Debian's own packages. Run as root. */
export const BROWSER_INSTALL_COMMAND =
  "apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*";

/** The E2B template: the official Node 22 image with a browser and the starters' packages (#178). */
export const e2bTemplate = () =>
  Template().fromNodeImage("22").runCmd(BROWSER_INSTALL_COMMAND, { user: "root" }).runCmd(STARTER_WARMUP_COMMANDS, { user: "user" });
