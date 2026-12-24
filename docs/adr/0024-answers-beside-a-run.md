# 0024. A question asked during a run is answered beside it

- Status: Accepted
- Date: 2026-12-24
- Related: ADR 0020 (message queue), ADR 0011 (credits), ADR 0013 (swarm)

## Context

A project has at most one person's run (ADR 0020), so a question about the app
waited until a long run ended. Nearly every reader of a `processing` reply counts
on that rule: the queue, Stop, restore, GitHub pulls, bots, the preview, the
dashboard. And two runs may never write the same files.

## Decision

- POST /api/messages takes `delivery: "aside"` ("Ask now"). While a person's run
  goes in the same chat, `messageQueue.send` starts the question at once. Both its
  messages carry `aside: true`. Without such a run it is sent as usual. Either
  way it only reads.
- One question at a time in a project. Another one is refused
  (`already_answering`), it doesn't wait unseen.
- An aside is not a run of the project. Code that asks whether one is going uses
  `personRunning` or `runningAgent`, which skip it. Read `status: "processing"`
  directly only to stop, charge or close replies.
- Its ending changes nothing but itself: it doesn't pause or start the queue and
  records no `run_started` or `run_finished`. Every other rule of `endRun` holds:
  charge, live steps, the lost-run sweep.
- It can't write, three times over: its reply is stored in plan mode, which
  decides the tools `processMessage` registers; it gets no integrations; and
  `assertRunWriting` refuses it in the transaction of every file write.
- It passes the checks of any send (access, credits, spend limits, rate limit,
  redaction) and is charged like any run.
- Stop ends the run and an open answer together.
- Later runs read the pair as an ordinary one. An aside without an answer is
  left out of their history: it is no work to go on with.

## Alternatives considered

- **Let the running agent answer.** It reads added messages between two turns,
  which in a swarm can take many minutes, and an answer would end its turn.
- **A separate table for these messages.** Every client, search, the history and
  the usage list would need a second source. With an optional field, an app that
  doesn't know it shows an ordinary pair.
- **Let the second run write behind file locks.** Locks cover single paths, not
  a build that both runs break and repair.

## Consequences

- Two replies of a chat can be `processing`. New code that looks for the running
  one has to skip `aside`.
- `processMessage` still runs at most twice per owner, so an answer waits while
  builds go in two projects. Raise that limit only with its cost in mind.
- The answer describes files that may change while it is written.
