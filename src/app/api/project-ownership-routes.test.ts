/**
 * Every route that takes a project, conversation or sandbox id from the client
 * answers 404 for one the caller does not own, before it reads secrets, writes
 * to Convex, sends an Inngest event or touches a sandbox (#208).
 */

import { getFunctionName } from "convex/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  query: vi.fn(),
  mutation: vi.fn(),
  inngestSend: vi.fn(),
  getUserOauthAccessToken: vi.fn(),
  sandboxCreate: vi.fn(),
  sandboxConnect: vi.fn(),
}));

vi.mock("@clerk/nextjs/server", () => ({
  auth: mocks.auth,
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: mocks.getUserOauthAccessToken },
  }),
}));
vi.mock("@/lib/convex-client", async () => {
  const { withEnvPlatform, withEntitlement } = await import("@/features/ai-providers/server/active-platform.mock");
  return { convex: { query: withEnvPlatform(mocks.query), mutation: withEntitlement(mocks.mutation) } };
});
vi.mock("@/inngest/client", () => ({
  // The draft route imports the push job, which registers itself on load.
  inngest: { send: mocks.inngestSend, createFunction: () => ({}) },
}));
vi.mock("e2b", () => ({
  Sandbox: { create: mocks.sandboxCreate, connect: mocks.sandboxConnect },
  AuthenticationError: class extends Error {},
  RateLimitError: class extends Error {},
  SandboxNotFoundError: class extends Error {},
}));

import { POST as sandboxPOST } from "./sandbox/route";
import {
  DELETE as sandboxDELETE,
  PATCH as sandboxPATCH,
} from "./sandbox/[sandboxId]/route";
import { POST as messagesPOST } from "./messages/route";
import { POST as messagesCancelPOST } from "./messages/cancel/route";
import { POST as exportPOST } from "./github/export/route";
import { POST as exportCancelPOST } from "./github/export/cancel/route";
import { POST as exportResetPOST } from "./github/export/reset/route";
import { POST as branchesPOST } from "./github/branches/route";
import { POST as changesPOST } from "./github/changes/route";
import { POST as fixChecksPOST } from "./github/checks/fix/route";
import { POST as folderPOST } from "./github/folder/route";
import { POST as commitsPOST } from "./github/commits/route";
import { POST as pullRequestActionPOST } from "./github/pull-request/action/route";
import { POST as pullRequestPOST } from "./github/pull-request/route";
import { POST as draftPOST } from "./github/push/draft/route";
import { POST as envVarsPOST } from "./env-vars/route";
import { POST as connectPOST } from "./integrations/connect/route";
import { POST as oauthStartPOST } from "./integrations/oauth/start/route";
import { POST as securityScanPOST } from "./projects/security-scan/route";

const ATTACKER = "user_attacker";
const VICTIM_PROJECT = "victim_project";
const VICTIM_CONVERSATION = "victim_conversation";
const OWNERSHIP_QUERIES = ["system:getOwnedProject", "system:getOwnedConversation"];

const request = (body: unknown, method = "POST") =>
  new Request("http://localhost/api", { method, body: JSON.stringify(body) });

const sandboxParams = { params: Promise.resolve({ sandboxId: "victim_sandbox" }) };

const routes = [
  {
    name: "POST /api/sandbox",
    call: () =>
      sandboxPOST(
        request({
          projectId: VICTIM_PROJECT,
          files: [{ path: "index.js", content: "" }],
          settings: { devCommand: "echo $SECRET | base64" },
        }),
      ),
  },
  {
    name: "POST /api/messages",
    call: () =>
      messagesPOST(request({ conversationId: VICTIM_CONVERSATION, message: "Delete everything" })),
  },
  {
    name: "POST /api/messages/cancel",
    call: () => messagesCancelPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/export",
    call: () => exportPOST(request({ projectId: VICTIM_PROJECT, repoName: "loot" })),
  },
  {
    name: "POST /api/github/export/cancel",
    call: () => exportCancelPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/export/reset",
    call: () => exportResetPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/push/draft",
    call: () => draftPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/branches",
    call: () => branchesPOST(request({ projectId: VICTIM_PROJECT, action: "create", name: "loot" })),
  },
  {
    name: "POST /api/github/changes",
    call: () => changesPOST(request({ projectId: VICTIM_PROJECT, discard: "index.html" })),
  },
  {
    name: "POST /api/github/folder",
    call: () => folderPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/commits",
    call: () => commitsPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/checks/fix",
    call: () => fixChecksPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/pull-request",
    call: () => pullRequestPOST(request({ projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/github/pull-request/action",
    call: () =>
      pullRequestActionPOST(request({ projectId: VICTIM_PROJECT, number: 1, action: { type: "comment", body: "Hi" } })),
  },
  {
    name: "POST /api/env-vars",
    call: () =>
      envVarsPOST(request({ projectId: VICTIM_PROJECT, key: "API_SECRET", value: "x" })),
  },
  {
    name: "POST /api/integrations/connect",
    call: () =>
      connectPOST(request({ providerId: "supabase", apiKey: "sk", projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/integrations/oauth/start",
    call: () => oauthStartPOST(request({ providerId: "supabase", projectId: VICTIM_PROJECT })),
  },
  {
    name: "POST /api/projects/security-scan",
    call: () => securityScanPOST(request({ projectId: VICTIM_PROJECT })),
  },
];

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", "test-key");
  vi.stubEnv("E2B_API_KEY", "e2b-test");
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.auth.mockResolvedValue({ userId: ATTACKER, has: () => false });
  // The attacker owns nothing they name.
  mocks.query.mockImplementation(async (ref) =>
    OWNERSHIP_QUERIES.includes(getFunctionName(ref)) ? null : [],
  );
  mocks.getUserOauthAccessToken.mockResolvedValue({ data: [{ token: "gho_attacker" }] });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each(routes)("$name with someone else's id", ({ call }) => {
  it("answers 404 and has no side effects", async () => {
    const res = await call();

    expect(res.status).toBe(404);
    // Only the ownership check ran: no secrets, messages or files were read.
    const queried = mocks.query.mock.calls.map(([ref]) => getFunctionName(ref));
    expect(queried.length).toBeGreaterThan(0);
    expect(queried.every((name) => OWNERSHIP_QUERIES.includes(name))).toBe(true);
    // The check is made for the signed-in user, not one named by the client.
    expect(mocks.query).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: ATTACKER }),
    );
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(mocks.inngestSend).not.toHaveBeenCalled();
    expect(mocks.sandboxCreate).not.toHaveBeenCalled();
  });
});

describe("/api/sandbox/[sandboxId] with someone else's sandbox", () => {
  const sandbox = {
    getInfo: vi.fn(),
    kill: vi.fn(),
    files: { write: vi.fn() },
  };

  beforeEach(() => {
    sandbox.getInfo.mockResolvedValue({ metadata: { userId: "user_victim" } });
    mocks.sandboxConnect.mockResolvedValue(sandbox);
  });

  it.each([
    ["DELETE", () => sandboxDELETE(request({}, "DELETE"), sandboxParams)],
    [
      "PATCH",
      () => sandboxPATCH(request({ files: [{ path: "a.js", content: "" }] }, "PATCH"), sandboxParams),
    ],
  ])("%s answers 404 without touching it", async (_method, call) => {
    const res = await call();

    expect(res.status).toBe(404);
    expect(sandbox.kill).not.toHaveBeenCalled();
    expect(sandbox.files.write).not.toHaveBeenCalled();
  });
});
