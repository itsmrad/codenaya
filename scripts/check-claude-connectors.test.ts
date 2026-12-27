import { expect, it } from "vitest";

import { DEV_DEPLOYMENT } from "./agent-eval/guard";
import { readTarget, verdict } from "./check-claude-connectors";

const LOCAL = { NEXT_PUBLIC_CONVEX_URL: `https://${DEV_DEPLOYMENT}.convex.cloud`, AGENT_MACHINES: "true" };
const PROJECT = "http://localhost:3000/projects/k57abc";

it("takes a project on a local server", () => {
  expect(readTarget(LOCAL, `${PROJECT}/chat?x=1`)).toEqual({ projectId: "k57abc" });
  expect(readTarget({ ...LOCAL, NEXT_PUBLIC_CONVEX_URL: "http://127.0.0.1:3210", NEXT_PUBLIC_APP_URL: "http://localhost:3001" }, PROJECT)).toEqual({ projectId: "k57abc" });
});

it.each([
  ["production", { NODE_ENV: "production" }, PROJECT],
  ["Vercel", { VERCEL: "1" }, PROJECT],
  ["a production deployment", { CONVEX_DEPLOYMENT: "prod:some-name-1" }, PROJECT],
  ["another Convex deployment", { NEXT_PUBLIC_CONVEX_URL: "https://some-name-1.convex.cloud" }, PROJECT],
  ["no Convex deployment", { NEXT_PUBLIC_CONVEX_URL: undefined }, PROJECT],
  ["a public site", { NEXT_PUBLIC_APP_URL: "https://codenaya.test" }, PROJECT],
  ["the switch being off", { AGENT_MACHINES: undefined }, PROJECT],
  ["a project on a public site", {}, "https://codenaya.test/projects/k57abc"],
  ["a look-alike of localhost", {}, "http://localhost.codenaya.test/projects/k57abc"],
  ["no project", {}, undefined],
])("refuses %s", (_, env, address) => {
  expect(readTarget({ ...LOCAL, ...env }, address)).toHaveProperty("refusal");
});

it("passes only when there were connectors and none of them is left", () => {
  const counts = (letIn: number, keptOut: number) => ({ letIn: { connectors: letIn, all: letIn }, keptOut: { connectors: 0, all: keptOut } });
  expect(verdict(counts(2, 0)).code).toBe(0);
  expect(verdict(counts(2, 1)).code).toBe(1);
  expect(verdict(counts(0, 1)).code).toBe(1);
  expect(verdict(counts(0, 0)).code).toBe(2);
});
