// @vitest-environment edge-runtime
/// <reference types="vite/client" />
/**
 * The pull request path (ADR 0018) end to end: the real job, routes and Convex
 * functions against an in-memory GitHub. Nothing here talks to GitHub.
 */
import { convexTest } from "convex-test";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import schema from "../../../../convex/schema";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  send: vi.fn(),
  userId: "owner",
  hub: null as unknown as { git: object; pulls: object; repos: object; archive: (sha: string) => object },
}));
vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: mocks.userId }),
  clerkClient: async () => ({
    users: { getUserOauthAccessToken: async () => ({ data: [{ token: "gho_test" }] }) },
  }),
}));
vi.mock("@/inngest/client", () => ({
  inngest: {
    send: mocks.send,
    createFunction: (config: unknown, handler: object) => Object.assign(handler, { config }),
  },
}));
vi.mock("@/features/projects/server/github-archive", () => ({
  readRepoArchive: async (_owner: string, _repo: string, _token: string, sha: string) => mocks.hub.archive(sha),
}));
vi.mock("octokit", () => ({
  RequestError: class extends Error {
    status: number;
    response: { headers: Record<string, string> };
    constructor(message: string, status: number, options?: { headers?: Record<string, string> }) {
      super(message);
      this.status = status;
      this.response = { headers: options?.headers ?? {} };
    }
  },
  Octokit: class {
    rest = mocks.hub;
  },
}));

import { RequestError } from "octokit";
import { POST as draftPOST } from "@/app/api/github/push/draft/route";
import { POST as pushPOST } from "@/app/api/github/push/route";
import { POST as pullPOST } from "@/app/api/github/pull/route";
import { resetRateLimits } from "@/lib/rate-limit";
import { pullFromGithub } from "./pull-from-github";
import { gitBlobSha, pushToGithub } from "./push-to-github";
import { asOnFailureReceives } from "./sdk-error.test-utils";

const modules = import.meta.glob("../../../../convex/**/*.ts");
const newBackend = () => convexTest(schema, modules);
const internalKey = "test-internal-key";

type Files = Record<string, string>;
const refuse = (status: number, message: string, headers?: Record<string, string>) =>
  new (RequestError as unknown as new (m: string, s: number, o?: object) => Error)(message, status, { headers });

