"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { useUser } from "@clerk/nextjs";
import { FaGithub } from "react-icons/fa";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { githubLink } from "../utils/github-link";
import { hasPendingImport } from "../utils/pending-import";

const subscribe = () => () => {};

/** On the account page, where GitHub sends the user back: the way on after linking it, or after a failed attempt. */
export const GithubLinkNotice = () => {
  const { user } = useUser();
  const importWaits = useSyncExternalStore(subscribe, hasPendingImport, () => false);
  const { connected, problem } = githubLink(user?.externalAccounts ?? []);
  if (!problem && !(connected && importWaits)) return null;

  return (
    <Alert role="status">
      <FaGithub className="size-4" />
      <AlertTitle>{problem ? "GitHub didn't connect" : "GitHub is connected"}</AlertTitle>
      <AlertDescription>
        <p>{problem ?? "The repository you wanted to import is waiting on the dashboard."}</p>
        {!problem && (
          <Button asChild size="sm" className="mt-2">
            <Link href="/">Continue the import</Link>
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
};
