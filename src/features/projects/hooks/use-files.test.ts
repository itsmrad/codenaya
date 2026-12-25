import { ConvexError } from "convex/values";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ files: undefined as unknown }));
vi.mock("convex/react", () => ({
  useMutation: vi.fn(),
  useQuery: () => ({}),
  useQueries: () => ({ files: mocks.files }),
}));

import type { Id } from "../../../../convex/_generated/dataModel";
import { useFilesWithContent } from "./use-files";

const read = () => {
  let answer: ReturnType<typeof useFilesWithContent>;
  const Probe = () => {
    answer = useFilesWithContent("p" as Id<"projects">);
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  return answer;
};

it("answers a project with too much text with the reason, and throws anything else", () => {
  mocks.files = new ConvexError({ code: "LIMIT_EXCEEDED", message: "Too much text" });
  expect(read()).toBe("Too much text");
  mocks.files = new ConvexError({ code: "NOT_FOUND", message: "No project" });
  expect(() => read()).toThrow();
  mocks.files = [];
  expect(read()).toEqual([]);
});