/** A GitHub with commits, branches and pull requests, enough to merge them. */
function fakeGithub(initial: Files) {
  const trees = new Map<string, Files>();
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const refs = new Map<string, string>();
  const pulls: {
    number: number; head: string; base: string; title: string; body: string;
    state: "open" | "closed"; merged: boolean; merge_commit_sha: string | null;
  }[] = [];
  const repository = { archived: false, permissions: { push: true } };
  let n = 0;
  // Like git, equal contents have one tree.
  const addTree = (files: Files) => {
    const sha = gitBlobSha(Buffer.from(JSON.stringify(Object.entries(files).sort())));
    trees.set(sha, files);
    return sha;
  };
  const addCommit = (tree: string, parents: string[], message: string) => {
    const sha = `c${n++}`;
    commits.set(sha, { tree, parents, message });
    return sha;
  };
  const filesAt = (sha: string) => trees.get(commits.get(sha)!.tree)!;
  const ancestors = (sha: string): string[] => [sha, ...commits.get(sha)!.parents.flatMap(ancestors)];
  const head = (branch: string) => {
    const sha = refs.get(branch);
    if (!sha) throw refuse(404, "Not Found");
    return sha;
  };
  const root = addCommit(addTree(initial), [], "Initial commit");
  refs.set("main", root);

  const git = {
    getRef: vi.fn(async ({ ref }: { ref: string }) => ({
      data: { object: { sha: head(ref.replace("heads/", "")) } },
    })),
    getCommit: vi.fn(async ({ commit_sha }: { commit_sha: string }) => ({
      data: { tree: { sha: commits.get(commit_sha)!.tree } },
    })),
    getTree: vi.fn(async ({ tree_sha }: { tree_sha: string }) => ({
      data: {
        truncated: false,
        tree: Object.entries(trees.get(tree_sha)!).map(([path, content]) => ({
          path, type: "blob", sha: gitBlobSha(Buffer.from(content)),
        })),
      },
    })),
    createBlob: vi.fn(async () => ({ data: { sha: "unused" } })),
    createTree: vi.fn(async ({ base_tree, tree }: { base_tree: string; tree: { path: string; content?: string }[] }) => {
      const files = { ...trees.get(base_tree)! };
      for (const { path, content } of tree) {
        if (content === undefined) delete files[path];
        else files[path] = content;
      }
      return { data: { sha: addTree(files) } };
    }),
    createCommit: vi.fn(async ({ tree, parents, message }: { tree: string; parents: string[]; message: string }) => ({
      data: { sha: addCommit(tree, parents, message) },
    })),
    createRef: vi.fn(async ({ ref, sha }: { ref: string; sha: string }) => {
      const branch = ref.replace("refs/heads/", "");
      if (refs.has(branch)) throw refuse(422, "Reference already exists");
      refs.set(branch, sha);
    }),
    updateRef: vi.fn(async ({ ref, sha }: { ref: string; sha: string; force?: boolean }) => {
      const branch = ref.replace("heads/", "");
      if (!ancestors(sha).includes(head(branch))) throw refuse(422, "Update is not a fast forward");
      refs.set(branch, sha);
    }),
  };
  const view = (pull: (typeof pulls)[number]) => ({
    ...pull,
    base: { ref: pull.base },
    html_url: `https://github.com/acme/app/pull/${pull.number}`,
  });
  const byNumber = (number: number) => pulls.find((pull) => pull.number === number)!;
  const pullsApi = {
    create: vi.fn(async (args: { head: string; base: string; title: string; body: string }) => {
      if (pulls.some((p) => p.state === "open" && p.head === args.head && p.base === args.base)) {
        throw refuse(422, `Validation Failed: A pull request already exists for acme:${args.head}.`);
      }
      if (ancestors(head(args.base)).includes(head(args.head))) {
        throw refuse(422, `Validation Failed: No commits between ${args.base} and ${args.head}`);
      }
      const pull = {
        number: pulls.length + 1, head: args.head, base: args.base, title: args.title, body: args.body,
        state: "open" as const, merged: false, merge_commit_sha: null,
      };
      pulls.push(pull);
      return { data: view(pull) };
    }),
    list: vi.fn(async ({ head: from, base, state }: { head: string; base?: string; state: string }) => ({
      data: pulls
        .filter((p) => (state === "all" || p.state === state) && `acme:${p.head}` === from && (!base || p.base === base))
        .map(view),
    })),
    get: vi.fn(async ({ pull_number }: { pull_number: number }) => ({ data: view(byNumber(pull_number)) })),
    update: vi.fn(async ({ pull_number, body }: { pull_number: number; body: string }) => {
      byNumber(pull_number).body = body;
    }),
  };
  const repos = {
    get: vi.fn(async () => ({ data: repository })),
    compareCommitsWithBasehead: vi.fn(async ({ basehead }: { basehead: string }) => {
      const [from, to] = basehead.split("...");
      return { data: { status: ancestors(to).includes(from) ? "ahead" : "diverged" } };
    }),
  };

  /** Someone commits on GitHub. */
  const commit = (branch: string, changes: Files) => {
    const parent = head(branch);
    refs.set(branch, addCommit(addTree({ ...filesAt(parent), ...changes }), [parent], "On GitHub"));
    return refs.get(branch)!;
  };
  /** Merges a pull request the way GitHub does, without conflicts. */
  const merge = (number: number, method: "merge" | "squash" = "merge") => {
    const pull = byNumber(number);
    const into = head(pull.base);
    const from = head(pull.head);
    const mergeBase = ancestors(from).find((sha) => ancestors(into).includes(sha))!;
    const files = { ...filesAt(into) };
    for (const path of new Set([...Object.keys(filesAt(mergeBase)), ...Object.keys(filesAt(from))])) {
      if (filesAt(from)[path] === filesAt(mergeBase)[path]) continue;
      if (path in filesAt(from)) files[path] = filesAt(from)[path];
      else delete files[path];
    }
    const parents = method === "merge" ? [into, from] : [into];
    const sha = addCommit(addTree(files), parents, `Merge #${number}`);
    refs.set(pull.base, sha);
    Object.assign(pull, { state: "closed", merged: true, merge_commit_sha: sha });
    return sha;
  };
  const close = (number: number) => Object.assign(byNumber(number), { state: "closed" });
  /** Commit messages on a branch since the start, oldest first. */
  const log = (branch: string) =>
    ancestors(head(branch)).map((sha) => commits.get(sha)!.message).reverse();
  const archive = (sha: string) => ({
    files: Object.entries(filesAt(sha)).map(([path, content]) => ({ path, content: Buffer.from(content) })),
    folders: [],
    skipped: [],
  });

  return {
    git, pulls: pullsApi, repos, archive, repository, refs, log, commit, merge, close,
    opened: pulls,
    files: (branch: string) => filesAt(head(branch)),
    head,
  };
}

let gh: ReturnType<typeof fakeGithub>;
let t: ReturnType<typeof newBackend>;
let projectId: Id<"projects">;
let conversationId: Id<"conversations">;

const setFiles = (files: Files) =>
  t.run(async (ctx) => {
    for (const row of await ctx.db.query("files").take(100)) await ctx.db.delete("files", row._id);
    for (const row of await ctx.db.query("fileContents").take(100)) await ctx.db.delete("fileContents", row._id);
    for (const [name, content] of Object.entries(files)) {
      await ctx.db.insert("files", { projectId, name, type: "file", content, updatedAt: Date.now() });
    }
  });

/** A finished agent run one second later, which left the project with `files`. */
async function addRun(prompt: string, files: Files, check: "Build verified" | "Static checks passed" = "Build verified") {
  vi.advanceTimersByTime(1000);
  const step = (id: string, tool: string, text?: string) => ({
    id, kind: "tool" as const, tool, targets: tool === "writeFiles" ? ["index.html"] : [],
    status: "done" as const, startedAt: Date.now(), ...(text ? { text } : {}),
  });
  const messageId = await t.run((ctx) =>
    ctx.db.insert("messages", {
      conversationId, projectId, role: "assistant", content: `Did: ${prompt}`, status: "completed",
      steps: [step("1", "writeFiles"), step("2", "checkBuild", check)],
    }),
  );
  await t.mutation(api.system.createProjectCheckpoint, { internalKey, projectId, messageId, label: prompt });
  await setFiles(files);
  vi.advanceTimersByTime(1000);
}

