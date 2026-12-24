import { describe, expect, test } from "vitest";

import { MAX_REPORT_DETAIL_LENGTH, technicalDetails, withoutDetail } from "./report";

const env = { userAgent: "TestBrowser/1", width: 390, height: 844 };

describe("technicalDetails", () => {
  test("names the project on a project page", () => {
    expect(technicalDetails({ ...env, pathname: "/projects/abc123", version: "0123456789" })).toEqual({
      page: "/projects/abc123",
      projectId: "abc123",
      version: "0123456",
      browser: "TestBrowser/1",
      window: "390 × 844",
    });
  });

  test("leaves out what is not known", () => {
    expect(Object.keys(technicalDetails({ ...env, pathname: "/settings" }))).toEqual(["page", "browser", "window"]);
  });

  test("cuts long values", () => {
    const { browser } = technicalDetails({ ...env, pathname: "/", userAgent: "x".repeat(2000) });
    expect(browser).toHaveLength(MAX_REPORT_DETAIL_LENGTH);
  });
});

describe("withoutDetail", () => {
  test("removing Project ID also removes Page", () => {
    const details = technicalDetails({ ...env, pathname: "/projects/abc123" });
    expect(withoutDetail(details, "projectId")).toEqual({
      page: undefined,
      projectId: undefined,
      browser: "TestBrowser/1",
      window: "390 × 844",
    });
    expect(withoutDetail(details, "browser").page).toBe("/projects/abc123");
  });
});
