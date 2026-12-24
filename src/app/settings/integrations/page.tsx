import { connection } from "next/server";

import { SlackCard } from "@/features/chat-apps/components/slack-card";
import { slackSigningSecret } from "@/features/chat-apps/server/slack-app";
import { IntegrationsSettings } from "@/features/settings/components/integrations-settings";
import { SettingsHeader } from "@/features/settings/components/settings-header";

// Blocks on the session in the settings layout; see `instant` there.
export const instant = false;

const IntegrationsSettingsPage = async () => {
  // Read the switch per request, not baked in at build.
  await connection();
  return (
    <>
      <SettingsHeader
        title="Integrations"
        description="Services your agent can use with your credentials."
      />
      <IntegrationsSettings />
      {slackSigningSecret() && <SlackCard />}
    </>
  );
};

export default IntegrationsSettingsPage;
