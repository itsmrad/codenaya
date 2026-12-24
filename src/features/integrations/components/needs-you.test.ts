import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import NeedsYou from "./needs-you";

// The backend can't serve the list: a web deploy ahead of Convex, or a server error.
vi.mock("convex/react", () => ({
  useQuery: () => {
    throw new Error("Could not find public function");
  },
  useQueries: () => ({ waiting: new Error("Could not find public function") }),
  useMutation: () => vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

test("a failing query leaves the page standing", () => {
  expect(renderToStaticMarkup(createElement(NeedsYou))).not.toContain("<button");
});