const sync = async () => (await t.run((ctx) => ctx.db.get("projects", projectId)))!.githubSync!;
const unpushed = async () =>
  (await t.withIdentity({ subject: "owner" }).query(api.githubSync.unpushedRuns, { projectId }))!.count;

/** Inngest's step memory: a finished step is not run again on a retry. */
const stepRunner = (memo = new Map<string, unknown>()) => ({
  run: async (name: string, fn: () => unknown) => {
    if (!memo.has(name)) memo.set(name, structuredClone(await fn()));
    return memo.get(name);
  },
});

type Job = (ctx: unknown) => Promise<unknown>;
const push = (data: object = {}, step = stepRunner()) =>
  (pushToGithub as unknown as Job)({ event: { data: { projectId, userId: "owner", ...data } }, step });
const send = (data: object = {}, step = stepRunner()) => push({ pullRequest: {}, ...data }, step);

const post = (route: (request: Request) => Promise<Response>, body: object = {}) =>
  route(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ projectId, ...body }) }));

beforeEach(async () => {
  vi.stubEnv("CODENAYA_CONVEX_INTERNAL_KEY", internalKey);
  // The secret check decrypts the project's env vars; there are none.
  vi.stubEnv("CODENAYA_LOCAL_KEK", Buffer.alloc(32).toString("base64"));
  vi.useFakeTimers({ toFake: ["Date"] });
  resetRateLimits();
  mocks.userId = "owner";
  mocks.send.mockReset().mockResolvedValue({ ids: ["evt_1"] });
  t = newBackend();
  mocks.query.mockReset().mockImplementation(t.query);
  mocks.mutation.mockReset().mockImplementation(t.mutation);
  gh = fakeGithub({ "index.html": "v1" });
  mocks.hub = gh;
  ({ projectId, conversationId } = await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", {
      name: "App", ownerId: "owner", updatedAt: Date.now(),
      githubSync: { repo: "acme/app", branch: "main", lastSyncedSha: gh.head("main"), lastSyncedAt: Date.now() },
    });
    const conversationId = await ctx.db.insert("conversations", { projectId, title: "Chat", updatedAt: Date.now() });
    return { projectId, conversationId };
  }));
  await setFiles({ "index.html": "v1" });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const branchOf = async () => (await sync()).pullRequest!.branch;

describe("opening and updating a pull request", () => {
  it("puts the runs on a new branch and leaves the linked branch and sync point alone", async () => {
    await addRun("Make it blue", { "index.html": "v2" });
    const before = await sync();
    const main = gh.head("main");

    await expect(send()).resolves.toMatchObject({ url: "https://github.com/acme/app/pull/1" });

    const branch = await branchOf();
    expect(branch).toMatch(/^codenaya-pr-/);
    expect(gh.head("main")).toBe(main);
    expect(gh.files(branch)).toEqual({ "index.html": "v2" });
    expect(await sync()).toEqual({
      ...before,
      pullRequest: expect.objectContaining({ number: 1, headSha: gh.head(branch), baseMoved: false }),
    });
    expect(await unpushed()).toBe(0);
    expect(gh.opened[0]).toMatchObject({ title: "Make it blue", base: "main" });
    expect(gh.opened[0].body).toContain("- Make it blue (build check passed during the run)");
    expect(gh.opened[0].body).toContain("- changed `index.html`");
    expect(gh.git.updateRef).not.toHaveBeenCalled();
  });

  it("uses the title and description the user edited", async () => {
    await addRun("Make it blue", { "index.html": "v2" });
    await send({ pullRequest: { title: "My title", body: "My words" } });
    expect(gh.opened[0]).toMatchObject({ title: "My title", body: "My words" });
  });

  it("writes the title itself when it is left empty", async () => {
    await addRun("Make it blue", { "index.html": "v2" });
    await send({ pullRequest: { title: "" } });
    expect(gh.opened[0].title).toBe("Make it blue");
  });

  it("updates the open pull request with only the new runs", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    gh.opened[0].body = "Edited on GitHub";
    await addRun("Two", { "index.html": "v2", "footer.html": "f" }, "Static checks passed");
    expect(await unpushed()).toBe(1);

    await send();

    expect(gh.opened).toHaveLength(1);
    expect(gh.log(await branchOf())).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
    expect(gh.opened[0].body).toMatch(/^Edited on GitHub\n\n<!-- sent /);
    expect(gh.opened[0].body).toContain("- Two (no passing build check)");
    expect(gh.opened[0].body).not.toContain("- One");
  });

  it("has its checks followed only when the owner switched that on, and counts the fixes sent", async () => {
    await addRun("Make it blue", { "index.html": "v2" });
    await send();
    expect(mocks.send).not.toHaveBeenCalled();

    await t.run((ctx) => ctx.db.patch("projects", projectId, { fixFailedChecks: { tries: 2 } }));
    await addRun("Fix the test", { "index.html": "v3" });
    await send({ fix: { number: 1, tries: 1 } });
    const { headSha } = (await sync()).pullRequest!;
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith({
      id: `checks-${projectId}-${headSha}`,
      name: "github/checks.watch",
      data: { projectId, userId: "owner", number: 1, headSha, tries: 1 },
    });
  });

  it("does not open another pull request for a fix whose own was closed", async () => {
    await addRun("Make it blue", { "index.html": "v2" });
    await send();
    gh.close(1);
    await addRun("Fix the test", { "index.html": "v3" });
    await expect(send({ fix: { number: 1, tries: 1 } })).rejects.toThrow(/no longer open, so the fix was not sent/);
    expect(gh.opened).toHaveLength(1);
  });

  it("refuses an ordinary push while the pull request is open", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    const main = gh.head("main");
    await addRun("Two", { "index.html": "v3" });

    await expect(push()).rejects.toThrow(/Pull request #1 is still open/);
    expect(gh.head("main")).toBe(main);
  });

  it("drafts the text without writing anything, then says one is open", async () => {
    await addRun("One", { "index.html": "v2" });

    const draft = await post(draftPOST);
    expect(await draft.json()).toEqual({
      title: "One",
      body: expect.stringContaining("- changed `index.html`"),
    });
    for (const write of [gh.git.createTree, gh.git.createRef, gh.pulls.create]) expect(write).not.toHaveBeenCalled();

    await send();
    expect(await (await post(draftPOST)).json()).toEqual({
      open: { number: 1, url: "https://github.com/acme/app/pull/1" },
    });
  });
});

