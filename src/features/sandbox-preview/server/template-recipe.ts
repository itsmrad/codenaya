import { Template } from "e2b";

import { NEXT_APP_STARTER } from "../../conversations/inngest/next-starter";
import { TANSTACK_START_STARTER } from "../../conversations/inngest/tanstack-start-starter";
import { VITE_REACT_STARTER } from "../../conversations/inngest/vite-starter";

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
export const TEMPLATE_RECIPE_VERSION = 2;

/** The sandbox's size, which E2B fixes at build time. */
export const TEMPLATE_RESOURCES = { cpuCount: 2, memoryMB: 2048 };

const warmup = (starter: ReadonlyArray<{ path: string; content: string }>) => {
  const packageJson = starter.find((file) => file.path === "package.json")!.content;
  return [
    "mkdir -p /home/user/.starter-warmup",
    `echo ${Buffer.from(packageJson).toString("base64")} | base64 -d > /home/user/.starter-warmup/package.json`,
    "cd /home/user/.starter-warmup && npm install --no-audit --no-fund",
    "rm -rf /home/user/.starter-warmup",
  ];
};

/**
 * Installs every starter's dependencies once and keeps only the npm cache
 * (~/.npm), so a preview's `npm install --prefer-offline` mostly resolves
 * from disk (#338). Run as `user` with HOME=/home/user.
 */
export const STARTER_WARMUP_COMMANDS: string[] = [
  ...warmup(VITE_REACT_STARTER),
  ...warmup(NEXT_APP_STARTER),
  ...warmup(TANSTACK_START_STARTER),
];

/** The browser the build check opens the app in (open-app.ts), from Debian's own packages. Run as root. */
export const BROWSER_INSTALL_COMMAND =
  "apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*";

/** The E2B template: the official Node 22 image with a browser and the starters' npm cache (#178). */
export const e2bTemplate = () =>
  Template().fromNodeImage("22").runCmd(BROWSER_INSTALL_COMMAND, { user: "root" }).runCmd(STARTER_WARMUP_COMMANDS, { user: "user" });
