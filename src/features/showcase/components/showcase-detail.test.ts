// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";
import { expect, it, vi } from "vitest";

import { ShowcaseDetail } from "./showcase-detail";

const { vote, error } = vi.hoisted(() => ({ vote: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));
vi.mock("../hooks/use-showcase", () => ({
  useShowcaseById: () => undefined,
  useUserVote: () => "up",
  useVote: () => vote,
  useIncrementView: () => vi.fn(),
  useImportToWorkspace: () => vi.fn(),
}));
vi.mock("../hooks/use-remix", () => ({
  authRedirectUrl: () => "",
  showcasePath: () => "/showcase/s1",
  useRemix: () => ({ remix: vi.fn(), isRemixing: false }),
}));

it("says which way the visitor voted, and why a vote was refused", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vote.mockRejectedValue(new ConvexError({ code: "NOT_FOUND", message: "Showcase project not found" }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const project = { _id: "s1", title: "Shop", upvotes: 1, downvotes: 0, techStack: [], designStyle: [] } as never;
  await act(async () => root.render(createElement(ShowcaseDetail, { project })));
  const button = (name: string) => host.querySelector<HTMLButtonElement>(`[aria-label^="${name}"]`)!;
  expect(button("Upvote").getAttribute("aria-pressed")).toBe("true");
  expect(button("Downvote").getAttribute("aria-pressed")).toBe("false");
  await act(async () => button("Downvote").click());
  expect(error).toHaveBeenCalledWith("Showcase project not found");
  await act(async () => root.unmount());
});
