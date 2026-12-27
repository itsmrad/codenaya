"use client";

import { type ReactNode, useState } from "react";
import { PlusIcon, WalletIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SettingsLoading, SettingsRow, SettingsRows, SettingsSection } from "@/features/settings/components/settings-section";

import { useAiPreferences, useAiProviderKeys } from "../hooks/use-ai-providers";
import { CHATGPT_PROVIDER } from "../registry";
import { AddProviderKeyDialog } from "./add-provider-key-dialog";
import { ChatGptPlanSection } from "./chatgpt-plan-section";
import { DefaultModelSelect } from "./default-model-select";
import { ProviderKeyCard } from "./provider-key-card";

/** `chatGpt`: this server can sign users in to ChatGPT. `claudePlan`: the section of another feature, where that is on. */
export const AiProvidersSettings = ({ chatGpt, claudePlan }: { chatGpt: boolean; claudePlan?: ReactNode }) => {
  const allKeys = useAiProviderKeys();
  const chatGptAccount = allKeys?.find(({ provider }) => provider === CHATGPT_PROVIDER);
  const keys = allKeys?.filter(({ provider }) => provider !== CHATGPT_PROVIDER);
  const preferences = useAiPreferences();
  const [dialogOpen, setDialogOpen] = useState(false);

  const openDialog = () => setDialogOpen(true);

  const addButton = (
    <Button size="sm" variant={keys?.length ? "outline" : "default"} onClick={openDialog}>
      <PlusIcon aria-hidden="true" />
      Add key
    </Button>
  );

  return (
    <>
      <Alert>
        <WalletIcon aria-hidden="true" />
        <AlertTitle className="line-clamp-none">
          Using your own key consumes no Codenaya credits
        </AlertTitle>
        <AlertDescription>
          The provider bills you directly. If a key stops working, runs that use
          it fail with a link back here. Codenaya never falls back to its own
          key.
        </AlertDescription>
      </Alert>

      {allKeys && <ChatGptPlanSection account={chatGptAccount} available={chatGpt} />}
      {claudePlan}

      <SettingsSection
        title="API keys"
        description="Keys are encrypted at rest. Only the last four characters are ever shown."
        actions={keys && keys.length > 0 && addButton}
      >
        {keys === undefined ? (
          <SettingsLoading>Loading keys...</SettingsLoading>
        ) : keys.length === 0 ? (
          <SettingsRows>
            <SettingsRow
              label="No API keys yet"
              help="Add a key from OpenRouter, OpenAI, Anthropic or any OpenAI-compatible endpoint to run your agent on it."
            >
              {addButton}
            </SettingsRow>
          </SettingsRows>
        ) : (
          <SettingsRows label="API keys">
            {keys.map((key) => (
              <ProviderKeyCard key={key._id} providerKey={key} />
            ))}
          </SettingsRows>
        )}
      </SettingsSection>

      <SettingsSection title="Default model" description="The model new agent runs start with.">
        {allKeys === undefined || preferences === undefined ? (
          <SettingsLoading>Loading models...</SettingsLoading>
        ) : (
          <DefaultModelSelect
            keys={allKeys}
            defaultKeyId={preferences.defaultKeyId}
            defaultModelId={preferences.defaultModelId}
          />
        )}
      </SettingsSection>

      <AddProviderKeyDialog open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
};
