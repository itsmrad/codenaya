import { describe, expect, it } from "vitest";

import { checkBuildEvidence, type TemplateDetails } from "./template-build";

const details = {
  templateID: "template-id",
  builds: [
    { buildID: "old", status: "ready", createdAt: "2026-12-23T19:00:00Z", finishedAt: "2026-12-23T19:01:00Z" },
    { buildID: "new", status: "ready", createdAt: "2026-12-23T20:00:00Z", finishedAt: "2026-12-23T20:01:00Z" },
  ],
};
const time = Date.parse("2026-12-23T20:00:30Z");
const check = (ctime: number | null, data: TemplateDetails = details, selector = "template-id:new", template = "template-id") =>
  checkBuildEvidence(selector, template, data, ctime);

describe("cache-time build evidence", () => {
  it("passes only inside the requested build's unique window", () => {
    expect(check(time)).toMatchObject({ passed: true, requestedBuild: "new", confirmedBuild: "new" });
  });
  it("fails when the cache belongs to another build's window", () => {
    expect(check(Date.parse("2026-12-23T19:00:30Z"))).toMatchObject({ passed: false, confirmedBuild: "old" });
  });
  it("fails for overlapping windows", () => {
    expect(check(time, { ...details, builds: [...details.builds, { ...details.builds[1], buildID: "overlap" }] }).passed).toBe(false);
  });
  it("fails for an empty cache", () => expect(check(null).passed).toBe(false));
  it("fails for a mismatched template", () => expect(check(time, details, "template-id:new", "other").passed).toBe(false));
  it("fails for a tag, missing window, invalid window, or non-ready build", () => {
    expect(check(time, details, "template-id:latest").passed).toBe(false);
    expect(check(time, { ...details, builds: [] }).passed).toBe(false);
    expect(check(time, { ...details, builds: [{ ...details.builds[1], finishedAt: null }] }).passed).toBe(false);
    expect(check(time, { ...details, builds: [{ ...details.builds[1], createdAt: "invalid" }] }).passed).toBe(false);
    expect(check(time, { ...details, builds: [{ ...details.builds[1], status: "error" }] }).passed).toBe(false);
  });
  it("does not give timestamps any rounding slack", () => {
    expect(check(Date.parse(details.builds[1].createdAt) - 1).passed).toBe(false);
    expect(check(Date.parse(details.builds[1].finishedAt) + 1).passed).toBe(false);
  });
});
