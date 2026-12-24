import { type RefObject, useMemo, useState } from "react";
import ky from "ky";
import { KeyRoundIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { MAX_ENV_VARS } from "@/features/integrations/env-keys";
import { useEnvVars } from "@/features/integrations/hooks/use-integrations";
import { type PastedSecret, findPastedSecret, freeEnvName, withoutSecret } from "@/features/integrations/pasted-secret";
import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";

import type { Id } from "../../../../convex/_generated/dataModel";
import { readChatDraft, updateChatDraft } from "../store/chat-drafts";

interface ComposerSecretNoteProps {
  projectId: Id<"projects">;
  draftKey: string;
  text: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

/** A line above the text when it holds a key: one press moves it to the environment variables and leaves its name. */
export const ComposerSecretNote = ({ text, ...props }: ComposerSecretNoteProps) => {
  const secret = useMemo(() => findPastedSecret(text), [text]);
  return secret && <SecretNote {...props} secret={secret} />;
};

const SecretNote = ({ projectId, draftKey, textareaRef, secret }: Omit<ComposerSecretNoteProps, "text"> & { secret: PastedSecret }) => {
  const envVars = useEnvVars(projectId);
  const [saving, setSaving] = useState(false);
  const name = freeEnvName(secret.name, new Set(envVars?.map(({ key }) => key)));
  const full = envVars !== undefined && envVars.length >= MAX_ENV_VARS;

  const store = async () => {
    setSaving(true);
    try {
      await ky.post("/api/env-vars", {
        json: { projectId, key: name, value: secret.value },
        timeout: SERVER_ROUTE_TIMEOUT_MS,
        retry: 0,
      });
      // What is typed by now: the user can go on writing meanwhile.
      updateChatDraft(draftKey, { text: withoutSecret(readChatDraft(draftKey).text, secret, name) });
      toast.success(`Stored as ${name}`);
      // The button unmounts; keep focus in the composer.
      textareaRef.current?.focus();
    } catch {
      // Not the error itself: it holds the request, and that the key.
      toast.error("The key could not be stored. Try again, or add it under Environment variables.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div role="status" className="flex w-full flex-wrap items-center gap-x-2 gap-y-1.5 pt-2 pl-3.5 pr-1.5 text-[13px] text-muted-foreground">
      <KeyRoundIcon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 basis-48">
        {full
          ? "This message holds a key, and the project has no room for another variable. Take the key out to send it."
          : "This message holds a key. Store it as an environment variable, and only its name stays here."}
      </span>
      {!full && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="max-w-full max-md:h-11 pointer-coarse:h-11"
          disabled={saving || envVars === undefined}
          onClick={() => void store()}
        >
          <span className="truncate">{saving ? "Storing…" : `Store as ${name}`}</span>
        </Button>
      )}
    </div>
  );
};
