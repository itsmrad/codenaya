import { ApiClient, ConnectionConfig, type ConnectionOpts, SandboxNotFoundError as E2bNotFoundError, Template } from "e2b";

import { TEMPLATE_RESOURCES, e2bTemplate } from "../template-recipe";
import type { Call } from "./e2b";
import { SandboxNotFoundError, SandboxUnreachableError, type TemplateBuilder } from "./types";

/** For one request; the SDK's own template calls have no limit. */
const REQUEST_TIMEOUT_MS = 30_000;

const BUILD_STATUSES = ["waiting", "building", "ready", "error"];

/** For a 200 without what we asked for, which says nothing about the template. */
const noAnswer = () => new SandboxUnreachableError("E2B's answer is incomplete");

/**
 * Builds our template with a user's key. The requests are those of the SDK's
 * `Template.buildInBackground`, one by one: it creates the template and starts the build in
 * one call, so a crash after that would leave a running build whose id we never saved.
 * Only ids and a status leave this file, never E2B's build logs or its reasons for a failure.
 */
export const templateBuilder = (connection: ConnectionOpts, call: Call): TemplateBuilder => {
  /** The data of a response, undefined when it is empty, or null for E2B's own "not found". `call` types any other failure, by its status. */
  const request = <T>(
    send: (api: ApiClient["api"], signal: AbortSignal | undefined) => Promise<{ data?: T; error?: unknown }>,
    notFound = [404],
  ): Promise<T | undefined | null> =>
    call(async () => {
      const config = new ConnectionConfig({ ...connection, requestTimeoutMs: REQUEST_TIMEOUT_MS });
      const { data, error } = await send(new ApiClient(config).api, config.getSignal());
      // Without a code of E2B's own the answer can be a proxy's, which says nothing about the template.
      if (notFound.includes((error as { code?: number } | undefined)?.code ?? 0)) throw new E2bNotFoundError("Template not found");
      // A 200 with JSON null is an empty answer too, not "not found".
      return data ?? undefined;
    }, "sandbox").catch((error: unknown) => {
      if (error instanceof SandboxNotFoundError) return null;
      throw error;
    });

  return {
    find: async (name) => {
      const found = await request((api, signal) => api.GET("/templates/aliases/{alias}", { params: { path: { alias: name } }, signal }));
      if (found === null) return null;
      if (!found?.templateID) throw noAnswer();
      const { templateID } = found;
      const template = await request((api, signal) => api.GET("/templates/{templateID}", { params: { path: { templateID } }, signal }));
      const newest = template?.builds.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return { templateId: templateID, buildId: newest?.buildID, isPublic: template?.public };
    },
    create: async (name) => {
      const created = await request((api, signal) => api.POST("/v3/templates", { body: { name, ...TEMPLATE_RESOURCES }, signal }), []);
      return { templateId: created!.templateID, buildId: created!.buildID };
    },
    start: async ({ templateId: templateID, buildId: buildID }) => {
      const body = JSON.parse(await Template.toJSON(e2bTemplate(), false));
      const path = { templateID, buildID };
      await request((api, signal) => api.POST("/v2/templates/{templateID}/builds/{buildID}", { params: { path }, body, signal }), []);
    },
    status: async ({ templateId: templateID, buildId: buildID }) => {
      const path = { templateID, buildID };
      const build = await request(
        (api, signal) => api.GET("/templates/{templateID}/builds/{buildID}/status", { params: { path }, signal }),
        // E2B answers 400 for a build it doesn't have.
        [400, 404],
      );
      if (build === null) return "missing";
      if (!build || !BUILD_STATUSES.includes(build.status)) throw noAnswer();
      return build.status;
    },
  };
};
