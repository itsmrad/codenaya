"use client";

import { useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronDownIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ConnectionCard } from "@/features/integrations/components/connection-card";
import type { CustomServerPrefill } from "@/features/integrations/community-catalog";
import { IntegrationsDialog } from "@/features/integrations/components/integrations-dialog";
import { ProviderCatalog } from "@/features/integrations/components/provider-catalog";
import { useUserConnections } from "@/features/integrations/hooks/use-integrations";
import { linkedProviderId, SETTINGS_CONNECT_PARAM } from "@/features/integrations/links";

import { SettingsLoading, SettingsRows, SettingsSection } from "./settings-section";

export const IntegrationsSettings = () => {
  const connections = useUserConnections();
  const router = useRouter();
  const pathname = usePathname();
  // `?connect=<providerId>` (see integrationLink) opens that provider's dialog.
  const connectParam = useSearchParams().get(SETTINGS_CONNECT_PARAM);
  const [pickedProviderId, setPickedProviderId] = useState<string>();
  const [prefill, setPrefill] = useState<CustomServerPrefill>();
  const selectedProviderId = pickedProviderId ?? linkedProviderId(connectParam);

  return (
    <>
      <SettingsSection title="Connections" description="Connect a service, then link it to any of your projects.">
        {connections === undefined ? (
          <SettingsLoading>Loading connections...</SettingsLoading>
        ) : connections.length > 0 ? (
          <section aria-label="Your connections">
            <Collapsible>
              <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" size="sm" className="group -ml-2.5">
                  <ChevronDownIcon aria-hidden="true" className="group-data-[state=open]:rotate-180" />
                  Your connections ({connections.length})
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-3">
                <SettingsRows>
                  {connections.map((connection) => <ConnectionCard key={connection._id} connection={connection} />)}
                </SettingsRows>
                <p className="text-sm text-muted-foreground">Removing a connection unlinks it from every project.</p>
              </CollapsibleContent>
            </Collapsible>
          </section>
        ) : null}
      </SettingsSection>
      <SettingsSection title="Browse integrations">
        <ProviderCatalog
          onSelect={(providerId, communityPrefill) => {
            setPickedProviderId(providerId);
            setPrefill(communityPrefill);
          }}
          connectedProviderIds={connections?.map((connection) => connection.providerId)}
        />
      </SettingsSection>
      <IntegrationsDialog
        open={selectedProviderId !== undefined}
        onOpenChange={(open) => {
          if (open) return;
          setPickedProviderId(undefined);
          setPrefill(undefined);
          // Drop the param so closing sticks and a reload doesn't reopen it.
          if (connectParam !== null) router.replace(pathname, { scroll: false });
        }}
        initialProviderId={selectedProviderId}
        initialPrefill={prefill}
      />
    </>
  );
};
