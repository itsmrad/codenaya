import { createHash } from "node:crypto";

import { z } from "zod";

/** The few requests publishing needs from Vercel's REST API, with the user's own token. */

const API = "https://api.vercel.com";
const TIMEOUT_MS = 30_000;

export type HostErrorCode =
  | "token_rejected"
  | "not_allowed"
  | "payment_needed"
  | "gone"
  | "name_taken"
  | "host_limit"
  | "host_refused"
  | "host_unreachable";

/** Only a code: Vercel's text, or fetch's, could quote the token. */
export class HostError extends Error {
  name = "HostError";
  constructor(readonly code: HostErrorCode) {
    super(code);
  }
}

const CODE_BY_STATUS: Record<number, HostErrorCode> = {
  401: "token_rejected",
  402: "payment_needed",
  403: "not_allowed",
  404: "gone",
  429: "host_limit",
};

export interface HostAccount {
  token: string;
  /** Absent for an account without a team. */
  teamId?: string;
}

interface CallOptions {
  method?: "GET" | "POST";
  query?: Record<string, string>;
  json?: unknown;
  /** A file's bytes instead of JSON. */
  file?: { data: Uint8Array<ArrayBuffer>; sha: string };
  /** What a 409 means. */
  conflict?: HostErrorCode;
}

async function call<S extends z.ZodType>(
  { token, teamId }: HostAccount,
  path: string,
  schema: S,
  { method = "GET", query, json, file, conflict = "host_refused" }: CallOptions = {},
): Promise<z.output<S>> {
  const url = new URL(path, API);
  url.search = new URLSearchParams({ ...query, ...(teamId ? { teamId } : {}) }).toString();
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(json === undefined ? {} : { "Content-Type": "application/json" }),
        ...(file ? { "Content-Type": "application/octet-stream", "x-vercel-digest": file.sha } : {}),
      },
      body: file ? file.data : json === undefined ? undefined : JSON.stringify(json),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json().catch(() => null);
  } catch {
    throw new HostError("host_unreachable");
  }
  if (!response.ok) {
    if (response.status === 409) throw new HostError(conflict);
    throw new HostError(CODE_BY_STATUS[response.status] ?? (response.status >= 500 ? "host_unreachable" : "host_refused"));
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new HostError("host_refused");
  return parsed.data;
}

const userSchema = z.object({
  user: z.object({ id: z.string(), username: z.string(), defaultTeamId: z.string().nullish() }),
});
const teamsSchema = z.object({ teams: z.array(z.object({ id: z.string(), name: z.string().nullish(), slug: z.string() })) });

/** Who a token belongs to: the teams it can publish to, the default one first. Empty for an account without teams. */
export async function readAccount(token: string) {
  const [{ user }, { teams }] = await Promise.all([
    call({ token }, "/v2/user", userSchema),
    call({ token }, "/v2/teams", teamsSchema, { query: { limit: "50" } }),
  ]);
  return {
    userId: user.id,
    username: user.username,
    teams: teams
      .map(({ id, name, slug }) => ({ id, name: name || slug }))
      .sort((a, b) => Number(b.id === user.defaultTeamId) - Number(a.id === user.defaultTeamId)),
  };
}

const projectSchema = z.object({ id: z.string(), name: z.string() });

/** Makes a project. A name the account uses already is refused, so an existing site is never written over. */
export const createHostProject = (
  account: HostAccount,
  { name, framework, installCommand }: { name: string; framework: string | null; installCommand?: string },
) =>
  call(account, "/v11/projects", projectSchema, {
    method: "POST",
    json: { name, framework, ...(installCommand ? { installCommand } : {}) },
    conflict: "name_taken",
  });

export const getHostProject = (account: HostAccount, projectId: string) =>
  call(account, `/v9/projects/${encodeURIComponent(projectId)}`, projectSchema);

export interface HostVariable {
  key: string;
  value: string;
  secret: boolean;
}

/** Sets the variables of the live site, in place of values set before. */
export async function saveVariables(account: HostAccount, projectId: string, variables: HostVariable[]) {
  if (variables.length === 0) return;
  const { failed } = await call(
    account,
    `/v10/projects/${encodeURIComponent(projectId)}/env`,
    z.object({ failed: z.array(z.unknown()).nullish() }),
    {
      method: "POST",
      query: { upsert: "true" },
      json: variables.map(({ key, value, secret }) => ({
        key, value, type: secret ? "sensitive" : "encrypted", target: ["production"],
      })),
    },
  );
  if (failed?.length) throw new HostError("host_refused");
}

export interface UploadedFile {
  file: string;
  sha: string;
  size: number;
}

export async function uploadFile(account: HostAccount, path: string, data: Uint8Array<ArrayBuffer>): Promise<UploadedFile> {
  const sha = createHash("sha1").update(data).digest("hex");
  await call(account, "/v2/files", z.unknown(), { method: "POST", file: { data, sha } });
  return { file: path, sha, size: data.byteLength };
}

const deploymentSchema = z.object({
  id: z.string(),
  readyState: z.string(),
  aliasAssigned: z.unknown().optional(),
  aliasError: z.unknown().optional(),
  inspectorUrl: z.string().nullish(),
});

export type HostDeployment = { id: string; state: "building" | "ready" | "failed"; logUrl?: string };

const toDeployment = ({ id, readyState, aliasAssigned, aliasError, inspectorUrl }: z.output<typeof deploymentSchema>): HostDeployment => ({
  id,
  state: ["ERROR", "CANCELED", "BLOCKED"].includes(readyState) || aliasError
    ? "failed"
    // Built, but the address still shows the version before.
    : readyState === "READY" && aliasAssigned ? "ready" : "building",
  ...(inspectorUrl?.startsWith("https://vercel.com/") ? { logUrl: inspectorUrl } : {}),
});

/** Starts building the uploaded files as the version visitors see. A project's first deployment has to bring its settings. */
export const deploy = async (
  account: HostAccount,
  project: { id: string; name: string },
  files: UploadedFile[],
  projectSettings?: { framework: string | null },
) =>
  toDeployment(await call(account, "/v13/deployments", deploymentSchema, {
    method: "POST",
    query: { skipAutoDetectionConfirmation: "1", forceNew: "1" },
    json: { name: project.name, project: project.id, target: "production", files, projectSettings },
  }));

export const getDeployment = async (account: HostAccount, id: string) =>
  toDeployment(await call(account, `/v13/deployments/${encodeURIComponent(id)}`, deploymentSchema));

const HOST_NAME = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/** The site's address: the owner's own domain once it works, else the free one. */
export async function siteAddress(account: HostAccount, projectId: string): Promise<string | undefined> {
  const { domains } = await call(
    account,
    `/v9/projects/${encodeURIComponent(projectId)}/domains`,
    z.object({ domains: z.array(z.object({ name: z.string(), verified: z.boolean(), redirect: z.string().nullish() })) }),
    { query: { production: "true", redirects: "false", limit: "100" } },
  );
  const usable = domains.filter(({ name, verified, redirect }) => verified && !redirect && HOST_NAME.test(name));
  const own = usable.find(({ name }) => !name.endsWith(".vercel.app"));
  const domain = own ?? usable[0];
  return domain && `https://${domain.name}`;
}
