import { beforeEach, describe, expect, it, vi } from "vitest";

import { saveEnvVar } from "./env-vars";

const postApi = vi.hoisted(() => vi.fn());
vi.mock("./http", () => ({ postApi }));

const getToken = async () => "token";
const setPublic = vi.fn();

beforeEach(() => vi.clearAllMocks());

describe("saveEnvVar", () => {
  it("sends a secret to the route that seals it, and nowhere else", async () => {
    postApi.mockResolvedValue({ ok: true, data: {} });
    await expect(saveEnvVar({ projectId: "p", key: "STRIPE_KEY", value: "v" }, setPublic, getToken)).resolves.toBeUndefined();
    expect(postApi).toHaveBeenCalledWith("/api/env-vars", { projectId: "p", key: "STRIPE_KEY", value: "v" }, getToken);
    expect(setPublic).not.toHaveBeenCalled();
  });

  it("saves a public variable straight to Convex", async () => {
    await saveEnvVar({ projectId: "p", key: "VITE_URL", value: "v" }, setPublic, getToken);
    expect(setPublic).toHaveBeenCalledWith({ key: "VITE_URL", value: "v" });
    expect(postApi).not.toHaveBeenCalled();
  });

  it("returns the route's reason for a refusal", async () => {
    postApi.mockResolvedValue({ ok: false, data: { error: "Too many variables." } });
    await expect(saveEnvVar({ projectId: "p", key: "A", value: "v" }, setPublic, getToken)).resolves.toBe("Too many variables.");
  });
});
