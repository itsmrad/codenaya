import { describe, expect, it } from "vitest";

import { githubRepoUrl, importBranchToSend, parseGithubBranch, parseGithubRepo } from "./github-repo";

describe("parseGithubRepo", () => {
  it.each([
    ["octocat/Hello-World", "octocat/Hello-World"],
    ["  vercel/next.js  ", "vercel/next.js"],
    ["https://github.com/vercel/next.js", "vercel/next.js"],
    ["https://github.com/vercel/next.js/", "vercel/next.js"],
    ["https://github.com/acme/widgets.git", "acme/widgets"],
    ["a/.github", "a/.github"],
    ["https://github.com/vercel/next.js/tree/canary", "vercel/next.js"],
    ["https://github.com/vercel/next.js/tree/v15.0.0/packages/next", "vercel/next.js"],
    ["https://github.com/vercel/next.js/blob/canary/README.md", "vercel/next.js"],
    ["https://github.com/acme/widgets.git/", "acme/widgets"],
    ["https://github.com/acme/widgets?tab=readme-ov-file", "acme/widgets"],
    ["https://github.com/acme/widgets#readme", "acme/widgets"],
    ["https://github.com/acme/widgets/tree/main?x=1#y", "acme/widgets"],
    ["http://github.com/acme/widgets", "acme/widgets"],
    ["HTTPS://GitHub.com/acme/widgets", "acme/widgets"],
    ["octocat/Hello-World/tree/main", "octocat/Hello-World"],
    ["ssh://git@github.com/acme/widgets.git", "acme/widgets"],
    ["git://github.com/acme/widgets.git", "acme/widgets"],
    ["https:/github.com/acme/widgets", "acme/widgets"],
    ["https://user:token@github.com/acme/widgets", "acme/widgets"],
    ["https://github.com:443/acme/widgets", "acme/widgets"],
    ["https://github.com/x/../acme/widgets", "acme/widgets"],
    ["https://www.github.com/acme/widgets", "acme/widgets"],
    ["HTTPS://WWW.GITHUB.COM/acme/widgets", "acme/widgets"],
    ["ssh://git@GitHub.com/acme/widgets.git", "acme/widgets"],
    ["ssh://git@WWW.GITHUB.COM/acme/widgets.git", "acme/widgets"],
    ["github.com/acme/widgets", "acme/widgets"],
    ["  www.github.com/acme/widgets  ", "acme/widgets"],
    ["GitHub.com/Acme/Widgets", "Acme/Widgets"],
    ["WWW.GITHUB.COM/acme/widgets", "acme/widgets"],
    ["github.com/acme/widgets/", "acme/widgets"],
    ["github.com/acme/widgets.git", "acme/widgets"],
    ["github.com/vercel/next.js/tree/canary/packages/next", "vercel/next.js"],
    ["github.com/acme/widgets?tab=readme-ov-file", "acme/widgets"],
    ["github.com/acme/widgets#readme", "acme/widgets"],
  ])("normalises %j to %j", (input, slug) => {
    expect(parseGithubRepo(input)).toBe(slug);
  });

  it.each([
    "",
    "octocat",
    "../etc/passwd",
    "octocat/..",
    "octocat/.",
    "octo.cat/repo",
    "octocat/re po",
    "https://api.github.com/octocat/repo",
    "https://gist.github.com/octocat/repo",
    "https://www.github.com.evil.com/octocat/repo",
    "https://github.com/octocat",
    "https://github.com/",
    "https://github.com/octocat/..",
    "https://github.com/octo.cat/repo/tree/main",
    "https://github.com/octocat/re%20po",
    "https://",
    "javascript:alert(1)",
    "file:///acme/widgets",
    "git@github.com:acme/widgets.git",
    "https://github.com/acme/../..",
    "https://gitlab.com/octocat/repo",
    "https://evil.com/?x=https://github.com/octocat/repo",
    "https://github.com.evil.com/octocat/repo",
    "github.com",
    "github.com/",
    "github.com/octocat",
    "github.com/octocat/",
    "www.github.com/octocat",
    "github.com/octocat/..",
    "github.com//octocat/repo",
    "gitlab.com/octocat/repo",
    "gist.github.com/octocat/repo",
    "github.com.evil.com/octocat/repo",
    "www.github.com.evil.com/octocat/repo",
    "evilgithub.com/octocat/repo",
    "github.com@evil.com/octocat/repo",
    "evil.com/github.com/octocat/repo",
    `${"a".repeat(40)}/repo`,
    `octocat/${"r".repeat(101)}`,
  ])("rejects %j", (input) => {
    expect(parseGithubRepo(input)).toBeNull();
  });

  it("round-trips through githubRepoUrl", () => {
    expect(parseGithubRepo(githubRepoUrl("octocat/Hello-World"))).toBe("octocat/Hello-World");
  });
});

describe("parseGithubBranch", () => {
  it.each(["main", "feat/pick-import", "release-1.2", "  canary  "])("accepts %j", (input) => {
    expect(parseGithubBranch(input)).toBe(input.trim());
  });

  it.each([
    "",
    "@",
    "/main",
    "main/",
    "main.",
    "feat//x",
    "feat/../x",
    "feat@{1}",
    "feat\\x",
    "feat x",
    "feat~1",
    "feat^1",
    "feat:x",
    "feat?x",
    "feat*x",
    "feat[x",
    ".hidden",
    "feat/.hidden",
    "feat.lock",
    "feat/x.lock",
    `${"a".repeat(256)}`,
  ])("rejects %j", (input) => {
    expect(parseGithubBranch(input)).toBeNull();
  });
});

describe("importBranchToSend", () => {
  it("sends nothing while the default branch stays chosen", () => {
    expect(importBranchToSend(undefined, undefined)).toBeUndefined();
    expect(importBranchToSend("main", "main")).toBeUndefined();
  });

  it("sends a chosen branch that is not the default", () => {
    expect(importBranchToSend("dev", "main")).toBe("dev");
    expect(importBranchToSend("feat/x", undefined)).toBe("feat/x");
  });
});
