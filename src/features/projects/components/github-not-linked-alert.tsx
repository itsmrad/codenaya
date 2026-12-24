"use client";

import Link from "next/link";
import { useUser } from "@clerk/nextjs";
import { FaGithub } from "react-icons/fa";

import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { ACCOUNT_SETTINGS_URL } from "@/features/settings/nav";

import { githubLink } from "../utils/github-link";

/** For a refusal with `GITHUB_NOT_LINKED`: why there is no usable GitHub sign-in, and the way to get one. */
export const GithubNotLinkedAlert = ({
  description = "Connect your GitHub account in your account settings, then try again.",
  onConnect,
}: {
  description?: string;
  /** Runs as the link to the settings is followed. */
  onConnect?: () => void;
}) => {
  const { user } = useUser();
  const { connected, problem } = githubLink(user?.externalAccounts ?? []);

  return (
    <Alert>
      <FaGithub className="size-4" />
      <AlertTitle>
        {connected ? "GitHub needs to be connected again" : problem ? "GitHub didn't connect" : "GitHub account not connected"}
      </AlertTitle>
      <AlertDescription>
        <p>
          {connected
            ? "GitHub no longer accepts the saved sign-in. In your account settings, remove GitHub under Connected accounts and connect it again."
            : problem ?? description}
        </p>
        <Button asChild size="sm" className="mt-2">
          <Link href={ACCOUNT_SETTINGS_URL} onClick={onConnect}>
            {connected ? "Open account settings" : "Connect GitHub"}
          </Link>
        </Button>
      </AlertDescription>
    </Alert>
  );
};
