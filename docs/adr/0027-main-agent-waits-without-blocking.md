# 0027. A swarm's main agent waits for its helpers without blocking the chat

- Status: Accepted
- Date: 2026-12-27
- Related: ADR 0013 (swarm), ADR 0020 (message queue), ADR 0011 (credits), ADR 0024 (answers beside a run)

## Context

`delegateTasks` awaited every worker inside one tool call (ADR 0013). For as long as the
slowest worker took, up to 9 minutes and 25 with a sub-orchestrator, the main agent could
not say what it had started, read a message the user added (ADR 0020 delivers those between
two turns) or react to a worker that failed early.

## Decision

- **Delegating returns at once.** `delegateTasks` creates the rows and sends one
  `agent-task/run` event per task, with an id, so a retry starts nothing twice. The main agent
  tells the user who builds what and ends its turn.
- **It waits without a model.** While a helper is out, a turn that ends in words does not end
  the run. The run waits for a `swarm/news` event of its message. Three things send one: a
  helper that ended, a user message added to the run, and the wait itself (next point). Then
  the main agent takes a turn, which should be short, and the run waits again.
- **The event is only a bell; the database holds the news.** Each wait starts together with a
  look at the database, and that look rings the bell itself if something is already there. So
  news from before the wait is found, a doubled event wakes for nothing and costs nothing, and
  two reports at once are read in one turn. A wait lasts 60 seconds at most, so a lost event
  delays news by that much.
- **Reports are stored until read.** A helper's row keeps how it ended, what it wrote and the
  turn that read it (`readInTurn`), so a replayed turn reads the same reports again.
- **Reports are data.** They reach the model under a note that says the user did not write
  them and that they give no new permissions. They are never stored as a user message. The
  tools and guards of the main agent are the same before and after one.
- **A running helper's files are closed to the main agent.** Every write tool refuses paths a
  running helper owns, and `checkBuild` is refused until all have reported. If the user asks
  for a change in such files, the agent says that it comes when that helper has reported, and
  makes it then. A stopped helper keeps its files until its worker has confirmed that it
  ended, because its last step may still write.
- **The build check runs once, at the end**, when all helpers have reported, through the same
  gate as before.
- **The chat shows it.** Each top-level helper that ends adds one line to the reply
  ("Menu page finished", "failed", "stopped"), a step with the helper's `agentTaskId`, so the
  interface can link it and it is there after a reload.

### Limits

- **Steps.** The main agent keeps its 40 turns (ADR 0013) for its own work. Turns that began
  while helpers were out are added on top, up to 100 in all.
- **Wake-ups.** After 30 such turns it is woken only when all helpers have reported. Messages
  sent after that wait until then. The user can still stop the run or use "Ask now".
- **Time.** Each wait ends helpers that are past their time limit (as before: 9 minutes, 25
  for a sub-orchestrator, counted from delegation) and records them as failed. So the longest
  wait is bounded, and it uses 2 Inngest steps a minute.
- **Liveness.** Each look writes the run's heartbeat, so the stalled notice and the lost-run
  sweep work unchanged.
- **Cost.** Waiting calls no model and charges nothing. A swarm makes one more call to say
  what it started, one for each report except the last, and one for each user message. The
  project's credit limit for a run is checked after every wait, helpers included.

### What stays or changes elsewhere

- **Stop during a wait ends everything.** `message/cancel` ends the waiting run and its
  helpers, as it did during the tool call. If that event is lost, the next look finds the
  reply ended and the run stops there.
- **Sub-orchestrators still await their workers** with `step.invoke`: nobody talks to them, so
  a wait there blocks no one. Their workers report to them and add no line to the chat.
- **Runs on the user's own key** work the same. There the extra calls are on that key.
- **"Ask now" (ADR 0024) stays**, for Build runs and for questions that should not reach the
  main agent. During a swarm, Enter sends the message to the main agent by default; the choice
  is remembered apart from the one for other runs.
- **A run that is going during the deploy** has its worker calls recorded as `step.invoke`. It
  finds a plain list of tasks in its recorded step, takes the old path and ends as it started.

## Alternatives considered

- **End the run after delegating and start a new one for each piece of news.** Every reader of
  `processing` (the queue, Stop, charging, checkpoints, the preview) would need to know a run
  that is made of several, and each start would load the project again.
- **Ask the database on a timer.** Either slow to answer, or thousands of steps.
- **Let "Ask now" answer during a swarm.** It only reads: it can't pass a wish on to the agent
  that integrates.
- **Let the main agent write a running helper's files behind a lock.** A lock orders two
  writes, it doesn't stop the helper from writing its own version over the user's change.

## Consequences

- A message during a swarm is read when the turn that is going ends, normally within seconds.
- The main agent is asked more often, so a weak model can talk too much. The prompt asks for a
  sentence, and the caps above bound it.
- Code that ends an `agentTasks` row must send `swarm/news`, or the main agent hears of it up
  to 60 seconds later.
- Helpers can't yet send a message before their report, and the main agent can't yet correct or
  stop one. That builds on the same bell and is the next step.
