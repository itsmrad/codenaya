import { randomUUID } from "node:crypto";

import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { vi } from "vitest";

/** Test support: OpenAI's side of "Continue with ChatGPT" as a `fetch`, with refresh tokens that work once. */

const ISSUER = "https://auth.openai.com";

interface FakeReply { status?: number; body?: unknown; events?: (object | string)[] }

export async function createFakeOpenAi() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  const openai = {
    /** Who signs in, and what OpenAI puts in the answer. */
    account: { sub: "openai-user-1", email: "someone@example.com" },
    claims: {} as Record<string, unknown>,
    signingKey: privateKey,
    scope: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    accessSeconds: 3600,
    models: [
      { slug: "model-a", display_name: "Model A", visibility: "list" },
      { slug: "hidden", display_name: "Hidden", visibility: "hide" },
      { slug: "model-b", display_name: "Model B", visibility: "list" },
    ] as object[],
    /** Answers to `/responses`, in order; the last one repeats. */
    replies: [] as FakeReply[],
    refresh: undefined as undefined | (() => Response | Promise<Response>),
    /** Set: no token is taken any more. */
    signedOut: false,
    revokeStatus: 200,
    live: { access: new Set<string>(), refresh: new Set<string>() },
    calls: [] as { url: string; form: URLSearchParams; headers: Headers; body: string }[],
    to: (part: string) => openai.calls.filter(({ url }) => url.includes(part)),
    fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input instanceof Request ? input.url : input);
      const body = String(init?.body ?? "");
      const headers = new Headers(init?.headers);
      const form = new URLSearchParams(url.includes("/oauth/") ? body : "");
      openai.calls.push({ url, form, headers, body });
      if (url === `${ISSUER}/.well-known/jwks.json`) return Response.json({ keys: [jwk] });
      if (url.endsWith("/oauth/revoke")) {
        openai.live.refresh.delete(form.get("token")!);
        return new Response(null, { status: openai.revokeStatus });
      }
      if (url.endsWith("/oauth/token")) return openai.token(form);
      const token = headers.get("authorization")?.replace("Bearer ", "");
      if (openai.signedOut || !token || !openai.live.access.has(token)) {
        return Response.json({ error: { code: "invalid_token", message: "Sorry" } }, { status: 401 });
      }
      if (url.endsWith("/models")) return Response.json({ models: openai.models });
      const { status = 200, events, body: answer } = openai.replies.length > 1 ? openai.replies.shift()! : openai.replies[0];
      return events ? new Response(sse(events), { status }) : Response.json(answer, { status });
    }),
    /** The nonce of the sign-in the user is in. */
    nonce: "",
    async token(form: URLSearchParams) {
      if (form.get("grant_type") === "refresh_token") {
        if (openai.refresh) return await openai.refresh();
        if (openai.signedOut || !openai.live.refresh.delete(form.get("refresh_token")!)) {
          return Response.json({ error: { code: "refresh_token_reused" } }, { status: 400 });
        }
      } else if (form.get("code") !== "good-code") {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      const access = `access-${randomUUID()}`;
      const refresh = `refresh-${randomUUID()}`;
      openai.live.access.add(access);
      openai.live.refresh.add(refresh);
      return Response.json({
        access_token: access, refresh_token: refresh, id_token: await openai.idToken(form.get("client_id")!),
        expires_in: openai.accessSeconds, scope: openai.scope, token_type: "Bearer",
      });
    },
    idToken: (clientId: string) =>
      new SignJWT({ iss: ISSUER, aud: clientId, nonce: openai.nonce, ...openai.account, exp: seconds() + 3600, iat: seconds(), ...openai.claims })
        .setProtectedHeader({ alg: "RS256", kid: "k1" }).sign(openai.signingKey),
    /** What the user does at OpenAI: allows the access. Returns where they are sent. */
    approve(authorizationUrl: string, answer: Record<string, string> = {}) {
      const asked = new URL(authorizationUrl).searchParams;
      openai.nonce = asked.get("nonce")!;
      const back = new URL(asked.get("redirect_uri")!);
      const registers = asked.get("client_id") === "dynamic_agent_client";
      back.search = new URLSearchParams({
        code: "good-code", state: asked.get("state")!, iss: ISSUER, ...(registers && { client_id: "issued-client-1" }), ...answer,
      }).toString();
      return back.href;
    },
  };
  return openai;
}

const seconds = () => Math.floor(Date.now() / 1000);

export const sse = (events: (object | string)[]) =>
  events.map((event) => `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`).join("");

/** The events of a whole reply of text and tool calls. */
export const responseEvents = (text: string, tools: { id: string; name: string; args: object }[] = []) => {
  const output = [
    { type: "reasoning", id: "rs_1", summary: [] },
    ...(text ? [{ type: "message", role: "assistant", content: [{ type: "output_text", text }] }] : []),
    ...tools.map(({ id, name, args }) => ({ type: "function_call", call_id: id, namespace: "codenaya", name, arguments: JSON.stringify(args) })),
  ];
  return [
    { type: "response.created", response: { id: "resp_1" } },
    ...output.map((item, output_index) => ({ type: "response.output_item.done", output_index, item })),
    {
      type: "response.completed",
      response: { id: "resp_1", created_at: 1, model: "model-a", status: "completed", output, usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } },
    },
  ];
};
