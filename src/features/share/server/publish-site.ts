import { nanoid } from "nanoid";

import { openProviderKey } from "@/features/ai-providers/server/sealed-key";
import { buildPathIndex } from "@/features/conversations/agent-steps";
import { isSafeProjectPath } from "@/features/conversations/inngest/tools/check-build";
import { resolveProjectEnv } from "@/features/integrations/server/env/resolve-env";
import { readTransferFiles } from "@/features/projects/server/read-transfer-files";
import { detectFramework, type Framework } from "@/features/sandbox-preview/utils/framework";
import { toScanEnv } from "@/features/security/server/scan-stored-project";
import { convex } from "@/lib/convex-client";
import { getAppError } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { MAX_FINDINGS, shareFindings, type AcceptedFindings } from "../share-findings";
import { SITE_NAME } from "../site-name";
import { failureCodeOf, HostingFailure, ReviewNeeded } from "./hosting-route";
import {
  createHostProject,
  deploy,
  getDeployment,
  getHostProject,
  type HostAccount,
  HostError,
  saveVariables,
  siteAddress,
  uploadFile,
  type UploadedFile,
} from "./vercel";

/** Files uploaded at once, so memory holds at most this many pictures. */
const PARALLEL = 6;
const DOWNLOAD_TIMEOUT_MS = 30_000;
/** Vercel's limit for an install command. */
const MAX_COMMAND_LENGTH = 256;

const HOST_FRAMEWORK: Record<Exclude<Framework, "expo">, string> = { next: "nextjs", vite: "vite", "tanstack-start": "tanstack-start" };

/** A single-page app answers every address itself; files that exist still come first. */
const SPA_CONFIG = JSON.stringify({ rewrites: [{ source: "/(.*)", destination: "/index.html" }] });

type SiteFile = { path: string } & ({ content: string } | { url: string | null });

const isText = (file: SiteFile): file is { path: string; content: string } => "content" in file;

/** The project's files without private ones and build output, as an export has them. */
async function readSiteFiles(internalKey: string, projectId: Id<"projects">): Promise<SiteFile[]> {
  const rows = await readTransferFiles({ internalKey, projectId, withFolderRepo: true }).catch((error: unknown) => {
    const code = getAppError(error)?.code;
    throw code === "LIMIT_EXCEEDED" ? new HostingFailure("too_large") : code === "CONFLICT" ? new HostingFailure("files_changing") : error;
  });
  const pathOf = buildPathIndex(rows);
  return rows.flatMap((row): SiteFile[] => {
    if (row.type !== "file") return [];
    const path = pathOf(row._id) ?? row.name;
    if (!isSafeProjectPath(path)) return [];
    return [row.storageId ? { path, url: row.storageUrl } : { path, content: row.content ?? "" }];
  });
}

/** Vercel's name for what the project is built with (null for plain HTML), or a refusal for what it couldn't run. */
export function hostFramework(files: SiteFile[]): string | null {
  const paths = files.map(({ path }) => path);
  const packageFile = files.filter(isText).find(({ path }) => path === "package.json");
  if (!packageFile) {
    if (!paths.includes("index.html")) throw new HostingFailure("nothing_to_publish");
    return null;
  }
  let pkg: { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> } | null = null;
  try {
    pkg = JSON.parse(packageFile.content);
  } catch {
    // Its paths still tell; a broken package.json then fails the build.
  }
  const framework = detectFramework(paths, pkg);
  if (!framework || framework === "expo") throw new HostingFailure("unsupported_app");
  if (framework === "tanstack-start" && !pkg?.dependencies?.nitro && !pkg?.devDependencies?.nitro) {
    throw new HostingFailure("needs_nitro");
  }
  return HOST_FRAMEWORK[framework];
}

async function bytesOf(file: SiteFile): Promise<Uint8Array<ArrayBuffer>> {
  if (isText(file)) return new TextEncoder().encode(file.content);
  try {
    if (!file.url) throw new Error("No file");
    const response = await fetch(file.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) throw new Error("Download failed");
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    throw new HostingFailure("files_unreadable");
  }
}

async function upload(account: HostAccount, files: SiteFile[]) {
  const uploaded: UploadedFile[] = [];
  for (let i = 0; i < files.length; i += PARALLEL) {
    uploaded.push(...await Promise.all(
      files.slice(i, i + PARALLEL).map(async (file) => uploadFile(account, file.path, await bytesOf(file))),
    ));
  }
  return uploaded;
}

const openAccount = async (connection: Doc<"hostingConnections">): Promise<HostAccount> => ({
  token: await openProviderKey(connection, "hostingConnections"),
  teamId: connection.teamId,
});

/**
 * Sends the project to its owner's Vercel account, which builds it and puts it
 * online. Everything that can be refused here is checked before anything leaves.
 * Until the new version is ready, visitors keep seeing the one before.
 */
