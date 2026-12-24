/** Limits of a question the agent asks during a run (`convex/runQuestions.ts`), shared by the server, the web and the phone. */
export const MAX_QUESTION_LENGTH = 500;
export const MAX_QUESTION_DETAIL_LENGTH = 2_000;
/** The first nine have a number key. */
export const MAX_QUESTION_OPTIONS = 9;
export const MAX_OPTION_LENGTH = 200;
/** An answer in the owner's own words. */
export const MAX_ANSWER_LENGTH = 2_000;

/** The answers to a request for an environment variable. The first one counts only once the variable is saved. */
export const ENV_VAR_SAVED = "saved";
export const ENV_VAR_SKIPPED = "skip";
