import { fileURLToPath } from "node:url";

import { api } from "../convex/_generated/api";
import { checkConnectors } from "../src/features/agent-machine/server/machines";
import { convex } from "../src/lib/convex-client";
import { DEV_DEPLOYMENT, convexDeployment } from "./agent-eval/guard";

/**
 * Whether Claude Code on a signed-in agent machine leaves out the mail, documents and other connectors of the
 * user's Claude account (ADR 0026). For a developer's own machine on a local server:
 *
 *   npm run check:claude-connectors -- http://localhost:3000/projects/<id>
 *
 * It asks for Claude Code's list of servers and sends no prompt. It prints numbers and never a name.
 */

const LOCAL_HOSTS = ["localhost", "127.0.0.1"];

/** The project of an address on this computer's server, or why the check won't run. */
export const readTarget = (env: Record<string, string | undefined>, address = ""): { projectId: string } | { refusal: string } => {
  const isLocal = (url: string) => LOCAL_HOSTS.includes(URL.parse(url)?.hostname ?? "");
  if (env.NODE_ENV === "production" || env.VERCEL || env.VERCEL_ENV) return { refusal: "this looks like a production or Vercel environment" };
  if (env.CONVEX_DEPLOYMENT?.startsWith("prod:")) return { refusal: "CONVEX_DEPLOYMENT names a production deployment" };
  if (convexDeployment(env) !== DEV_DEPLOYMENT && !isLocal(env.NEXT_PUBLIC_CONVEX_URL ?? "")) {
    return { refusal: "NEXT_PUBLIC_CONVEX_URL is not the development deployment" };
  }
  if (env.NEXT_PUBLIC_APP_URL && !isLocal(env.NEXT_PUBLIC_APP_URL)) return { refusal: "NEXT_PUBLIC_APP_URL is not on this computer" };
  if (env.AGENT_MACHINES !== "true") return { refusal: "AGENT_MACHINES is not on" };
  const projectId = isLocal(address) ? URL.parse(address)?.pathname.match(/^\/projects\/(\w+)/)?.[1] : undefined;
  return projectId ? { projectId } : { refusal: "give the project's address on your local server, like http://localhost:3000/projects/<id>" };
};

type Counts = NonNullable<Awaited<ReturnType<typeof checkConnectors>>>;

export const verdict = ({ letIn, keptOut }: Counts) =>
  keptOut.all > 0 ? { code: 1, text: "STOP: Claude Code reaches something that isn't ours. Chats must not use it." }
    : letIn.connectors === 0 ? { code: 2, text: "No result: this Claude account has no connector to keep out. Connect one on claude.ai and run this again." }
      : { code: 0, text: "Passed: the connectors of this Claude account stay out." };

const main = async () => {
  const target = readTarget(process.env, process.argv[2]);
  if ("refusal" in target) {
    console.error(`Not started: ${target.refusal}`);
    return 2;
  }
  const internalKey = process.env.CODENAYA_CONVEX_INTERNAL_KEY ?? "";
  const machine = (await convex.query(api.agentMachines.listDue, { internalKey, all: true })).find(({ projectId }) => projectId === target.projectId);
  console.log("Waking the machine and asking Claude Code. This takes up to a minute...");
  const counts = machine && (await checkConnectors({ internalKey, userId: machine.ownerId, projectId: machine.projectId }));
  if (!counts) {
    console.error("No result: this project has no machine that is signed in.");
    return 2;
  }
  console.log(`Found without protection: ${counts.letIn.connectors}`);
  console.log(`Found with protection: ${counts.keptOut.all}`);
  const { code, text } = verdict(counts);
  console.log(text);
  return code;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Only the kind of error: its text could hold what a command printed.
  process.exitCode = await main().catch((error: unknown) => {
    console.error(`No result: ${error instanceof Error ? error.name : "the check failed"}`);
    return 2;
  });
}
