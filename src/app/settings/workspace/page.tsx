import { connection } from "next/server";

import { AgentMachinesSettings } from "@/features/agent-machine/components/agent-machines-settings";
import { isAgentMachinesEnabled } from "@/features/agent-machine/server/config";
import { SettingsHeader } from "@/features/settings/components/settings-header";
import { WorkspaceSettings } from "@/features/settings/components/workspace-settings";

// Blocks on the session in the settings layout; see `instant` there.
export const instant = false;

const WorkspaceSettingsPage = async () => {
  // The switch is the running server's, not the build's.
  await connection();
  return (
    <>
      <SettingsHeader
        title="Workspace"
        description="How every project opens, on any device you sign in on."
      />
      <WorkspaceSettings />
      {isAgentMachinesEnabled() && <AgentMachinesSettings />}
    </>
  );
};

export default WorkspaceSettingsPage;
