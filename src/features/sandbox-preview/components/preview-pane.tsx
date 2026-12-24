"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import dynamic from "next/dynamic";
import { ChevronDownIcon } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, underlineTabClassName } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import type { AppActivity } from "../utils/preview-inspector";
import { PreviewConsole, PreviewNetwork } from "./preview-activity";
import { PreviewStatusBadge } from "./preview-terminal-strip";

const PreviewTerminal = dynamic(
  () => import("./preview-terminal").then((mod) => mod.PreviewTerminal),
  {
    ssr: false,
    loading: () => <div className="relative flex-1 min-h-0" />,
  },
);

export type PreviewPaneTab = "logs" | "console" | "network";

const TABS = [
  // Read-only output, so it isn't called a terminal (#480).
  { value: "logs", label: "Logs" },
  { value: "console", label: "Console" },
  { value: "network", label: "Network" },
] as const;

const CONTENT = "flex min-h-0 flex-col";

/** The pane under the preview: the dev server's logs, and what the running app logs and requests. */
export const PreviewPane = ({
  status,
  tab,
  onTabChange,
  onHide,
  logs,
  onClearLogs,
  activity,
  onClearActivity,
  silent,
  canRestart,
  appOrigin,
  onAsk,
}: {
  status: string;
  tab: PreviewPaneTab;
  onTabChange: (tab: PreviewPaneTab) => void;
  onHide: () => void;
  logs: string;
  onClearLogs: () => void;
  activity: AppActivity;
  onClearActivity: (list: keyof AppActivity) => void;
  /** The running page never answered that it can report. */
  silent: boolean;
  /** A restart gives this engine's page a reporter; the in-browser engine always has the newest one. */
  canRestart: boolean;
  appOrigin: string | null;
  /** Sends an error to the chat; null while the agent or the chat is busy. */
  onAsk: ((error: string) => void) | null;
}) => {
  const reduceMotion = useReducedMotion();
  const empty =
    status !== "running"
      ? "Nothing to show until the preview is running."
      : silent
        ? `This preview can't report its messages.${canRestart ? " Restart the preview." : ""}`
        : null;

  return (
    <div className="size-full">
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.15, ease: "easeOut" }}
        className={cn(
          "size-full bg-background border-t overflow-hidden flex flex-col",
          status === "error" && "border-destructive/40",
        )}
      >
        <Tabs
          value={tab}
          onValueChange={(next) => onTabChange(next as PreviewPaneTab)}
          className="min-h-0 flex-1 gap-0"
        >
          <div className="h-9 flex items-center pl-[5px] pr-1.5 text-[12.5px] gap-2 text-muted-foreground border-b shrink-0">
            <TabsPrimitive.List aria-label="Preview output" className="flex h-full shrink-0">
              {TABS.map(({ value, label }) => (
                <TabsPrimitive.Trigger key={value} value={value} className={underlineTabClassName}>
                  {label}
                </TabsPrimitive.Trigger>
              ))}
            </TabsPrimitive.List>
            <PreviewStatusBadge status={status} />
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              aria-expanded={true}
              onClick={onHide}
            >
              Hide logs
              <ChevronDownIcon className="size-3.5" />
            </Button>
          </div>
          <TabsContent value="logs" className={CONTENT}>
            <PreviewTerminal output={logs} onClear={onClearLogs} />
          </TabsContent>
          <TabsContent value="console" className={CONTENT}>
            <PreviewConsole
              messages={activity.messages}
              empty={empty}
              onClear={() => onClearActivity("messages")}
              onAsk={onAsk}
            />
          </TabsContent>
          <TabsContent value="network" className={CONTENT}>
            <PreviewNetwork
              requests={activity.requests}
              appOrigin={appOrigin}
              empty={empty}
              onClear={() => onClearActivity("requests")}
              onAsk={onAsk}
            />
          </TabsContent>
        </Tabs>
      </motion.div>
    </div>
  );
};
