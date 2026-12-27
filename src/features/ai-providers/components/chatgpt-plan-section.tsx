"use client";

import { useState } from "react";
import { SiOpenai } from "react-icons/si";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useOAuthPopup } from "@/features/integrations/hooks/use-oauth-popup";
import { SettingsRow, SettingsRows, SettingsSection, SettingsStatus } from "@/features/settings/components/settings-section";
import { cn } from "@/lib/utils";

import type { AiProviderKeySummary } from "../../../../convex/aiProviders";
import { aiProviderRequestError, disconnectChatGpt, testAiProviderKey } from "../hooks/use-ai-providers";
import { CHATGPT_PROVIDER } from "../registry";
import { ManageUsageLink } from "./plan-usage-note";

/** 44 px to touch on a phone. */
const TOUCH = "max-md:h-11 pointer-coarse:h-11";

/** OpenAI's wording and look for its sign-in: black by day, white by night, with its mark. */
const ContinueWithChatGpt = ({ pending, onClick }: { pending: boolean; onClick: () => void }) => (
  <Button
    size="sm"
    data-oai-siwc-button
    disabled={pending}
    onClick={onClick}
    className={cn("bg-black text-white hover:bg-black/85 dark:bg-white dark:text-black dark:hover:bg-white/85", TOUCH)}
  >
    {pending ? <Spinner /> : <SiOpenai aria-hidden="true" />}
    Continue with ChatGPT
  </Button>
);

/** What runs on a plan. It serves no pictures and no voice, and bots are left out (ADR 0025). */
const COVERS = "Chats, app builds and editor suggestions use it, and no Codenaya credits. Pictures, voice typing and bots can't.";

/** The user's ChatGPT account (ADR 0025). `available`: this server has a ChatGPT sign-in. */
export const ChatGptPlanSection = ({ account, available }: { account?: AiProviderKeySummary; available: boolean }) => {
  const { state, error, start } = useOAuthPopup("/api/ai-providers/chatgpt/start");
  // Set by a first sign-in, for OpenAI's note about what happens next. Not by a reconnect.
  const [intro, setIntro] = useState<"none" | "waiting" | "seen">("none");
  const [testing, setTesting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // An account that is connected can always be looked at and disconnected.
  if (!available && !account) return null;

  const connect = () => {
    setIntro(account ? "none" : "waiting");
    void start(CHATGPT_PROVIDER);
  };

  const test = async () => {
    if (!account) return;
    setTesting(true);
    try {
      await testAiProviderKey(account._id);
      toast.success("ChatGPT is working");
    } catch (failure) {
      toast.error(await aiProviderRequestError(failure));
    } finally {
      setTesting(false);
    }
  };

  const disconnect = async () => {
    setDisconnecting(true);
    try {
      const { revoked } = await disconnectChatGpt();
      if (revoked) toast.success("ChatGPT is disconnected");
      else {
        toast.warning("ChatGPT is disconnected here, but OpenAI didn't confirm it. You can also disconnect Codenaya in ChatGPT's settings.");
      }
      setConfirmOpen(false);
    } catch (failure) {
      toast.error(await aiProviderRequestError(failure));
    } finally {
      setDisconnecting(false);
    }
  };

  const ended = account?.status === "invalid";
  const signIn = available && <ContinueWithChatGpt pending={state === "pending"} onClick={connect} />;

  return (
    <SettingsSection title="ChatGPT plan" description="Run the agent with the usage included in your ChatGPT plan.">
      <SettingsRows>
        {account ? (
          <SettingsRow
            label={(
              <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                ChatGPT
                <SettingsStatus state={ended ? "failed" : "done"}>{ended ? "Sign-in ended" : "Connected"}</SettingsStatus>
              </span>
            )}
            help={(
              <div className="space-y-1">
                <p className="[overflow-wrap:anywhere]">{account.maskedPreview}</p>
                <p className={ended ? "text-destructive" : undefined}>
                  {ended ? "Runs that use it fail until you connect it again." : <>{COVERS} <ManageUsageLink /></>}
                </p>
              </div>
            )}
          >
            {ended ? signIn : (
              <Button size="sm" variant="outline" className={TOUCH} aria-label="Test ChatGPT" onClick={() => void test()} disabled={testing}>
                {testing && <Spinner />}
                {testing ? "Testing..." : "Test"}
              </Button>
            )}
            {!ended && available && (
              <Button size="sm" variant="outline" className={TOUCH} onClick={connect} disabled={state === "pending"}>
                {state === "pending" && <Spinner />}
                Reconnect
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setConfirmOpen(true)} className={cn("text-muted-foreground hover:text-destructive", TOUCH)}>
              Disconnect
            </Button>
          </SettingsRow>
        ) : (
          <SettingsRow label="Use your ChatGPT plan" help={COVERS}>{signIn}</SettingsRow>
        )}
      </SettingsRows>
      {state === "error" && error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Dialog open={intro === "waiting" && state === "success"} onOpenChange={(open) => !open && setIntro("seen")}>
        <DialogContent>
          <DialogHeader>
            <SiOpenai aria-hidden="true" className="mb-2 size-7" />
            <DialogTitle>You&apos;re using your ChatGPT plan</DialogTitle>
            <DialogDescription>
              Pick one of its models in the chat, and eligible usage in Codenaya uses your ChatGPT plan. You can manage it in ChatGPT&apos;s settings.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button className="max-sm:h-11" onClick={() => setIntro("seen")}>Got it</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect ChatGPT?</AlertDialogTitle>
            <AlertDialogDescription>
              Codenaya signs out of your ChatGPT account and deletes its access. Runs under way stop. If one of its models is
              your default, new runs go back to Codenaya&apos;s models.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnecting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnecting}
              onClick={(event) => {
                // Stays open while it runs, so the pending state shows.
                event.preventDefault();
                void disconnect();
              }}
            >
              {disconnecting ? "Disconnecting..." : "Disconnect"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
};
