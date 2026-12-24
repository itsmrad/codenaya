# 0023. A chat waits without a run, and reports with a fixed text

- Status: Accepted
- Date: 2026-12-24
- Related: ADR 0011 (credits), ADR 0017 (bots and their web addresses), ADR 0018 (no GitHub webhooks), ADR 0021 (alerts)

## Context

Users ask the agent to tell them once a publish is online or GitHub's checks are done. A run that
polls would cost a model call for each look and block the project while it waits.

## Decision

- The agent's tool `tellMeWhen` stores a row in `chatWaits` and the run ends as usual. It is offered only
  when the project has something to wait for, never to a bot or in plan mode.
- The model picks the kind (a publish, GitHub checks, an event at a bot's web address) and the time.
  `chatWaits.start` takes the commit, site or bot from the project's own rows.
- The Inngest function `watch-for-chat` looks after each sleep: every minute for 15 minutes, every
  5 for two hours, then every 15. It asks GitHub and the host with what the app already uses.
- **No model runs for a wait.** The report is a fixed text with counts and a link, shown above the
  composer until its owner closes it. It holds no check names and no event text, because a later run
  reads it as part of the reply that promised it.
- One report per wait: `chatWaits.end` changes only a row that still waits. A wait lasts an hour unless
  the user says otherwise, at most a day, and an owner has at most five going. One past its time takes no
  place, and one whose function fails for good reports that.
- The same mutation alerts the owner's devices (ADR 0021). A wait the user stopped reports nothing.
- A deleted chat takes its waits along.
- "Passed" is reported once it stayed the same for two minutes, because GitHub lists jobs in stages.

## Alternatives considered

- **`step.waitForEvent`.** Neither GitHub nor the host sends us events, so there is nothing to wait for.
- **A model run that reports.** It would start by itself and cost credits, for a sentence we can write.
- **The report as a message in the chat.** The chat and the history sent to the model expect requests
  and replies in turn, and a report can come in the middle of a run.

## Consequences

- A report can be a minute late at first, and up to 15 minutes late after two hours.
- A wait of a whole day takes under 400 Inngest steps.
- The agent acts on a report only when the user writes again.
