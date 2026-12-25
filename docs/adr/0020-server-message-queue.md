# 0020. Messages sent during a run wait on the server

- Status: Accepted
- Date: 2026-12-24
- Related: #257; ADR 0001 (ownership checks), ADR 0011 (credits), ADR 0017 (bots)

## Context

A message sent while a run was going cancelled that run. The web chat avoided
this by holding one message in the browser. It was lost with the tab, could not
carry pictures, and other clients (the phone app, an old tab, another chat of
the same project) still cancelled the run.

## Decision

- `queuedMessages` holds what waits, one row per message. `convex/messageQueue.ts`
  owns the table.
- `messageQueue.send` is the one place a person's run begins. In one transaction
  it either stores the message as waiting, because a run is going in the
  project, or creates both messages and deletes the waiting row. So a project has
  at most one run, and a waiting message starts at most once, whatever
  is repeated: a tab, a step, an ending.
- Nothing a person sends cancels a run, theirs or a bot's. Only Stop does.
- `sendMessage` (`src/features/conversations/server/send-message.ts`) is behind
  both POST /api/messages and a waiting message's turn, so model access, credits,
  rate limits, redaction and ownership are checked again when it starts.
- `processMessage` starts the next message after it stored its reply. A refusal
  pauses the queue with its reason. It is not tried again by itself.
- Whether the queue goes on is decided where the run ends (`endRun`). It pauses
  after Stop, an error, a stuck run, a reached limit and a lost run: the next
  request may no longer make sense. It goes on when the only problem is a build
  nobody could check (`buildUnchecked`), or the queue would stop after every run
  in a project without a build sandbox. After a bot's run it always goes on
  (ADR 0017): the message is not about that run.
- Pausing marks the rows that wait at that moment. A message sent later waits
  for its own run. "Send now" starts one paused message, or lets it wait again
  while a run is going.
- If nothing starts the next message within 90 seconds, the queue pauses.
- A message sent while the project is being imported waits the same way, because
  an import starts by deleting every file. The import job starts the first one
  when it is done. A failed import pauses the queue with its reason. With a bot's
  run going too, the message starts once both are over.

### Adding to the work of the run that is going

- POST /api/messages takes `delivery`: "after" (the default) or "steer". A
  steered message names the running reply (`queuedMessages.steer`). With no run
  going in its chat, "steer" changes nothing.
- The run looks for these messages in the step that already starts each turn, so
  a replay reads the same ones and no step is added. `messageQueue.readSteers`
  moves each from the queue into the chat in one transaction. The run says which
  it got last, so one whose answer was lost is given again next turn.
- In the chat it is a user message with `steeredInto`, the reply that read it.
  `getMessages` puts it before that reply, so an app that doesn't know the field
  still finds the reply last. Later runs read it as part of that request.
- `endRun` puts what the run did not read first in the queue. It then follows
  the same rules as the rest: it starts next, or waits for the user.
- The run keeps its model, mode and tools. A message with pictures its model
  can't read stays for the next run. The last turn, which has no tools, reads
  nothing. Swarm workers don't read them, the main agent does.
- A steered message is text for the model. It answers no approval and opens no
  file lock.

## Alternatives considered

- **Keep the queue in the browser and allow more messages.** Needs an open tab,
  and does nothing for the other clients.
- **Waiting messages as `messages` rows with a new status.** Every reader of the
  chat (history, checkpoints, the phone app in the stores) would have to learn to
  skip them.
- **Let Inngest hold the events.** The user could not see, edit or reorder them,
  and their checks would have run too early.
- **A paused flag on the project.** Every project query re-runs when that row
  changes (ADR 0008), and a message sent after Stop would inherit the pause.

- **A steered message as a step of the run.** Steps are cut in length and
  dropped from long runs, and later runs don't read them.

## Consequences

- A lost run holds the project until the lost-run sweep or Stop, because a new
  message no longer cancels it.
- Convex must be deployed before Next.js: the routes need `messageQueue`.
- An app version that doesn't know the queue shows nothing until the message starts.