describe("a retried job opens one pull request", () => {
  it("after GitHub failed between the branch and the pull request", async () => {
    await addRun("One", { "index.html": "v2" });
    const step = stepRunner();
    gh.pulls.create.mockRejectedValueOnce(refuse(502, "Server Error"));

    await expect(send({}, step)).rejects.toThrow("Server Error");
    await send({}, step);

    expect(gh.opened).toHaveLength(1);
    expect(gh.git.createRef).toHaveBeenCalledTimes(1);
    expect((await sync()).pullRequest?.number).toBe(1);
  });

  it("after the pull request was opened but not saved", async () => {
    await addRun("One", { "index.html": "v2" });
    const step = stepRunner();
    mocks.mutation.mockImplementation((ref, args) =>
      args.githubSync?.pullRequest ? Promise.reject(new Error("offline")) : t.mutation(ref, args),
    );
    await expect(send({}, step)).rejects.toThrow("offline");
    expect(gh.opened).toHaveLength(1);
    mocks.mutation.mockImplementation(t.mutation);

    await send({}, step);

    expect(gh.opened).toHaveLength(1);
    expect((await sync()).pullRequest?.number).toBe(1);
  });

  it("after an update was saved but the step was not", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    await addRun("Two", { "index.html": "v3" });
    const memo = new Map<string, unknown>();
    await send({}, stepRunner(memo));
    const body = gh.opened[0].body;
    memo.delete("open-pull-request");

    await send({}, stepRunner(memo));

    expect(gh.opened).toHaveLength(1);
    expect(gh.opened[0].body).toBe(body);
    expect(gh.log(await branchOf())).toHaveLength(3);
  });
});

describe("another job in between", () => {
  /** A pull request job that stopped with its branch made, waiting for its retry. */
  async function waiting() {
    await addRun("One", { "index.html": "v2" });
    const step = stepRunner();
    gh.pulls.create.mockRejectedValueOnce(refuse(502, "Server Error"));
    await expect(send({}, step)).rejects.toThrow("Server Error");
    vi.advanceTimersByTime(1000);
    return () => send({}, step);
  }
  const syncedMeanwhile = { name: "NonRetriableError", message: "[for user] The project was synced meanwhile. Try again." };

  it("that opened a pull request stops the retry, so there is one", async () => {
    const retry = await waiting();
    await send();
    const saved = await sync();

    await expect(retry()).rejects.toMatchObject(syncedMeanwhile);

    expect(gh.opened).toHaveLength(1);
    expect(await sync()).toEqual(saved);
  });

  it("that pushed stops the retry, which would restore the old sync point", async () => {
    const retry = await waiting();
    await push();
    const saved = await sync();
    expect(saved).toEqual({
      repo: "acme/app", branch: "main", lastSyncedSha: gh.head("main"), lastSyncedAt: expect.any(Number),
    });

    await expect(retry()).rejects.toMatchObject(syncedMeanwhile);

    expect(gh.opened).toHaveLength(0);
    expect(await sync()).toEqual(saved);
  });

  it("that updated the same pull request stops the retry of an update", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    await addRun("Two", { "index.html": "v3" });
    const step = stepRunner();
    gh.git.updateRef.mockRejectedValueOnce(refuse(502, "Server Error"));
    await expect(send({}, step)).rejects.toThrow("Server Error");
    await send();
    const saved = await sync();

    await expect(send({}, step)).rejects.toMatchObject(syncedMeanwhile);
    expect(await sync()).toEqual(saved);
  });

  it("that only looked at the draft does not stop it", async () => {
    const retry = await waiting();
    expect((await post(draftPOST)).status).toBe(200);

    await retry();

    expect(gh.opened).toHaveLength(1);
    expect((await sync()).pullRequest?.number).toBe(1);
  });

  it("says so when the pull request is open but can't be recorded any more", async () => {
    await addRun("One", { "index.html": "v2" });
    const create = gh.pulls.create.getMockImplementation()!;
    const pulled = { repo: "acme/app", branch: "main", lastSyncedSha: "pulled", lastSyncedAt: 1 };
    gh.pulls.create.mockImplementationOnce(async (args) => {
      await t.mutation(api.system.setGithubSync, { internalKey, projectId, githubSync: pulled });
      return create(args);
    });

    await expect(send()).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringMatching(/^\[for user\] Pull request #1 was opened, but the project was synced meanwhile.*pull\/1/),
    });
    expect(await sync()).toEqual(pulled);
  });

  it.each([["the draft", draftPOST], ["a pull", pullPOST]])(
    "is not overwritten by what %s learned about an older pull request",
    async (_, route) => {
      await addRun("One", { "index.html": "v2" });
      await send();
      const merged = gh.merge(1);
      const newer = { repo: "acme/app", branch: "main", lastSyncedSha: merged, lastSyncedAt: Date.now() + 5 };
      const get = gh.pulls.get.getMockImplementation()!;
      gh.pulls.get.mockImplementationOnce(async (args) => {
        await t.mutation(api.system.setGithubSync, { internalKey, projectId, githubSync: newer });
        return get(args);
      });

      await post(route);

      expect(await sync()).toEqual(newer);
    },
  );
});

