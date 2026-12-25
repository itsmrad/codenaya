import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "sk-user-secret-key-1234";
const mocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn(), upload: vi.fn(), openKey: vi.fn(), fetch: vi.fn() }));

vi.mock("@/lib/convex-client", () => ({ convex: { query: mocks.query, mutation: mocks.mutation } }));
vi.mock("@/lib/upload-blob", () => ({ uploadBlob: mocks.upload }));
vi.mock("@/features/ai-providers/server/sealed-key", () => ({ openProviderKey: mocks.openKey }));

import type { Id } from "../../../../../convex/_generated/dataModel";
import { createCreateImageTool } from "./create-image";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const picture = (bytes: Buffer = PNG) => Response.json({ data: [{ b64_json: bytes.toString("base64") }] });
const HERO = { path: "public/images/hero.png", prompt: "A red kite over hills", shape: "landscape" };

/** What each step returned: all that Inngest stores. */
let stored: unknown[];
let claim: Record<string, unknown>;
const tool = createCreateImageTool({
  projectId: "p1" as Id<"projects">, messageId: "m1" as Id<"messages">, internalKey: "ik", limit: 3,
});
const step = { run: async (_id: string, fn: () => unknown) => {
  const result = await fn();
  stored.push(result);
  return result;
} };
const run = (input: Record<string, unknown> = HERO) => tool.handler(input as never, { step } as never);
const called = (name: string) =>
  mocks.mutation.mock.calls.filter(([ref]) => getFunctionName(ref) === name).map(([, args]) => args);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", mocks.fetch);
  stored = [];
  claim = { refused: null, key: { _id: "k1", provider: "openai" }, left: 2 };
  mocks.query.mockResolvedValue([
    { _id: "public", name: "public", type: "folder" },
    { _id: "logo", name: "logo.png", type: "file", parentId: "public" },
    { _id: "safe", name: "safe", type: "folder", locked: true },
  ]);
  mocks.mutation.mockImplementation(async (ref) => {
    const name = getFunctionName(ref);
    return name === "aiProviders:claimImage" ? claim : name === "system:createFolder" ? "images" : null;
  });
  mocks.upload.mockResolvedValue("blob1");
  mocks.openKey.mockResolvedValue(SECRET);
  mocks.fetch.mockImplementation(async () => picture());
});

describe("createImage", () => {
  it("asks OpenAI once, saves the bytes and never stores the key", async () => {
    expect(await run()).toBe("Created public/images/hero.png (landscape). 2 more picture(s) allowed in this run.");

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/images/generations");
    expect(init.headers.Authorization).toBe(`Bearer ${SECRET}`);
    expect(JSON.parse(init.body)).toEqual({
      model: "gpt-image-2.6-flare", prompt: HERO.prompt, n: 1, quality: "medium", output_format: "png", size: "1536x1024",
    });
    expect(mocks.upload).toHaveBeenCalledWith("ik", PNG);
    expect(called("system:createBinaryFile")).toEqual([
      { internalKey: "ik", projectId: "p1", messageId: "m1", name: "hero.png", storageId: "blob1", parentId: "images" },
    ]);
    expect(JSON.stringify(stored)).not.toContain(SECRET);
  });

  it("asks OpenRouter for a ratio, in the file's format", async () => {
    claim.key = { _id: "k1", provider: "openrouter" };
    await run({ ...HERO, path: "hero.jpg", shape: "portrait" });

    const [url, init] = mocks.fetch.mock.calls[0];
    expect(url).toBe("https://openrouter.ai/api/v1/images/generations");
    expect(JSON.parse(init.body)).toEqual({
      model: "openai/gpt-image-2.6-flare", prompt: HERO.prompt, n: 1, quality: "medium", output_format: "jpeg", aspect_ratio: "2:3",
    });
  });

  it.each([
    ["an existing file", { path: "public/logo.png" }, "already exists. Pick another name."],
    ["a locked folder", { path: "safe/a.png" }, "locked by the user"],
    ["a folder that is a file", { path: "public/logo.png/a.png" }, "is a file, not a folder"],
    ["a path outside the project", { path: "../a.png" }, "Invalid path"],
    ["another file type", { path: "public/a.svg" }, "must end in .png, .jpg or .webp"],
    ["no prompt", { prompt: " " }, "Describe the picture"],
  ])("refuses %s before anything is counted or paid", async (_, change, message) => {
    expect(await run({ ...HERO, ...change })).toMatch(new RegExp(`^Error: .*${message}`));
    expect(mocks.mutation).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [{ refused: "limit", limit: 3 }, "allows 3 pictures per run"],
    [{ refused: "off" }, "turned pictures off"],
    [{ refused: "repeated" }, "may have been paid for already"],
  ])("pays nothing when the claim is refused: %o", async (refusal, message) => {
    claim = refusal;
    expect(await run()).toMatch(new RegExp(`^Error: .*${message}`));
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("runs the claim again after a network error, since nothing was paid", async () => {
    mocks.mutation.mockImplementation(async (ref) => {
      if (getFunctionName(ref) === "aiProviders:claimImage") throw new Error("fetch failed");
      return "images";
    });
    const failures: unknown[] = [];
    const watched = { run: (_id: string, fn: () => Promise<unknown>) => fn().catch((error) => { failures.push(error); throw error; }) };
    await tool.handler(HERO as never, { step: watched } as never);
    expect(failures).toHaveLength(1); // The step threw, so Inngest retries it.
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    [400, "refused this picture"],
    [401, "did not allow this key"],
    [429, "out of money or at its limit"],
    [500, "could not make the picture"],
  ])("answers a %i with fixed words, not the provider's", async (status, message) => {
    mocks.fetch.mockResolvedValue(Response.json({ error: { message: `Bad key ${SECRET}` } }, { status }));
    const result = await run();
    expect(result).toMatch(new RegExp(`^Error: .*${message}`));
    expect(result).not.toContain(SECRET);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it.each([
    ["a page instead of a picture", () => picture(Buffer.from("<html>")), "did not send back a PNG"],
    ["no picture", () => Response.json({ data: [] }), "did not send back a PNG"],
    ["a huge answer", () => new Response("{}", { headers: { "content-length": "99999999" } }), "too large"],
    ["no JSON", () => new Response("oops"), "could not be made in time"],
  ])("saves nothing for %s", async (_, response, message) => {
    mocks.fetch.mockResolvedValue(response());
    expect(await run()).toMatch(new RegExp(`^Error: .*${message}`));
    expect(mocks.upload).not.toHaveBeenCalled();
  });

  it("does not let a lost request run again, or log its text", async () => {
    mocks.fetch.mockRejectedValue(new Error(`timeout with ${SECRET}`));
    expect(await run()).toMatch(/^Error: .*may have been paid for/);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(SECRET);
  });

  it("tries a failed upload once more, so a paid picture is not lost", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("timeout"));
    expect(await run()).toMatch(/^Created/);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("drops the upload when the run was stopped meanwhile", async () => {
    mocks.mutation.mockImplementation(async (ref) => {
      const name = getFunctionName(ref);
      if (name === "system:createBinaryFile") throw new ConvexError({ code: "CONFLICT", message: "This run has stopped writing" });
      return name === "aiProviders:claimImage" ? claim : "images";
    });
    expect(await run()).toBe("Error: This run has stopped writing");
    expect(called("system:releaseUpload")).toEqual([{ internalKey: "ik", storageId: "blob1" }]);
  });
});
