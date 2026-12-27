import { connection } from "next/server";

import { ClaudePlanSection } from "@/features/agent-machine/components/claude-plan-section";
import { isAgentMachinesEnabled } from "@/features/agent-machine/server/config";
import { AiProvidersSettings } from "@/features/ai-providers/components/ai-providers-settings";
import { chatGptConfig } from "@/features/ai-providers/server/chatgpt/config";
import { PlanLimitsProvider } from "@/features/billing/components/plan-limits";
import { billingRolloutEnabled } from "@/features/billing/server/dodo-config";
import { SettingsHeader } from "@/features/settings/components/settings-header";

// Blocks on the session in the settings layout; see `instant` there.
export const instant = false;

const AiProvidersSettingsPage = async () => {
  // Read the switches per request, not baked in at build.
  await connection();
  return (
    <>
      <SettingsHeader
        title="AI providers"
        description="Bring your own API keys for the models your agent runs on."
      />
      <PlanLimitsProvider restrictFree={billingRolloutEnabled()}>
        <AiProvidersSettings chatGpt={chatGptConfig() !== null} claudePlan={isAgentMachinesEnabled() && <ClaudePlanSection />} />
      </PlanLimitsProvider>
    </>
  );
};

export default AiProvidersSettingsPage;
