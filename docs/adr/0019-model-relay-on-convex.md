# 0019. The main agent's replies stream through a model relay on Convex

- Status: Accepted, off by default (`CHAT_STREAMING`)
- Date: 2026-12-24
- Related: #1031, #1046, #1056, [0002](0002-agent-runtime-inngest-agentkit-openrouter.md), [0011](0011-credit-metering.md)

## Context

Inngest makes a run's model calls (`step.ai.infer`) and hands back only the whole reply, so the
chat shows nothing while the model writes. A Next function can't hold the stream open: it is cut
after 300 s, and a long turn takes more.

## Decision

- **The relay is an HTTP action on Convex** (`convex/modelRelay.ts`). It makes the same call as a
  stream, writes the text to the reply's live row, and returns the JSON the direct call returns.
  Inngest still keeps that reply as the step's result, so replays and credits work as before.
- **Only the main coding agent's turns use it, and only on the platform's key.** That includes the
  agent's summary and swarm delegation turns, which belong to the same reply, and promo runs, which
  use the same key. A user's own key, titles, build repair and swarm workers never do.
- **The platform key passes through Convex as a request header.** It is never stored or logged there.
  The run signs a claim for each call; the relay takes its destination from the claim and our
  provider list, never from the request.
- **The run picks the way right before each new inference** (`server/model-relay.ts`), after the
  inference gate allowed it. The relay gets the first two tries of a turn if it has room; every other
  try is the direct call. The last try is never the relay's: a reply cut there would leave the run
  without an ending.
- **The switch is on the Next server alone**: `CHAT_STREAMING="true"` and
  `NEXT_PUBLIC_CONVEX_SITE_URL`. Without a usable URL every call stays direct.

## Alternatives considered

- **Stream in a Vercel function.** Cut at 300 s, and the reply is lost with it.
- **Choose the way in a step.** One more step for every turn, and its stored answer would hold for
  retries, which need a new one.
- **Send a full relay's call there anyway and let it refuse.** Inngest retries the refusal itself,
  which takes about 1.5 minutes until the direct call.

## Consequences

- A relay that fails costs nothing but time: the run falls back to the call it makes today.
- A reply cut midway was paid for, and so is the try after it, as with a direct call.
- Convex must be deployed before the web app. The other way round, turns go direct.
- Inngest stores each model request with its headers, so the platform key is in its run history
  already, for direct calls too. The relay adds the claim next to it: signed for one turn and one
  try, and dead after five minutes. Neither is in a step's result or in our logs.
- Open relays share Convex's limit on actions running at once (`MAX_OPEN_RELAYS`).
- Revisit when Inngest can stream a reply itself, or when Convex's limits change.
