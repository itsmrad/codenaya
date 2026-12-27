import { expect, test } from "@playwright/test";

const PATH = "/api/ai-providers/chatgpt/callback?state=s&code=a%2Bb";

// Against a real server, because it is Next.js that turned this redirect into a loop.
test("a ChatGPT sign-in's answer goes from 127.0.0.1 to localhost once", async ({ request, baseURL }) => {
  const first = await request.get(new URL(PATH, baseURL!.replace("localhost", "127.0.0.1")).href, { maxRedirects: 0 });
  expect(first.status()).toBe(307);
  expect(first.headers().location).toBe(`${baseURL}${PATH}`);
  // Clerk didn't start a session on the wrong host.
  expect(first.headers()["set-cookie"]).toBeUndefined();

  const second = await request.get(first.headers().location, { maxRedirects: 0 });
  expect(await second.text()).toContain("Your session expired");
});

// A forwarder may reach the server over 127.0.0.1 while the browser is on localhost.
test("a ChatGPT sign-in on localhost isn't redirected when it comes in over 127.0.0.1", async ({ request, baseURL }) => {
  const url = new URL(PATH, baseURL);
  const { host } = url;
  url.hostname = "127.0.0.1";
  const response = await request.get(url.href, { headers: { host }, maxRedirects: 0 });
  expect(response.headers().location).toBeUndefined();
  expect(await response.text()).toContain("Your session expired");
});
