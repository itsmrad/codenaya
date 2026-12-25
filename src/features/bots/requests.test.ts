import { HTTPError } from "ky";
import { beforeEach, expect, test, vi } from "vitest";

import { createPipelinePress, createRunPress, stopAllBotRuns, stopBotRun } from "./requests";

const post = vi.hoisted(() => vi.fn());
vi.mock("ky", async (original) => ({ ...(await original<typeof import("ky")>()), default: { post } }));

/** What `ky.post(...)` hands back: the body is read with `.json()`. */
const answered = (runId: string) => ({ json: async () => ({ runId }) });
const failed = (error: Error) => ({ json: () => Promise.reject(error) });
const refusal = (body: { error: string; code?: string }, status = 409) =>
  failed(new HTTPError(Response.json(body, { status }), new Request("http://app/api"), {} as never));

const sentIds = () => post.mock.calls.map((call) => call[1].json.requestId);
let ids = 0;
const press = () => createRunPress("bot1", () => `id${++ids}`);

test("Try asks for a trial, Run doesn't", async () => {
  post.mockReturnValue(answered("r1"));
  await createRunPress("bot1", () => "a", true)();
  await createRunPress("bot1", () => "b")();
  expect(post.mock.calls.map((call) => call[1].json)).toEqual([{ requestId: "a", trial: true }, { requestId: "b" }]);
});

beforeEach(() => {
  ids = 0;
  post.mockReset();
});

test("with no coded answer the run may exist, so trying again sends the same request id", async () => {
  const run = press();
  post.mockReturnValueOnce(failed(new TypeError("offline")));
  expect(await run()).toBe("Something went wrong. Please try again.");
  expect(post).toHaveBeenLastCalledWith("/api/bots/bot1/run", expect.anything());

  post.mockReturnValueOnce(refusal({ error: "Too many requests." }, 429));
  expect(await run()).toBe("Too many requests.");
  post.mockReturnValueOnce(answered("run1"));
  expect(await run()).toBeNull();
  expect(sentIds()).toEqual(["id1", "id1", "id1"]);

  post.mockReturnValueOnce(answered("run2"));
  await run(); // a new press is a new run
  expect(sentIds().at(-1)).toBe("id2");
});

// A code means the run is over, or none was written.
test.each(["project_busy", "run_ended", "dispatch_failed", "bot_key_invalid"])(
  "after %s the next press asks for a new run",
  async (code) => {
    const run = press();
    post.mockReturnValueOnce(refusal({ error: "No", code }));
    post.mockReturnValueOnce(answered("run1"));
    expect(await run()).toBe("No");
    await run();
    expect(sentIds()).toEqual(["id1", "id2"]);
  },
);

test("a retry answered with a run that had already ended says so", async () => {
  const run = press();
  post.mockReturnValueOnce(failed(new TypeError("offline")));
  await run("run0");
  post.mockReturnValueOnce(answered("run1")); // the lost press's run, over by now
  expect(await run("run1")).toBe(
    "Your earlier press had already started a run, and it has ended. Try again to start a new one.",
  );
  post.mockReturnValueOnce(answered("run2"));
  expect(await run("run1")).toBeNull();
  expect(sentIds()).toEqual(["id1", "id1", "id2"]);
});

test("a pipeline's Start follows the same rule", async () => {
  const start = createPipelinePress("p1", () => `id${++ids}`);
  post.mockReturnValueOnce(failed(new TypeError("offline")));
  await start();
  post.mockReturnValueOnce(refusal({ error: "Could not start", code: "dispatch_failed" }));
  expect(await start("r1")).toBe("Could not start");
  post.mockReturnValueOnce(answered("r2"));
  expect(await start("r1")).toBeNull();
  expect(post).toHaveBeenLastCalledWith("/api/bots/pipelines/p1/run", expect.anything());
  expect(sentIds()).toEqual(["id1", "id1", "id2"]);
});

test("an error that isn't text is not shown as one", async () => {
  post.mockReturnValueOnce(refusal({ error: { code: "504" } } as never, 504));
  expect(await press()()).toBe("Something went wrong. Please try again.");
});

test("stops go to the stop route", async () => {
  await stopBotRun("run1");
  await stopAllBotRuns();
  expect(post.mock.calls.map(([url, options]) => [url, options.json])).toEqual([
    ["/api/bots/stop", { scope: "run", runId: "run1" }],
    ["/api/bots/stop", { scope: "all" }],
  ]);
});
