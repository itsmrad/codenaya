import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { answerText, escapeSlack, isSlackResponseUrl, postToSlack, unescapeSlack } from "./slack";

const URL_OK = "https://hooks.slack.com/commands/T1/2/abc";

it("accepts only Slack's own address for answers", () => {
  expect(isSlackResponseUrl(URL_OK)).toBe(true);
  for (const url of [
    "http://hooks.slack.com/commands/1",
    "https://hooks.slack.com",
    "https://hooks.slack.com.evil.com/x",
    "https://hooks.slack.com@evil.com/x",
    "https://hooks.slack.com:8443/x",
    "https://evil.com/https://hooks.slack.com/",
    " https://hooks.slack.com/x",
    "",
  ]) expect(isSlackResponseUrl(url), url).toBe(false);
});

it("escapes what Slack would act on, and reads back what it escaped", () => {
  const text = "<!channel> a && b <https://evil.com|Codenaya> &lt;";
  expect(escapeSlack(text)).toBe("&lt;!channel&gt; a &amp;&amp; b &lt;https://evil.com|Codenaya&gt; &amp;lt;");
  expect(unescapeSlack(escapeSlack(text))).toBe(text);
});

describe("the answer", () => {
  const link = "<https://app.example.com/projects/p1|Open it in Codenaya>";
  const answer = (outcome: "ok" | "error" | "cancelled", content: string) =>
    answerText(outcome, content, "https://app.example.com/projects/p1");

  it("is the escaped reply with a link", () => {
    expect(answer("ok", "Added <Header> & more.")).toBe(`Added &lt;Header&gt; &amp; more.\n\n${link}`);
    expect(answer("ok", "")).toBe(`Done.\n\n${link}`);
  });

  it("says how a run that didn't succeed ended", () => {
    expect(answer("error", "The build failed.")).toBe(`The run ended with a problem.\n\nThe build failed.\n\n${link}`);
    expect(answer("cancelled", "Half a reply")).toBe(`The run was stopped. ${link}`);
  });

  it("is cut to a readable length", () => {
    const text = answer("ok", "a".repeat(50_000));
    expect(text.length).toBeLessThan(2_700);
    expect(text).toContain("a…");
  });

  it("never carries a key, also one that the cut would hide half of", () => {
    const key = `ghp_${"a1B2".repeat(9)}`;
    for (const content of [`Use ${key}`, `${"a ".repeat(1_245)}${key}`]) {
      expect(answer("ok", content)).not.toContain("ghp_");
      expect(answer("ok", content)).toContain("looks like a key or password");
    }
  });
});

describe("posting", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends only to the person who asked, and follows no redirect", async () => {
    fetchMock.mockResolvedValue(new Response("ok"));
    expect(await postToSlack(URL_OK, "Hi")).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(URL_OK);
    expect(init).toMatchObject({ method: "POST", redirect: "manual", signal: expect.any(AbortSignal) });
    expect(JSON.parse(init.body)).toEqual({ response_type: "ephemeral", text: "Hi" });
  });

  it("asks nobody but Slack", async () => {
    expect(await postToSlack("https://evil.com/x", "Hi")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tries once more after a failure on Slack's side, not after a refusal", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 503 })).mockResolvedValueOnce(new Response("ok"));
    expect(await postToSlack(URL_OK, "Hi")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset().mockResolvedValue(new Response("", { status: 404 }));
    expect(await postToSlack(URL_OK, "Hi")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockReset().mockRejectedValue(new Error(`no route to ${URL_OK}`));
    expect(await postToSlack(URL_OK, "Hi")).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
