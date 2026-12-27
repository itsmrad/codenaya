import type { TextMessage } from "@inngest/agent-kit";

import type { HistoryMessage } from "./trim-file-history";

/** A message that came between a run's turns; it stands before the turn with index `before`. */
export interface AddedTurnMessage { before: number; message: TextMessage }

/** A run's turns with the messages that came between them in their places, the same in every later call. */
export const withAddedMessages = (history: HistoryMessage[], added: AddedTurnMessage[]): HistoryMessage[] =>
  added.length === 0 ? history : [
    ...history.flatMap((message, index) => [...added.filter(({ before }) => before === index).map((entry) => entry.message), message]),
    ...added.filter(({ before }) => before >= history.length).map((entry) => entry.message),
  ];
