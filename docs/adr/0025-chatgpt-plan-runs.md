# 0025. A user's ChatGPT plan is a provider key we refresh, and its calls go through the relay

- Status: Accepted
- Date: 2026-12-27
- Related: [0002](0002-agent-runtime-inngest-agentkit-openrouter.md), [0010](0010-per-model-provider-routing.md), [0011](0011-credit-metering.md), [0017](0017-bots.md), [0019](0019-model-relay-on-convex.md)

## Context

OpenAI lets an app use the plan of a user who signs in with ChatGPT
([docs](https://developers.openai.com/siwc/), read on the date above). It differs
from an API key in three ways:

- The credential is a session: an access token for an hour at most and a refresh
  token that works once. Two runs that refresh at the same moment sign the user out.
- It only answers on the Responses API, only as a stream, and refuses many fields.
  AgentKit speaks Chat Completions through `step.ai.infer`, which takes whole replies.
- A client for a public site needs OpenAI's approval. An open-source app may
  register itself, but only with a callback on `http://127.0.0.1:<port>`.

## Decision

- **Modes** (`server/chatgpt/config.ts`), from the server's environment alone.
  `CHATGPT_CLIENT_ID` set: the website flow with that client. Not set, and the
  site's own address is a loopback one and it doesn't run on Vercel: the
  open-source registration. Anything else: the feature is hidden and its routes
  refuse. Both modes need the relay, so `NEXT_PUBLIC_CONVEX_SITE_URL` too.
- **An account is an `aiProviderKeys` row** with provider `chatgpt`, one per user.
  Its three tokens are sealed as one secret, exactly like a key. Pickers, defaults,
  ownership checks and `source: "byok"` metering work as they do for keys.
- **Sign-in** uses PKCE, a nonce and a one-time `oauthFlowStates` row that belongs to
  the Codenaya user. The ID token is checked with `jose` against OpenAI's keys:
  signature, issuer, audience, expiry, nonce. Reconnecting takes the same account only.
- **The way back on a local server.** OpenAI answers to `127.0.0.1`, but the user is
  signed in on `localhost`. The callback route sends the browser there before it asks Clerk
  who it is. `proxy.ts` can't do it: Next.js shortens a proxy's redirect to its own address
  to a path, and the browser goes round in circles. So the server has to answer on
  `127.0.0.1` too. Plain `npm run dev` does; `next dev -H localhost` may listen on `::1` only,
  and then OpenAI's answer reaches nothing. On another port than 3000,
  `NEXT_PUBLIC_APP_URL` names it.
- **Refresh** happens under a lease on the row (`server/chatgpt/access.ts`). The run
  that doesn't get it waits and reads the row again. Only OpenAI's own word that the
  session is over marks the row invalid; a failed request never does.
- **Every call of a run goes through the model relay**, whatever `CHAT_STREAMING`
  says. The relay turns the request into a Responses one, reads the stream to its end
  and answers with a Chat Completions body, so no agent code changes. Editor requests
  do the same in the Next function, which has time for them.
- **The token on its way to the relay.** Inngest keeps request headers in its history.
  So the token travels inside the signed claim, encrypted with a key derived from the
  internal key and bound to the message. Inngest never sees it in the clear. It is
  still there in encrypted form, and whoever has both that history and our internal
  key can read a token that lives for an hour at most. The refresh token never leaves
  the Next server and its sealed row.
- **No fallback.** A used-up plan ends the run with the ending `plan_limit` and a link to
  ChatGPT's usage page, an ended sign-in with `key`. Nothing moves to credits or another key.
- **Left out:** pictures and voice typing, which a plan doesn't serve, and bots.
  OpenAI's docs don't say if a run may use a plan while its user is away, so a bot never does.

## What is unproven

No real account has been used yet. From the docs alone we can't tell:

- whether an approved website client gets the same scopes, `resource` and API address
  as the open-source registration. They are settings: `CHATGPT_SCOPES`, `CHATGPT_API_URL`.
- how a named tool inside a namespace is forced, so a forced tool becomes `auto`.
- which plans and workspaces OpenAI refuses; the user sees that from its error code.

## Alternatives considered

- **A Responses adapter in AgentKit.** It has none, and a stream can't pass
  `step.ai.infer` anyway.
- **Calling from a Next function inside `step.run`.** A long turn outlives its 300
  seconds, and each retry would use the plan again.
- **Letting the relay fetch the token itself.** The key that opens sealed secrets
  would have to live on Convex too, a wider change than an encrypted token for an hour.
- **A table of its own for accounts.** Every place that takes a key would need a
  second branch.

## Consequences

- Convex sees the access token in memory during a call, as it does our own keys.
- Plan replies appear whole, not word by word. OpenAI's reasoning items are not sent
  back on the next turn.
- We know no small model of a plan, so titles and repairs use the picked one.
- Deleting a Codenaya account deletes the sealed tokens without telling OpenAI. A user
  who wants the session ended there disconnects first, or does it in ChatGPT.
- Disconnecting forgets the registered client, so the next sign-in registers a new one.
- Revisit when OpenAI documents runs without the user, or approves a client for the site.
