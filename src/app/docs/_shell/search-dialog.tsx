"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { useLandingTheme } from "@/components/landing/landing-theme";
import { Command, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import type { DocsSearchEntry } from "./content";
import { searchDocs } from "./search";

type SearchDialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

export const SearchDialog = ({ open, onOpenChange }: SearchDialogProps) => {
  const router = useRouter();
  const { theme } = useLandingTheme();
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<DocsSearchEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open || entries) return;
    let current = true;
    fetch("/docs/search.json")
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((loaded: DocsSearchEntry[]) => current && setEntries(loaded))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [open, entries]);

  const results = entries ? searchDocs(entries, query) : [];
  const message = failed
    ? "Search couldn't load. Close this and try again."
    : !entries
      ? "Loading…"
      : query.trim()
        ? `Nothing found for “${query.trim()}”.`
        : "Type a word, such as “preview” or “key”.";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setFailed(false);
        onOpenChange(next);
      }}
    >
      <DialogContent className={cn("top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 text-foreground sm:max-w-xl", theme)}>
        <DialogTitle className="sr-only">Search docs</DialogTitle>
        <DialogDescription className="sr-only">Search the text of every docs page</DialogDescription>
        <Command shouldFilter={false} className="**:data-[slot=command-input-wrapper]:h-13">
          <CommandInput placeholder="Search the docs" value={query} onValueChange={setQuery} className="text-base" />
          <CommandList className="max-h-[min(60vh,28rem)] p-2">
            {results.length === 0 && (
              <p role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">
                {message}
              </p>
            )}
            {results.map(({ slug, page, heading, id, snippet }) => {
              const href = `/docs${slug && `/${slug}`}${id ? `#${id}` : ""}`;
              return (
                <CommandItem
                  key={href}
                  value={href}
                  onSelect={() => {
                    onOpenChange(false);
                    router.push(href);
                  }}
                  className="flex-col items-start gap-0.5 rounded-md px-3 py-2.5"
                >
                  <span className="font-medium">
                    {page}
                    {heading && <span className="font-normal text-muted-foreground"> / {heading}</span>}
                  </span>
                  <span className="line-clamp-2 text-[13px] text-muted-foreground">{snippet}</span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
};