describe("a job that ended after opening the pull request, before saving it", () => {
  beforeEach(async () => {
    await addRun("One", { "index.html": "v2" });
    const create = gh.pulls.create.getMockImplementation()!;
    gh.pulls.create.mockImplementationOnce(async (args) => {
      await create(args);
      throw new Error("The server went away");
    });
    await expect(send()).rejects.toThrow("The server went away");
    expect(gh.opened).toHaveLength(1);
    vi.advanceTimersByTime(1000);
  });

  it("has its pull request updated by the next one, not duplicated", async () => {
    expect(await (await post(draftPOST)).json()).toEqual({
      open: { number: 1, url: "https://github.com/acme/app/pull/1" },
    });
    await addRun("Two", { "index.html": "v3" });

    await send();

    expect(gh.opened).toHaveLength(1);
    expect(gh.log(await branchOf())).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
  });

  it("does not let an ordinary push put the changes on the branch", async () => {
    await expect(push()).rejects.toThrow(/Pull request #1 is still open/);
  });

  it("has a merge of it noticed", async () => {
    const merged = gh.merge(1);
    expect(await (await post(pullPOST)).json()).toEqual({ upToDate: true });
    expect(await sync()).toEqual({
      repo: "acme/app", branch: "main", lastSyncedSha: merged, lastSyncedAt: expect.any(Number),
    });
  });
});

describe("what the sync state means afterwards", () => {
  async function opened() {
    await addRun("One", { "index.html": "v2" });
    await send();
    return branchOf();
  }

  it.each(["merge", "squash"] as const)("after a %s, the next push adds only what is new", async (method) => {
    await opened();
    const merged = gh.merge(1, method);
    await addRun("Two", { "index.html": "v3" });
    const before = gh.log("main");

    await expect(push()).resolves.toMatchObject({ branch: "main", commits: 1 });

    expect(gh.log("main")).toEqual([...before, "Two\n\nDid: Two"]);
    expect(gh.files("main")).toEqual({ "index.html": "v3" });
    expect(await sync()).toEqual({
      repo: "acme/app", branch: "main", lastSyncedSha: gh.head("main"), lastSyncedAt: expect.any(Number),
    });
    expect(gh.head("main")).not.toBe(merged);
  });

  it("after a merge with nothing new, a push and a pull have nothing to do", async () => {
    await opened();
    const merged = gh.merge(1, "squash");

    expect(await (await post(pullPOST)).json()).toEqual({ upToDate: true });
    expect(await sync()).toMatchObject({ lastSyncedSha: merged });
    await expect(push()).resolves.toMatchObject({ commits: 0 });
    expect(gh.head("main")).toBe(merged);
  });

  it("after a merge into a branch that had moved, others' changes are neither lost nor reverted", async () => {
    await opened();
    gh.commit("main", { "theirs.md": "kept" });
    gh.merge(1);
    const main = gh.head("main");
    await addRun("Two", { "index.html": "v3" });

    await expect(push()).resolves.toMatchObject({ branch: "codenaya-sync", commits: 1 });

    expect(gh.head("main")).toBe(main);
    // Built on what we sent, so merging it keeps their file.
    expect(gh.log("codenaya-sync")).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
  });

  it("after such a merge, a pull brings both without calling it a conflict", async () => {
    await opened();
    gh.commit("main", { "theirs.md": "kept" });
    gh.merge(1);

    const res = await post(pullPOST);

    expect(res.status).toBe(200);
    const { data } = mocks.send.mock.calls[0][0];
    await (pullFromGithub as unknown as Job)({ event: { data }, step: stepRunner() });
    expect(await sync()).toEqual({
      repo: "acme/app", branch: "main", lastSyncedSha: gh.head("main"), lastSyncedAt: expect.any(Number),
    });
    await expect(push()).resolves.toMatchObject({ branch: "main", commits: 0 });
  });

  it("after commits a reviewer added were merged, they survive the next push", async () => {
    const branch = await opened();
    gh.commit(branch, { "review.md": "nit" });
    gh.merge(1);
    const main = gh.head("main");
    await addRun("Two", { "index.html": "v3" });

    await expect(push()).resolves.toMatchObject({ branch: "codenaya-sync" });
    expect(gh.head("main")).toBe(main);
  });

  it("after closing without merging, the next push sends the changes once", async () => {
    await opened();
    gh.close(1);
    await addRun("Two", { "index.html": "v3" });

    await expect(push()).resolves.toMatchObject({ branch: "main", commits: 2 });

    expect(gh.log("main")).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
    expect((await sync()).pullRequest).toBeUndefined();
  });

  it("after closing without merging, a new pull request holds the changes again", async () => {
    await opened();
    gh.close(1);
    vi.advanceTimersByTime(1000);

    await send();

    expect(gh.opened).toHaveLength(2);
    expect(gh.files(await branchOf())).toEqual({ "index.html": "v2" });
  });

  it("while open, a pull of a moved branch warns that the changes are not on it", async () => {
    await opened();
    gh.commit("main", { "theirs.md": "x" });

    const res = await post(pullPOST);

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ unmerged: true });
  });

  it("carries work already on codenaya-sync, and returns to it when closed", async () => {
    gh.commit("main", { "theirs.md": "x" });
    await addRun("One", { "index.html": "v2" });
    await push();
    const diverged = await sync();
    await addRun("Two", { "index.html": "v3" });

    await send();

    expect(gh.log(await branchOf())).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
    expect(gh.opened[0].body).toContain("commits already on codenaya-sync");
    expect((await sync()).pullRequest?.baseMoved).toBe(true);

    gh.close(1);
    await push();
    expect(gh.log("codenaya-sync")).toEqual(["Initial commit", "One\n\nDid: One", "Two\n\nDid: Two"]);
    expect(await sync()).toMatchObject({ lastSyncedSha: diverged.lastSyncedSha, syncBranchSha: gh.head("codenaya-sync") });
  });
});

