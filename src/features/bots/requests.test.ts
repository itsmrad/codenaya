import { HTTPError } from "ky";
import { beforeEach, expect, test, vi } from "vitest";

import { createRunPress, stopAllBotRuns, stopBotRun } from "./requests";

const post = vi.hoisted(() => vi.fn());
vi.mock("ky", async (original) => ({ ...(await original<typeof import("ky")>()), default: { post } }));

const refusal = (body: { error: string; code?: string }, status = 409) =>
  new HTTPError(Response.json(body, { status }), new Request("http://app/api"), {} as never);

const sentIds = () => post.mock.calls.map((call) => call[1].json.requestId);
let ids = 0;
const press = () => createRunPress("bot1", () => `id${++ids}`);

beforeEach(() => {
  ids = 0;
  post.mockReset();
});

test("a refused start says why, and trying again sends the same request id", async () => {
  const run = press();
  post.mockRejectedValueOnce(refusal({ error: "This project already has a run in progress.", code: "project_busy" }));
  expect(await run()).toBe("This project already has a run in progress.");
  expect(post).toHaveBeenLastCalledWith("/api/bots/bot1/run", expect.anything());

  post.mockRejectedValueOnce(new TypeError("offline")); // no answer: the run may exist
  expect(await run()).toBe("Something went wrong. Please try again.");
  post.mockResolvedValueOnce({});
  expect(await run()).toBeNull();
  expect(sentIds()).toEqual(["id1", "id1", "id1"]);

  post.mockResolvedValueOnce({});
  await run(); // a new press is a new run
  expect(sentIds().at(-1)).toBe("id2");
});

test.each(["run_ended", "dispatch_failed"])("after %s the next press asks for a new run", async (code) => {
  const run = press();
  post.mockRejectedValueOnce(refusal({ error: "No", code }));
  post.mockResolvedValueOnce({});
  await run();
  await run();
  expect(sentIds()).toEqual(["id1", "id2"]);
});

test("stops go to the stop route", async () => {
  await stopBotRun("run1");
  await stopAllBotRuns();
  expect(post.mock.calls.map(([url, options]) => [url, options.json])).toEqual([
    ["/api/bots/stop", { scope: "run", runId: "run1" }],
    ["/api/bots/stop", { scope: "all" }],
  ]);
});
