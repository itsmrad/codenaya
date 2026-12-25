"use client";

import { useLayoutEffect } from "react";
import { Allotment } from "allotment";

import { useIsCompact } from "@/hooks/use-mobile";
import { useProjectCommands } from "@/lib/command-palette";
import { ConversationSidebar } from "@/features/conversations/components/conversation-sidebar";
import { ProjectIntegrationsProvider } from "@/features/integrations/components/project-integrations-context";

import { useMarkProjectSeen } from "../hooks/use-project-marks";
import { usePaneShare } from "../hooks/use-pane-share";
import { useChatPanelStore } from "../store/use-chat-panel-store";
import { loadIdeLayout, saveIdeLayout } from "../utils/ide-session";
import { Panes } from "./panes";

import { Id } from "../../../../convex/_generated/dataModel";

// Narrower than this the chat is unusable, so the pane snaps shut (at half this
// width, Allotment's snap rule) and the toolbar's "Show chat panel" reopens it.
const MIN_SIDEBAR_WIDTH = 320;
const MAX_SIDEBAR_WIDTH = 800;
const DEFAULT_CONVERSATION_SIDEBAR_WIDTH = 400;
const DEFAULT_MAIN_SIZE = 1040;

export const ProjectIdLayout = ({
  children,
  projectId,
}: {
  children: React.ReactNode;
  projectId: Id<"projects">;
}) => {
  // Phones and tablets get a tabbed layout instead: ProjectIdView renders the
  // chat as one of its full-size tabs, so the side-by-side panes are skipped.
  const isCompact = useIsCompact();
  useMarkProjectSeen(projectId);
  const { isHidden: isChatHidden, setHidden: setChatHidden } = useChatPanelStore();
  useProjectCommands({
    "toggle-chat": isCompact ? null : () => setChatHidden(!useChatPanelStore.getState().isHidden),
  });
  // A project opens with the chat showing, unless the user closed it in this one.
  // Before the first paint, so a closed panel doesn't flash.
  useLayoutEffect(() => {
    setChatHidden(loadIdeLayout(projectId).chatHidden ?? false);
    return useChatPanelStore.subscribe(({ isHidden }) => saveIdeLayout(projectId, { chatHidden: isHidden }));
  }, [projectId, setChatHidden]);
  const chatPane = usePaneShare(projectId, "chatShare", [DEFAULT_CONVERSATION_SIDEBAR_WIDTH, DEFAULT_MAIN_SIZE]);

  return (
    <ProjectIntegrationsProvider projectId={projectId}>
      <div className="w-full h-dvh flex flex-col bg-background">
        <div className="flex-1 min-h-0 flex overflow-hidden" onDoubleClick={chatPane.onDoubleClick}>
        {/* One tree at every width: swapping it for a plain div below the compact
            breakpoint remounted the project view, and its preview booted a new sandbox (#777). */}
        <Panes
          className="flex-1"
          {...chatPane.panes}
          // Dragging the chat shut hides it like "Toggle chat panel" does.
          onVisibleChange={(index, visible) => {
            if (index === 0) setChatHidden(!visible);
          }}
        >
          <Allotment.Pane
            snap
            visible={!isCompact && !isChatHidden}
            minSize={MIN_SIDEBAR_WIDTH}
            maxSize={MAX_SIDEBAR_WIDTH}
            preferredSize={DEFAULT_CONVERSATION_SIDEBAR_WIDTH}
          >
            <div data-chat-pane className="h-full bg-sidebar border-r flex flex-col overflow-hidden relative">
              {/* Compact widths show the chat as a tab inside ProjectIdView instead. */}
              {!isCompact && <ConversationSidebar projectId={projectId} />}
            </div>
          </Allotment.Pane>
          <Allotment.Pane>
            <div className="h-full flex flex-col relative overflow-hidden">
              {children}
            </div>
          </Allotment.Pane>
        </Panes>
        </div>
      </div>
    </ProjectIntegrationsProvider>
  );
};
