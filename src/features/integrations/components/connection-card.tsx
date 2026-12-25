"use client";

import React from "react";
import Link from "next/link";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Trash2Icon } from "lucide-react";

import { convexErrorMessage } from "@/lib/convex-error";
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { SettingsRow, SettingsStatus } from "@/features/settings/components/settings-section";
import { ConnectApiKeyForm } from "./connect-api-key-form";
import { getProvider } from "../catalog";
import { useConnectionProjects, useDeleteUserConnection } from "../hooks/use-integrations";
import { Id } from "../../../../convex/_generated/dataModel";

/**
 * The shape `useUserConnections()` yields. Declared structurally here rather
 * than imported so this card stays usable for any equivalent summary.
 */
export interface ConnectionSummary {
  _id: Id<"userConnections">;
  providerId: string;
  label: string;
  authMode: "oauth" | "api_key" | "none";
  serverUrl: string;
  status: "active" | "needs_reauth" | "revoked" | "error";
  statusMessage?: string;
  maskedPreview: string;
  scopes: string[];
  tokenExpiresAt?: number;
  lastUsedAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** Every status has its own text, so none relies on colour alone. */
const STATUS_LABELS = {
  active: { state: "done", label: "Active" },
  needs_reauth: { state: "waiting", label: "Needs reauth" },
  revoked: { state: "failed", label: "Revoked" },
  error: { state: "failed", label: "Error" },
} as const satisfies Record<ConnectionSummary["status"], { state: "done" | "waiting" | "failed"; label: string }>;

interface ConnectionCardProps {
  connection: ConnectionSummary;
}

export const ConnectionCard = ({ connection }: ConnectionCardProps) => {
  const deleteConnection = useDeleteUserConnection();
  const projects = useConnectionProjects(connection._id);
  const [reconnectOpen, setReconnectOpen] = React.useState(false);

  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);

  const provider = getProvider(connection.providerId);
  const providerName = provider?.displayName ?? connection.providerId;
  const status = STATUS_LABELS[connection.status];

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const { unlinkedProjects } = await deleteConnection({
        id: connection._id,
      });

      toast.success(
        unlinkedProjects === 0
          ? `Removed ${connection.label}`
          : `Removed ${connection.label} — unlinked from ${unlinkedProjects} ${
              unlinkedProjects === 1 ? "project" : "projects"
            }`
      );
      setConfirmOpen(false);
    } catch (error: unknown) {
      toast.error(convexErrorMessage(error, "Unable to remove this connection"));
    } finally {
      setDeleting(false);
    }
  };

  const statusPill = (
    <span>
      <SettingsStatus state={status.state}>{status.label}</SettingsStatus>
    </span>
  );

  return (
    <div>
      <SettingsRow
        label={(
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <span className="max-w-full truncate">
              {connection.label}
            </span>
            {connection.statusMessage ? (
              <Tooltip>
                <TooltipTrigger asChild>{statusPill}</TooltipTrigger>
                <TooltipContent>{connection.statusMessage}</TooltipContent>
              </Tooltip>
            ) : (
              statusPill
            )}
          </span>
        )}
        help={(
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>{providerName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{connection.maskedPreview}</span>
              <span aria-hidden="true">·</span>
              <span>
                {connection.authMode === "none" ? "No sign-in" : connection.authMode === "oauth" ? "OAuth" : "API key"}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Added{" "}
                {formatDistanceToNow(connection.createdAt, { addSuffix: true })}
              </span>
            </p>
            <p>
              {connection.lastUsedAt === undefined ? "Not used yet" : `Last used ${formatDistanceToNow(connection.lastUsedAt, { addSuffix: true })}`}
            </p>
            <p>Projects{projects?.length === 0 ? ": None. Link from a project's Integrations dialog." : ":"}</p>
            {projects?.map((project) => (
              <p key={project.projectId} className="break-words">
                <Link className="underline" href={`/projects/${project.projectId}`}>{project.name}</Link>
                {" — "}{project.readOnly ? "Read-only" : "Read-write"}{!project.enabled && " (disabled)"}
                {Object.entries(project.providerScope).map(([key, value]) => ` · ${key}: ${Array.isArray(value) ? value.join(", ") : value}`).join("")}
                {project.allowedTools && ` · Tools: ${project.allowedTools.join(", ")}`}
              </p>
            ))}
          </div>
        )}
      >
        {connection.authMode !== "none" && connection.status !== "active" && (
          <Button
            size="sm"
            variant="outline"
            aria-label={`Reconnect ${connection.label} connection`}
            onClick={() => setReconnectOpen(true)}
          >
            Reconnect
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Remove ${connection.label} connection`}
          onClick={() => setConfirmOpen(true)}
          className="text-muted-foreground hover:text-destructive"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </SettingsRow>

      <Dialog open={reconnectOpen} onOpenChange={setReconnectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reconnect {connection.label}</DialogTitle>
            <DialogDescription>Your project links and scopes will be kept.</DialogDescription>
          </DialogHeader>
          <ConnectApiKeyForm providerId={connection.providerId} connection={connection} onConnected={() => setReconnectOpen(false)} />
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {connection.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the stored credential and unlinks the connection from
              every project that uses it. Agents in those projects will lose
              these tools immediately. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(e) => {
                // Keep the dialog mounted while the mutation is in flight so the
                // pending state is visible instead of flashing closed.
                e.preventDefault();
                void handleDelete();
              }}
            >
              {deleting ? "Removing..." : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
