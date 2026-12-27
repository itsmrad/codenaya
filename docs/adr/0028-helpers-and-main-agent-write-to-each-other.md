# 0028. A swarm's helpers and its main agent write to each other while they work

- Status: Accepted
- Date: 2026-12-27
- Related: ADR 0027 (the main agent waits without blocking), ADR 0013 (swarm)

## Context

Since ADR 0027 the main agent is awake for news while its helpers work, but a helper could say
something only in its final report, and the main agent could not reach a helper at all. A wrong
shared type was found out about by every helper alone, and a user's correction waited until the
helper had finished the part it was about.

## Decision

- **A message lies on the helper's row** (`agentTasks.mail`) until a turn of the other side has
  read it, with that turn's number, like the reports of ADR 0027. So a lost or doubled event
  loses and repeats nothing, and a replayed turn reads the same.
- **Helper to main agent: `messageOrchestrator`.** A short message or question. It rings the bell
  of ADR 0027, and the main agent reads it in a short turn.
- **Main agent to helper: `messageHelper`.** An answer or a correction. The helper reads it before
  its next turn.
- **Nobody waits for an answer.** A helper goes on with what doesn't depend on it, or takes the
  most likely reading and names it in its report. Waiting would use up its time limit, and two
  sides that wait for each other would stand still.
- **What a helper ended without reading is in its report**, and the main agent does it itself.
- **The main agent can stop a helper: `stopHelper`.** The same stop the owner has: the step that is
  going finishes, a sub-orchestrator's workers stop too, and the files are free once the worker has
  ended. The report says who stopped it, because a part the user stopped must stay undone, and one
  the main agent stopped may still be built.
- **Only the user can decide?** A helper asks the user with `askUser`, as before. The main agent
  asks in its reply, and passes the answer on with `messageHelper`.
- **The chat shows each message** as one line that opens the helper's window: "Menu page asks: …",
  "To Menu page: …".

### Limits

- **Per helper.** Two messages from each, three to each, 600 characters each. A third one is
  refused in the helper's own turn and doesn't wake the main agent. The same words again
  are stored once while the first are unread, because the step that sends can run twice.
- **Talk turns.** A helper that writes often doesn't multiply them, because three things bound them:
  - All news that is there is read in one turn, whatever number of helpers and events sent it. So
    messages that arrive during a turn cost one more turn together.
  - A swarm of four sends at most eight messages, so they wake the main agent at most eight times.
  - Each turn while helpers work counts towards the 30 of ADR 0027, with those for reports and for
    the user. After that the main agent is woken only when all have reported, and it reads the
    messages from the time between together with the reports.
- Messages are data. Each side reads them under a note that says who wrote them and that task,
  files and permissions stay as they are. The guards on written paths don't read messages.
- Keys are taken out of a message before it is stored, as it goes into the chat.
- Only between the main agent and the helpers it started itself. A sub-orchestrator awaits its own
  workers and reads nothing meanwhile, so they have no such tool.

### What a talk turn costs

A talk turn sends the whole conversation again, so its price depends on the provider's prompt cache,
which lasts 5 minutes. That is measured, not assumed: the run's row in `creditLedger` holds what the
provider reported as read from the cache (`cacheReadTokens`) and written to it (`cacheWriteTokens`).
A swarm's main agent has its own row, without an `agentTaskId`, and talk turns are part of it.

On the development deployment, 4 swarm runs of November 2026 have these fields. Of the main agent's
1.59 million input tokens, 83% were read from the cache (75% to 90% per run) and 17% written to it.
Those runs still blocked while their helpers worked (ADR 0013). A clearly lower share in runs after
ADR 0027 means that waits outlast the cache. The row holds totals, so it doesn't say which turn
missed.

## Alternatives considered

- **Let helpers write to each other.** Nobody would see the whole, and shared files belong to the
  main agent anyway.
- **Send the text in the event.** An event can be lost, and a turn that is going can't take one.
- **A table for the messages.** They are few, short, and always read with their task.

## Consequences

- A user's correction reaches a running helper at its next turn, instead of after its report.
- A helper in a long model call reads a message only when that call has ended.
- In a run that was going during the deploy of ADR 0027 the main agent reads no messages. The
  helper's report still tells what matters.
