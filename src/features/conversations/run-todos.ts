/** A run's task checklist (#257): what the agent means to do, on its reply as `todos`. */
export const MAX_TODOS = 10;
export const MAX_TODO_TITLE = 80;
export const TODO_TOOL = "updateTodos";

export interface Todo {
  title: string;
  status: "pending" | "in_progress" | "done";
}

/** The list as it may be stored: within the limits, with at most one item being worked on. */
export const clampTodos = (items: Todo[]): Todo[] => {
  let working = false;
  return items.slice(0, MAX_TODOS).map(({ title, status }) => {
    const second = status === "in_progress" && working;
    working ||= status === "in_progress";
    return { title: title.slice(0, MAX_TODO_TITLE), status: second ? "pending" : status };
  });
};

/** "Step 3 of 6 · Add the form" while an item is being worked on, else null. */
export const todoProgress = (todos: Todo[]) => {
  const at = todos.findIndex((todo) => todo.status === "in_progress");
  return at < 0 ? null : `Step ${at + 1} of ${todos.length} · ${todos[at].title}`;
};

/**
 * The progress shown in place of the live step, on the web and on the phone. A
 * question, or a connector call that may wait for an approval, says so itself.
 */
export const liveTodoProgress = (todos: Todo[], tool = "") =>
  tool === "askUser" || tool === "requestEnvVar" || tool.includes("__") ? null : todoProgress(todos);

/** In an ended run an item still being worked on was not finished. */
export const todoStateLabel = (status: Todo["status"], live: boolean) =>
  status === "done" ? "Done" : status === "pending" ? "To do" : live ? "In progress" : "Not finished";
