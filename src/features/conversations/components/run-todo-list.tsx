import { Glyph } from "@/components/glyph/glyph";

import { type Todo, todoStateLabel } from "../run-todos";

/**
 * A run's task checklist (#257). Not a live region: a screen reader reads it when
 * the user goes to it, not at every tick. In an ended run an item still being
 * worked on says it was not finished.
 */
export const RunTodoList = ({ todos, live }: { todos: Todo[]; live: boolean }) => (
  <ul aria-label="Tasks" className="mt-1 mb-2 space-y-0.5 text-[13.5px]/[19px]">
    {todos.map(({ title, status }, index) => (
      <li key={index} className="flex items-start gap-2">
        <span aria-hidden="true" className="flex h-[19px] w-3.75 shrink-0 items-center justify-center">
          {status === "done" ? (
            <Glyph name="done" size={15} className="text-success" />
          ) : status === "in_progress" && live ? (
            <Glyph name="running" size={15} animate className="text-brand-text" />
          ) : (
            <span className="size-2 rounded-full border border-muted-foreground" />
          )}
        </span>
        <span className={status === "done" ? "text-muted-foreground [overflow-wrap:anywhere]" : "[overflow-wrap:anywhere]"}>
          <span className="sr-only">{todoStateLabel(status, live)}: </span>
          {title}
        </span>
      </li>
    ))}
  </ul>
);
