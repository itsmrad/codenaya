"use client";

import { useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { EyeIcon, SearchIcon, ServerCogIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { filterProviders, listVisibleProviders, offeredAuthModes } from "../catalog";
import type { CustomServerPrefill } from "../community-catalog";
import type { IntegrationAuthMode } from "../types";
import { CatalogTile, TileChip } from "./catalog-tile";
import { CommunityCatalog } from "./community-catalog";

/**
 * Sentinel provider id for a user-supplied MCP endpoint.
 *
 * The catalog only describes providers we have verified, so "custom" cannot
 * live there. `/api/integrations/connect` recognises the same literal and
 * requires a `serverUrl` alongside it.
 */
export const CUSTOM_PROVIDER_ID = "custom";

export const supportsApiKey = (authModes: readonly IntegrationAuthMode[]) =>
  authModes.includes("api_key");

export const supportsOAuth = (authModes: readonly IntegrationAuthMode[]) =>
  authModes.includes("oauth");

const authModeLabel = (authModes: readonly IntegrationAuthMode[]) => {
  if (authModes.includes("none")) return "No sign-in";
  if (supportsOAuth(authModes) && supportsApiKey(authModes)) return "OAuth · API key";
  return supportsApiKey(authModes) ? "API key" : "OAuth";
};

interface ProviderCatalogProps {
  /** A prefill is passed only for a community server, which opens the custom form. */
  onSelect: (providerId: string, prefill?: CustomServerPrefill) => void;
  connectedProviderIds?: readonly string[];
}

export const ProviderCatalog = ({
  onSelect,
  connectedProviderIds = [],
}: ProviderCatalogProps) => {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string>();
  const catalogId = useId();
  const categoryRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    categoryRow.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [category]);
  const categories = [...new Set(listVisibleProviders().map((provider) => provider.category))];
  const providers = filterProviders(query, category);

  return (
    <div className="min-w-0 w-full max-w-full space-y-3">
      <div className="relative min-w-0 w-full max-w-full">
        <SearchIcon aria-hidden="true" className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search integrations"
          placeholder="Search providers or capabilities…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-9"
        />
      </div>
      {/* Fades at the right edge, so a cut name shows that the row goes on. */}
      <div role="group" aria-label="Integration categories" ref={categoryRow} className="flex min-w-0 w-full max-w-full flex-nowrap gap-1.5 overflow-x-auto p-1 pr-9 mask-r-from-[calc(100%-2rem)]">
        {[undefined, ...categories].map((value) => (
          <Button
            key={value ?? "all"}
            type="button"
            variant={category === value ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={category === value}
            onClick={() => setCategory(value)}
            onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" })}
            className="h-8 shrink-0 rounded-full px-3 text-xs"
          >
            {value ?? "All"}
          </Button>
        ))}
      </div>
      <p role="status" className="text-xs text-muted-foreground">
        {providers.length} {providers.length === 1 ? "integration" : "integrations"}
      </p>
      {providers.length > 0 ? (
        <ul aria-label="Integration providers" className="grid w-full min-w-0 max-w-full grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]">
          {providers.map((provider) => {
            const action = connectedProviderIds.includes(provider.id) ? "Manage" : "Connect";
            return (
              <CatalogTile
                key={provider.id}
                idPrefix={`${catalogId}-${provider.id}`}
                name={provider.displayName}
                label={`${action} ${provider.displayName}`}
                description={provider.description}
                icon={<Image src={provider.logo} alt="" width={24} height={24} className="size-6 shrink-0 dark:invert" />}
                meta={(
                  <>
                    <TileChip>{authModeLabel(offeredAuthModes(provider))}</TileChip>
                    {provider.supportsReadOnly && (
                      <TileChip><EyeIcon aria-hidden="true" className="mr-1 inline size-2.5" />Read-only capable</TileChip>
                    )}
                  </>
                )}
                action={action}
                onSelect={() => onSelect(provider.id)}
              />
            );
          })}
        </ul>
      ) : (
        <div className="rounded-lg border border-dashed p-5 text-center text-sm text-muted-foreground">
          <p>No integrations match your filters.</p>
          <Button type="button" variant="link" size="sm" onClick={() => { setQuery(""); setCategory(undefined); }}>
            Clear filters
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <p>Connect a service to give your agent its tools.</p>
        <Button type="button" variant="ghost" size="sm" onClick={() => onSelect(CUSTOM_PROVIDER_ID)} className="text-xs">
          <ServerCogIcon aria-hidden="true" /> Custom MCP server
        </Button>
      </div>
      <CommunityCatalog onSelect={(prefill) => onSelect(CUSTOM_PROVIDER_ID, prefill)} />
    </div>
  );
};
