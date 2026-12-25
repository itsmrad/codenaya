import { useState } from "react";
import { TargetIcon, XIcon } from "lucide-react";
import { toast } from "sonner";

import { PromptInputButton } from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { convexErrorMessage } from "@/lib/convex-error";
import { cn } from "@/lib/utils";

import { goalCreditsLine, goalStatusLine } from "../goal";
import { type ChatGoal, useStopGoal } from "../hooks/use-chat-goal";
import { TOOL_BUTTON } from "./composer-attach-button";
import { ROW, ROW_BUTTON, ROW_ICON_BUTTON } from "./composer-tray";

/** Opens the goal's dialog. The narrowest phones have no room for it beside Send. */
export const GoalButton = ({ onClick }: { onClick: () => void }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <PromptInputButton aria-label="Work until a goal is reached" className={cn(TOOL_BUTTON, "max-[359px]:hidden")} onClick={onClick}>
        <TargetIcon className="size-4" />
      </PromptInputButton>
    </TooltipTrigger>
    <TooltipContent>Work until a goal is reached</TooltipContent>
  </Tooltip>
);

/** The goal that is being worked on, or why it ended, above the composer. */
export const GoalRow = ({ goal, waiting, running, onDismiss }: {
  goal: ChatGoal;
  /** Its next round waits for its turn. */
  waiting: boolean;
  /** One of its rounds is going. */
  running: boolean;
  onDismiss: () => void;
}) => {
  const stopGoal = useStopGoal();
  const [stopping, setStopping] = useState(false);
  const { text, status } = goal;
  const active = status === "active";
  const used = goalCreditsLine(goal);

  const stop = async () => {
    if (stopping) return;
    setStopping(true);
    try {
      await stopGoal({ goalId: goal._id });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Couldn't stop the goal. Try again in a moment."));
    } finally {
      setStopping(false);
    }
  };

  return (
    <section aria-label="Goal" className={ROW}>
      <TargetIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1 py-1">
        <p className="truncate" title={text}>
          <span className="font-medium">Goal:</span> {text}
        </p>
        <p className="text-xs text-muted-foreground">
          <span role="status">
            {goalStatusLine(goal, { waiting, running })}
          </span>
          {used && <span className="tabular-nums"> · {used}</span>}
        </p>
      </div>
      {active ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-disabled={stopping || undefined}
          className={cn(ROW_BUTTON, "shrink-0 text-[13.5px]", stopping && "opacity-50")}
          onClick={() => void stop()}
        >
          Stop goal
        </Button>
      ) : (
        <Button type="button" size="sm" variant="ghost" aria-label="Dismiss" title="Dismiss" className={cn(ROW_ICON_BUTTON, "shrink-0")} onClick={onDismiss}>
          <XIcon className="size-4" />
        </Button>
      )}
    </section>
  );
};
