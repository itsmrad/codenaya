import { describe, expect, it } from "vitest";

import { type Todo, liveTodoProgress, todoStateLabel } from "./run-todos";

const todos: Todo[] = [{ title: "Add the form", status: "in_progress" }, { title: "Check it", status: "pending" }];

describe("a run's checklist as shown", () => {
  it("stands in for the live step, unless that step may wait for the user", () => {
    expect(liveTodoProgress(todos, "editFile")).toBe("Step 1 of 2 · Add the form");
    expect(liveTodoProgress(todos, undefined)).toBe("Step 1 of 2 · Add the form");
    for (const tool of ["askUser", "requestEnvVar", "stripe__create"]) expect(liveTodoProgress(todos, tool)).toBeNull();
  });

  it("says that an item an ended run was working on was not finished", () => {
    expect(todoStateLabel("in_progress", true)).toBe("In progress");
    expect(todoStateLabel("in_progress", false)).toBe("Not finished");
    expect(todoStateLabel("done", false)).toBe("Done");
  });
});
