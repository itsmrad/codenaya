"use client";

import { useId, useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useChatSendBlock, useQueueChatMessage } from "@/features/conversations/hooks/use-queue-chat-message";
import { convexErrorMessage } from "@/lib/convex-error";
import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";
import { askGithub } from "../utils/ask-github";

/** Sends the failed checks' output to the agent, as a chat message like any other. */
export const FixFailedChecksButton = ({ projectId }: { projectId: Id<"projects"> }) => {
  const queueChatMessage = useQueueChatMessage();
  const waits = useChatSendBlock(projectId) !== null;
  const [reading, setReading] = useState(false);

  const fix = async () => {
    setReading(true);
    const answer = await askGithub<{ prompt: string }>("/api/github/checks/fix", { projectId }, "Couldn't read the failed checks.");
    setReading(false);
    if (!answer.data) {
      toast.error(answer.error);
      return;
    }
    queueChatMessage({ projectId, text: answer.data.prompt });
    toast.success("Asked the agent to fix the failed checks");
  };

  return (
    <Button size="sm" variant="outline" disabled={reading || waits} onClick={() => void fix()}>
      {reading ? "Reading the checks…" : "Fix the failed checks"}
    </Button>
  );
};

const CHOICES = [
  { value: "0", label: "Off" },
  { value: "1", label: "1 try per push" },
  { value: "2", label: "Up to 2 tries per push" },
];

/** Lets the agent do that by itself for the project's own pull request. Off unless the owner picks a number of tries. */
export const FixFailedChecksSetting = ({ projectId, setting }: {
  projectId: Id<"projects">;
  setting: Doc<"projects">["fixFailedChecks"];
}) => {
  const id = useId();
  const save = useMutation(api.githubSync.setFixFailedChecks);
  return (
    <div className="space-y-1.5">
      <label id={`${id}label`} className="block text-muted-foreground">Fix failed checks by itself</label>
      <Select
        value={String(setting?.tries ?? 0)}
        onValueChange={(value) => {
          save({ projectId, tries: Number(value) as 0 | 1 | 2 }).catch((error) =>
            toast.error(convexErrorMessage(error, "Couldn't save this setting")));
        }}
      >
        <SelectTrigger size="sm" aria-labelledby={`${id}label`} aria-describedby={`${id}hint`} className="w-full min-w-0 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {CHOICES.map(({ value, label }) => <SelectItem key={value} value={value} className="text-xs">{label}</SelectItem>)}
        </SelectContent>
      </Select>
      <p id={`${id}hint`} className="leading-relaxed text-muted-foreground">
        Only for the pull request you send from here. Each try costs credits like a chat message, and its changes go to the same pull request. Waiting for the checks is free.
      </p>
      {setting?.note && <p role="status" className="break-words leading-relaxed">{setting.note}</p>}
    </div>
  );
};
