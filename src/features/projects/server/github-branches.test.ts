import { afterEach, describe, expect, it, vi } from "vitest";

import { githubBranchExists, listGithubBranches } from "./github-branches";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("listGithubBranches", () => {
  it("encodes owner and repo and returns the default branch first", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "https://api.github.com/repos/acme/widgets") {
        return Response.json({ default_branch: "main" });
      }
      if (url.startsWith("https://api.github.com/repos/acme/widgets/branches?")) {
        return Response.json([{ name: "feat/x" }, { name: "main" }, { name: "bad name" }]);
      }
      return new Response("", { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(listGithubBranches("acme", "widgets", "gho_test")).resolves.toEqual({
      defaultBranch: "main",
      branches: ["feat/x", "main"],
    });
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ Authorization: "Bearer gho_test" });
  });

  it("returns null when GitHub answers 404", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(listGithubBranches("acme", "missing", null)).resolves.toBeNull();
  });
});

describe("githubBranchExists", () => {
  it("puts the branch in the URL encoded, including slashes", async () => {
    const fetchMock = vi.fn(async () => new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(githubBranchExists("acme", "widgets", null, "feat/x")).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.github.com/repos/acme/widgets/branches/feat%2Fx",
      expect.anything(),
    );
  });

  it("is false when the branch is gone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    await expect(githubBranchExists("acme", "widgets", null, "gone")).resolves.toBe(false);
  });
});
