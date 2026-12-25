"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Trash2Icon } from "lucide-react";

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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { convexErrorMessage } from "@/lib/convex-error";

import { AI_PROVIDERS, IMAGES_PER_RUN_OPTIONS } from "../registry";
import {
  aiProviderRequestError,
  testAiProviderKey,
  useRemoveAiProviderKey,
  useSetImagesPerRun,
} from "../hooks/use-ai-providers";
import type { AiProviderKeySummary } from "../../../../convex/aiProviders";

/** Each status carries its own text so it never relies on colour alone. */
const STATUS_BADGES: Record<
  AiProviderKeySummary["status"],
  { label: string; className: string }
> = {
  active: {
    label: "Active",
    className:
      "border-success/30 bg-success-surface text-success",
  },
  invalid: {
    label: "Invalid",
    className:
      "border-destructive/30 bg-destructive-surface text-destructive",
  },
};

interface ProviderKeyCardProps {
  providerKey: AiProviderKeySummary;
}

/** Off until the user picks a number: each picture costs them money at their provider. */
const PicturesPerRun = ({ providerKey }: ProviderKeyCardProps) => {
  const setImagesPerRun = useSetImagesPerRun();
  const [saving, setSaving] = useState(false);
  const id = useId();

  const handleChange = async (value: string) => {
    setSaving(true);
    try {
      await setImagesPerRun({ keyId: providerKey._id, imagesPerRun: Number(value) });
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to change the pictures per run"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ItemFooter className="flex-wrap border-t pt-3">
      <div className="min-w-56 flex-1 space-y-1">
        <Label htmlFor={id}>Pictures per run</Label>
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          The agent can make pictures for your app with this key.{" "}
          {AI_PROVIDERS[providerKey.provider].label} bills you for each one.
        </p>
      </div>
      <Select
        value={String(providerKey.imagesPerRun ?? 0)}
        onValueChange={(value) => void handleChange(value)}
        disabled={saving}
      >
        <SelectTrigger id={id} size="sm" aria-describedby={`${id}-help`} className="w-20">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="popper">
          {IMAGES_PER_RUN_OPTIONS.map((option) => (
            <SelectItem key={option} value={String(option)}>
              {option || "Off"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </ItemFooter>
  );
};

export const ProviderKeyCard = ({ providerKey }: ProviderKeyCardProps) => {
  const removeKey = useRemoveAiProviderKey();

  const [testing, setTesting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { label, provider, maskedPreview, status, lastTestedAt } = providerKey;
  const badge = STATUS_BADGES[status];
  const providerLabel = AI_PROVIDERS[provider].label;

  const handleTest = async () => {
    setTesting(true);
    try {
      // The new status and test time arrive through the live `list` query.
      await testAiProviderKey(providerKey._id);
      toast.success(`${label} is working`);
    } catch (error) {
      toast.error(await aiProviderRequestError(error));
    } finally {
      setTesting(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await removeKey({ keyId: providerKey._id });
      toast.success(`Removed ${label}`);
      setConfirmOpen(false);
    } catch (error) {
      toast.error(convexErrorMessage(error, "Unable to remove this key"));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Item role="listitem" aria-label={label} variant="outline" size="sm">
      {/* Wide enough that the actions wrap below the details on phones. */}
      <ItemContent className="min-w-56">
        <ItemTitle className="w-full min-w-0">
          <span className="truncate" title={label}>
            {label}
          </span>
          <Badge className={badge.className}>{badge.label}</Badge>
        </ItemTitle>
        <ItemDescription className="flex flex-wrap gap-x-2 gap-y-0.5">
          <span>{providerLabel}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{maskedPreview}</span>
          {lastTestedAt !== undefined && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Tested {formatDistanceToNow(lastTestedAt, { addSuffix: true })}
              </span>
            </>
          )}
        </ItemDescription>
        {providerKey.baseUrl && (
          <ItemDescription
            className="truncate font-mono text-xs"
            title={providerKey.baseUrl}
          >
            {providerKey.baseUrl}
          </ItemDescription>
        )}
        {/* A key is only marked invalid when the provider rejected it. */}
        {status === "invalid" && (
          <p className="text-xs text-destructive">
            {providerLabel} rejected this key. Runs that use it fail until you
            replace it.
          </p>
        )}
      </ItemContent>

      <ItemActions>
        <Button
          size="sm"
          variant="outline"
          aria-label={`Test ${label}`}
          onClick={() => void handleTest()}
          disabled={testing}
        >
          {testing && <Spinner />}
          {testing ? "Testing..." : "Test"}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Delete ${label}`}
          onClick={() => setConfirmOpen(true)}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </ItemActions>

      {AI_PROVIDERS[provider].imageModel && <PicturesPerRun providerKey={providerKey} />}

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {label}?</AlertDialogTitle>
            <AlertDialogDescription>
              The stored key is deleted and cannot be recovered. If it is your
              default, new runs go back to Codenaya&apos;s models.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                // Stay open while the mutation runs so the pending state shows.
                e.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Item>
  );
};