describe("refusals say what to do", () => {
  beforeEach(() => addRun("One", { "index.html": "v2" }));

  const nothingWritten = () => {
    expect(gh.refs.size).toBe(1);
    expect(gh.opened).toHaveLength(0);
  };

  it.each([
    ["the account cannot write", () => { gh.repository.permissions.push = false; }, /can't write to acme\/app/],
    ["the repository is archived", () => { gh.repository.archived = true; }, /is archived/],
    ["the repository is gone", () => { gh.repos.get.mockRejectedValue(refuse(404, "Not Found")); }, /wasn't found on GitHub/],
    ["the base branch is gone", () => { gh.refs.delete("main"); gh.refs.set("other", "c1"); }, /main branch no longer exists/],
    [
      "the token may not create branches",
      () => { gh.git.createRef.mockRejectedValue(refuse(403, "Resource not accessible by integration")); },
      /didn't allow this on acme\/app/,
    ],
    [
      "the token may not open pull requests",
      () => { gh.pulls.create.mockRejectedValue(refuse(403, "Resource not accessible by integration")); },
      /didn't allow this on acme\/app/,
    ],
    [
      "an organisation blocks the app",
      () => { gh.repos.get.mockRejectedValue(refuse(403, "the `acme` organization has enabled OAuth App access restrictions")); },
      /restricts third-party apps/,
    ],
    ["the sign-in expired", () => { gh.repos.get.mockRejectedValue(refuse(401, "Bad credentials")); }, /Reconnect GitHub/],
    [
      "the branch name is taken",
      () => { gh.git.createRef.mockRejectedValue(refuse(422, "Reference already exists")); },
      /branch name codenaya-pr-\w+ is already taken/,
    ],
    [
      "GitHub refuses the pull request for another reason",
      () => { gh.pulls.create.mockRejectedValue(refuse(422, "Validation Failed: base is not allowed")); },
      /GitHub refused these changes on acme\/app\. Check/,
    ],
  ])("when %s", async (_, arrange, message) => {
    arrange();
    await expect(send()).rejects.toMatchObject({
      name: "NonRetriableError",
      message: expect.stringMatching(new RegExp(`^\\[for user\\][\\s\\S]*${message.source}`)),
    });
    expect(gh.opened).toHaveLength(0);
    expect((await sync()).pullRequest).toBeUndefined();
  });

  it("when there is nothing to send, in the job and before the user types anything", async () => {
    await setFiles({ "index.html": "v1" });

    await expect(send()).rejects.toThrow("Nothing to send: main already has these files.");
    const res = await post(draftPOST);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/Nothing to send/);
    nothingWritten();
  });

  it("when an update has nothing new", async () => {
    await send();
    await expect(send()).rejects.toThrow("Nothing to send: Pull request #1 already has these files.");
  });

  it("when a pull request from codenaya-sync already exists", async () => {
    gh.commit("main", { "theirs.md": "x" });
    await push();
    await gh.pulls.create({ head: "codenaya-sync", base: "main", title: "By hand", body: "" });

    await expect(send()).rejects.toThrow(/already exists: https:\/\/github\.com\/acme\/app\/pull\/1/);
    expect(gh.opened).toHaveLength(1);
  });

  it("when someone committed on the pull request's branch", async () => {
    await send();
    const branch = await branchOf();
    const theirs = gh.commit(branch, { "review.md": "nit" });
    await addRun("Two", { "index.html": "v3" });

    await expect(send()).rejects.toThrow(/has commits made on GitHub/);
    expect(gh.head(branch)).toBe(theirs);
  });

  it("but retries when GitHub does not know the new commit yet", async () => {
    const step = stepRunner();
    gh.git.createRef.mockRejectedValueOnce(refuse(422, "Object does not exist"));

    await expect(send({}, step)).rejects.toMatchObject({ name: "Error", message: "Object does not exist" });
    await send({}, step);

    expect(gh.opened).toHaveLength(1);
  });

  it("but leaves a rate limit to be retried", async () => {
    gh.repos.get.mockRejectedValue(refuse(403, "API rate limit exceeded", { "x-ratelimit-remaining": "0" }));
    await expect(send()).rejects.toMatchObject({ name: "Error", message: "API rate limit exceeded" });
  });
});

describe("an ordinary push GitHub refuses", () => {
  beforeEach(() => addRun("One", { "index.html": "v2" }));

  it.each([
    ["the sign-in expired", 401, "Bad credentials", /Reconnect GitHub/],
    ["the account lost access", 404, "Not Found", /acme\/app wasn't found on GitHub.*lost access/],
    ["the repository is archived", 403, "Repository was archived so is read-only.", /acme\/app is archived/],
  ])("tells the user when %s", async (_, status, raw, message) => {
    gh.git.createTree.mockRejectedValue(refuse(status, raw));

    const error = await push().then(
      () => { throw new Error("Expected a failure"); },
      (failure: Error) => failure,
    );

    expect(error).toMatchObject({
      name: "NonRetriableError",
      message: expect.stringMatching(new RegExp(`^\\[for user\\] .*${message.source}`)),
    });
    expect(error.message).not.toContain(raw);
  });

  it.each([
    ["a branch that moved meanwhile", 422, "Update is not a fast forward"],
    ["an outage", 502, "Server Error"],
  ])("but leaves %s to be retried", async (_, status, raw) => {
    gh.git.updateRef.mockRejectedValueOnce(refuse(status, raw));
    await expect(push()).rejects.toMatchObject({ name: "Error", message: raw });
    await expect(push()).resolves.toMatchObject({ branch: "main" });
  });
});

describe("the secret check", () => {
  const key = `ghp_${"aB3dE6gH9jK2mN5pQ8sT1vW4"}`;

  it("stops the job before anything reaches a branch, unless the user chose to continue", async () => {
    await addRun("One", { "index.html": `const key = "${key}";` });

    await expect(send()).rejects.toThrow(/possible secrets/);
    expect(gh.refs.size).toBe(1);
    await send({ acknowledged: true });
    expect(gh.opened).toHaveLength(1);
  });

  it("leaves a prompt holding one out of the description, so an update still goes", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    await addRun(`Use ${key}`, { "index.html": "v3" });

    await send();

    expect(gh.opened[0].body).toContain("Prompt left out");
    expect(gh.opened[0].body).not.toContain(key);
  });

  const nothingStored = () => {
    for (const write of [gh.git.createBlob, gh.git.createTree, gh.git.createCommit]) {
      expect(write).not.toHaveBeenCalled();
    }
  };

  it("stores nothing on GitHub when a file or its name holds one", async () => {
    await addRun("One", { "index.html": `const key = "${key}";` });
    await expect(send()).rejects.toThrow(/possible secrets/);
    nothingStored();

    await setFiles({ [`${key}.txt`]: "v2" });
    await expect(send()).rejects.toThrow(/possible secrets/);
    nothingStored();
  });

  it.each([{ title: `Use ${key}` }, { body: `token ${key}` }])(
    "stores nothing on GitHub when the user's own text holds one: %o",
    async (pullRequest) => {
      await addRun("One", { "index.html": "v2" });
      await expect(send({ pullRequest, acknowledged: true })).rejects.toThrow(/title or description/);
      nothingStored();
    },
  );

  it("keeps one in a prompt or summary out of every commit message", async () => {
    await addRun(`Use ${key}`, { "index.html": "v2" });
    await send();
    expect(gh.log(await branchOf()).join("\n")).toContain("Prompt left out");
    expect(gh.log(await branchOf()).join("\n")).not.toContain(key);

    gh.close(1);
    await push();
    expect(gh.log("main")).toHaveLength(2);
    expect(gh.log("main").join("\n")).not.toContain(key);
  });

  it("never lets one into the title or description", async () => {
    await addRun("One", { "index.html": "v2" });
    await expect(send({ pullRequest: { body: `token ${key}` }, acknowledged: true })).rejects.toThrow(
      /title or description/,
    );
    expect(gh.refs.size).toBe(1);
  });
});

describe("POST /api/github/push", () => {
  it("answers 429 past the per-user rate limit without starting a job", async () => {
    for (let i = 0; i < 10; i++) expect((await post(pushPOST)).status).toBe(200);

    const res = await post(pushPOST);

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(mocks.send).toHaveBeenCalledTimes(10);
  });

  const key = `ghp_${"aB3dE6gH9jK2mN5pQ8sT1vW4"}`;
  it.each([{ title: `Use ${key}` }, { body: `token ${key}` }])(
    "refuses a title or description holding a key before any event holds it: %o",
    async (pullRequest) => {
      const res = await post(pushPOST, { pullRequest, acknowledged: true });
      const reply = await res.text();

      expect(res.status).toBe(422);
      expect(reply).toContain("title or description contains what looks like a secret");
      expect(reply).not.toContain(key);
      expect(mocks.send).not.toHaveBeenCalled();
    },
  );

  it("accepts a description about MCP that lists long file paths", async () => {
    const body = "Add an MCP server\n\n- added `src/features/integrations/server-v2.ts`";
    expect((await post(pushPOST, { pullRequest: { body } })).status).toBe(200);
  });
});

describe("POST /api/github/pull", () => {
  it("says so when the project is over the file limit", async () => {
    gh.commit("main", { "theirs.md": "x" });
    mocks.query.mockImplementation(async (ref, args) => {
      if (getFunctionName(ref).startsWith("files:getTransferFiles")) {
        throw new ConvexError({ code: "LIMIT_EXCEEDED", message: "This project has too many files." });
      }
      return t.query(ref, args);
    });

    const res = await post(pullPOST);

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This project has too many files." });
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("another user", () => {
  it("is refused by both routes and by the job", async () => {
    await addRun("One", { "index.html": "v2" });
    mocks.userId = "mallory";

    expect((await post(draftPOST)).status).toBe(404);
    expect((await post(pushPOST, { pullRequest: {} })).status).toBe(404);
    expect(mocks.send).not.toHaveBeenCalled();
    await expect(send({ userId: "mallory" })).rejects.toThrow("Project not found");
    expect(gh.git.getRef).not.toHaveBeenCalled();
  });

  it("cannot be impersonated by the route's own event", async () => {
    await post(pushPOST, { pullRequest: { title: " T " }, acknowledged: true, userId: "mallory" });
    expect(mocks.send).toHaveBeenCalledWith({
      name: "github/sync.push",
      data: { projectId, userId: "owner", pullRequest: { title: "T" }, acknowledged: true },
    });
  });
});

describe("a failed pull request job", () => {
  it("stores its readable reason", async () => {
    await setFiles({ "index.html": "v1" });
    const error = await send().then(
      () => { throw new Error("Expected a failure"); },
      (failure: Error) => failure,
    );
    mocks.mutation.mockClear();

    await (pushToGithub as unknown as { config: { onFailure: (ctx: unknown) => Promise<void> } }).config.onFailure({
      event: { data: { event: { data: { projectId } } } },
      error: asOnFailureReceives(error, { fromStep: true }),
      step: { run: (_name: string, fn: () => unknown) => fn() },
    });

    expect(mocks.mutation.mock.calls.at(-1)?.[1]).toMatchObject({
      status: "failed",
      error: "Nothing to send: main already has these files.",
    });
  });
});

describe("POST /api/github/push/draft", () => {
  it("answers with the readable reason and no mark", async () => {
    await setFiles({ "index.html": "v1" });

    const res = await post(draftPOST);
    const { error } = await res.json();

    expect(res.status).toBe(409);
    expect(error).toBe("Nothing to send: main already has these files.");
    expect(error).not.toContain("[for user]");
  });
});

describe("after the second repository was removed", () => {
  /** Two runs while octocat/api was in the folder "api", so the second's checkpoint holds it. Then its removal. */
  async function runsAndRemoval() {
    const folderId = await t.run((ctx) =>
      ctx.db.insert("files", { projectId, name: "api", type: "folder", updatedAt: Date.now() }));
    await t.run(async (ctx) => {
      await ctx.db.insert("files", { projectId, parentId: folderId, name: "server.ts", type: "file", content: "private", updatedAt: Date.now() });
      await ctx.db.patch("projects", projectId, {
        folderRepo: { folderId, path: "api", ready: true, sync: { repo: "octocat/api", branch: "main", lastSyncedSha: "a0", lastSyncedAt: 1 } },
      });
    });
    for (const prompt of ["Two", "Three"]) {
      vi.advanceTimersByTime(1000);
      const messageId = await t.run((ctx) =>
        ctx.db.insert("messages", { conversationId, projectId, role: "assistant", content: `Did: ${prompt}`, status: "completed" }));
      await t.mutation(api.system.createProjectCheckpoint, { internalKey, projectId, messageId, label: prompt });
      await t.run(async (ctx) => {
        await ctx.db.insert("files", { projectId, name: `${prompt}.md`, type: "file", content: prompt, updatedAt: Date.now() });
      });
    }
    await t.withIdentity({ subject: "owner" }).mutation(api.folderRepo.remove, { projectId });
    vi.advanceTimersByTime(1000);
  }
  const pathsSent = () => gh.git.createTree.mock.calls.flatMap(([{ tree }]) => tree.map(({ path }) => path));

  it("a push sends none of its files, not even in an earlier commit", async () => {
    await runsAndRemoval();
    await push();
    expect(pathsSent()).toEqual(expect.arrayContaining(["Two.md", "Three.md"]));
    expect(pathsSent()).not.toContain("api/server.ts");
  });

  it("nor does one after a pull request that was open meanwhile is merged", async () => {
    await addRun("One", { "index.html": "v2" });
    await send();
    await runsAndRemoval();
    gh.merge(1);
    await push();
    expect(pathsSent()).toEqual(expect.arrayContaining(["Two.md", "Three.md"]));
    expect(pathsSent()).not.toContain("api/server.ts");
  });
});
