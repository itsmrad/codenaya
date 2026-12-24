import { describe, expect, it } from "vitest";

import { githubLink } from "./github-link";

const github = (status: string | null, code?: string) => ({
  provider: "github",
  verification: { status, error: code ? { code } : null },
});

describe("githubLink", () => {
  it("counts only a finished link as connected", () => {
    expect(githubLink([])).toEqual({ connected: false });
    expect(githubLink([{ ...github("verified"), provider: "google" }])).toEqual({ connected: false });
    expect(githubLink([github("unverified")])).toEqual({ connected: false });
    expect(githubLink([{ provider: "github", verification: null }])).toEqual({ connected: false });
    expect(githubLink([github("verified")])).toEqual({ connected: true });
  });

  it("says what to do after a failed attempt", () => {
    expect(githubLink([github("failed", "oauth_access_denied")]).problem).toMatch(/press the green Authorize button/);
    expect(githubLink([github("unverified", "external_account_exists")]).problem).toMatch(/another Codenaya account/);
    expect(githubLink([github("failed", "something_new")]).problem).toMatch(/Try again/);
  });

  it("forgets an earlier failure once GitHub is linked", () => {
    expect(githubLink([github("failed", "oauth_access_denied"), github("verified")])).toEqual({ connected: true });
  });
});
