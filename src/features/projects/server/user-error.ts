import { NonRetriableError } from "inngest";

// Inngest hands `onFailure` a copy of the error renamed "Error". The message is
// the one field it keeps on every path, in and out of `step.run`, so the mark
// goes there.
const MARK = "[for user] ";

/** A final failure whose message is written for the user. */
export const userError = (message: string) => new NonRetriableError(MARK + message);

/** The text of a `userError`. Undefined for anything else, which stays in the logs. */
export const userMessage = ({ message }: Error) =>
  message.startsWith(MARK) ? message.slice(MARK.length) : undefined;