export async function publishSite({ internalKey, userId, project, name, sendSecrets, accepted }: {
  internalKey: string;
  userId: string;
  project: Pick<Doc<"projects">, "_id" | "settings">;
  /** For a new site only. */
  name?: string;
  sendSecrets: boolean;
  accepted?: AcceptedFindings;
}): Promise<void> {
  const projectId = project._id;
  const caller = { internalKey, userId, projectId };
  const { connection, site } = await convex.query(api.hosting.getForServer, caller);
  if (!connection) throw new HostingFailure("not_connected");
  const isNew = !site?.hostProjectId || site.accountId !== connection.accountId;
  if (isNew && !SITE_NAME.test(name ?? "")) throw new HostingFailure("name_needed");

  const [files, env] = await Promise.all([
    readSiteFiles(internalKey, projectId),
    convex.query(api.system.getEnvVarsForSandbox, { internalKey, projectId }).then(resolveProjectEnv),
  ]);
  const framework = hostFramework(files);
  if (sendSecrets && env.failedKeys.length > 0) throw new HostingFailure("secrets_unreadable");

  const findings = await shareFindings(files, toScanEnv(env), projectId);
  const acceptedIds = new Set([...(site?.acceptedFindings ?? []), ...(accepted?.ids ?? [])]);
  if (!findings && !accepted?.tooLarge) throw new ReviewNeeded("scan_too_large", []);
  if (findings?.some(({ id }) => !acceptedIds.has(id))) throw new ReviewNeeded("secrets_found", findings);
  // What is gone from the code is asked about again if it comes back.
  const acceptedFindings = findings?.map(({ id }) => id).slice(0, MAX_FINDINGS);

  const account = await openAccount(connection);
  const attempt = { ...caller, attemptId: nanoid() };
  const { hostProjectId } = await convex.mutation(api.hosting.begin, {
    ...attempt, accountId: connection.accountId, sendsSecrets: sendSecrets,
    ...(acceptedFindings?.length ? { acceptedFindings } : {}),
  }).catch((error: unknown) => {
    throw getAppError(error)?.code === "CONFLICT" ? new HostingFailure("busy") : error;
  });

  try {
    const installCommand = project.settings?.installCommand;
    const host = hostProjectId
      ? await getHostProject(account, hostProjectId)
      : await createHostProject(account, {
          name: name!, framework,
          ...(installCommand && installCommand.length <= MAX_COMMAND_LENGTH ? { installCommand } : {}),
        });
    // Saved before the rest, so a failure below never makes a second project.
    await convex.mutation(api.hosting.advance, { ...attempt, change: { hostProjectId: host.id, hostProjectName: host.name } });

    // An empty value is the same as none, and Vercel may refuse it.
    const variables = [
      ...env.publicEntries.map((entry) => ({ ...entry, secret: false })),
      ...(sendSecrets ? env.secretEntries.map((entry) => ({ ...entry, secret: true })) : []),
    ].filter(({ value }) => value !== "");
    await saveVariables(account, host.id, variables).catch((error: unknown) => {
      throw error instanceof HostError && error.code === "host_refused" ? new HostingFailure("variables_refused") : error;
    });

    const needsSpaConfig = framework === "vite" && !files.some(({ path }) => /^vercel\.(json|jsonc|[cm]?[jt]s)$/.test(path));
    const uploaded = await upload(account, needsSpaConfig ? [...files, { path: "vercel.json", content: SPA_CONFIG }] : files);
    const { id, logUrl } = await deploy(account, host, uploaded, !isNew && site?.live ? undefined : { framework });
    // "building" even if it is done already: the next status request finds its address.
    await convex.mutation(api.hosting.advance, { ...attempt, change: { state: "building", deploymentId: id, logUrl } });
  } catch (error) {
    const code = failureCodeOf(error);
    if (code === "site_gone" && hostProjectId) await convex.mutation(api.hosting.forget, attempt);
    else await convex.mutation(api.hosting.advance, { ...attempt, change: { state: "failed", errorCode: code } });
    throw error;
  }
}

/** Asks Vercel how the build goes and records it. */
export async function refreshSite(caller: { internalKey: string; userId: string; projectId: Id<"projects"> }): Promise<void> {
  const { connection, site } = await convex.query(api.hosting.getForServer, caller);
  if (site?.state !== "building" || !site.deploymentId || !site.hostProjectId) return;
  if (!connection || connection.accountId !== site.accountId) throw new HostingFailure("not_connected");

  const account = await openAccount(connection);
  const { state, logUrl } = await getDeployment(account, site.deploymentId);
  if (state === "building") return;
  const address = state === "ready" ? await siteAddress(account, site.hostProjectId) : undefined;
  await convex.mutation(api.hosting.advance, {
    ...caller,
    attemptId: site.attemptId,
    change: address
      ? { state: "ready", logUrl, address }
      : { state: "failed", logUrl, errorCode: state === "ready" ? "no_address" : "build_failed" },
  });
}
