"use client";

import { useAction, useMutation } from "convex/react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { convexErrorMessage } from "@/lib/convex-error";
import { undoAction, useRestoreCheckpoint } from "@/features/conversations/hooks/use-checkpoints";
import {
  MAX_UPLOAD_FILES,
  uploadTooManyMessage,
} from "../upload-limits";
import { uploadEntryName } from "../upload-names";
import type { DroppedUpload } from "../components/file-explorer/upload-drop";

export type UploadRow = {
  path: string;
  state: "waiting" | "uploading" | "saved" | "failed" | "cancelled";
  detail?: string;
};

type ConflictAsk = {
  name: string;
  resolve: (choice: "replace" | "keepBoth" | "cancel") => void;
};

export const useFileUpload = (projectId: Id<"projects">) => {
  const generateUploadUrl = useMutation(api.fileUploads.generateUploadUrl);
  const releaseUpload = useMutation(api.fileUploads.releaseUpload);
  const ensureFolder = useMutation(api.fileUploads.ensureFolder);
  const saveUploadedFile = useAction(api.fileUploads.saveUploadedFile);
  const restore = useRestoreCheckpoint();

  const [rows, setRows] = useState<UploadRow[] | null>(null);
  const [conflict, setConflict] = useState<ConflictAsk | null>(null);
  const cancelRef = useRef(false);
  const applyAll = useRef<"replace" | "keepBoth" | null>(null);

  const askConflict = (name: string) =>
    new Promise<"replace" | "keepBoth" | "cancel">((resolve) => {
      if (applyAll.current) {
        resolve(applyAll.current);
        return;
      }
      setConflict({ name, resolve });
    });

  const answerConflict = (choice: "replace" | "keepBoth" | "cancel", all: boolean) => {
    if (all && choice !== "cancel") applyAll.current = choice;
    conflict?.resolve(choice);
    setConflict(null);
  };

  const cancel = () => {
    cancelRef.current = true;
    conflict?.resolve("cancel");
    setConflict(null);
  };

  const upload = useCallback(
    async (dropped: DroppedUpload[], parentId: Id<"files"> | undefined) => {
      if (dropped.length === 0) return;
      if (dropped.length > MAX_UPLOAD_FILES) {
        toast.error(uploadTooManyMessage());
        return;
      }

      cancelRef.current = false;
      applyAll.current = null;
      setRows(dropped.map(({ path }) => ({ path, state: "waiting" })));

      const folderIds = new Map<string, Id<"files"> | undefined>([["", parentId]]);
      const failed: { path: string; reason: string }[] = [];
      let saved = 0;
      let lastUndo: Id<"checkpoints"> | null = null;

      const folderFor = async (dir: string) => {
        if (folderIds.has(dir)) return folderIds.get(dir);
        const parts = dir.split("/").filter(Boolean);
        let current = parentId;
        let built = "";
        for (const part of parts) {
          built = built ? `${built}/${part}` : part;
          if (!folderIds.has(built)) {
            const name = uploadEntryName(part);
            if (!name) throw new Error("That folder name can't be used.");
            current = await ensureFolder({ projectId, parentId: current, name });
            folderIds.set(built, current);
          } else {
            current = folderIds.get(built);
          }
        }
        return current;
      };

      for (let i = 0; i < dropped.length; i++) {
        const { path, file } = dropped[i];
        if (cancelRef.current) {
          setRows((prev) =>
            prev?.map((row, index) =>
              index >= i ? { ...row, state: "cancelled" } : row,
            ) ?? null,
          );
          break;
        }

        setRows((prev) =>
          prev?.map((row, index) => (index === i ? { ...row, state: "uploading" } : row)) ?? null,
        );

        let storageId: Id<"_storage"> | undefined;
        try {
          const segments = path.split("/").filter(Boolean);
          const name = uploadEntryName(segments.pop() ?? "");
          if (!name) throw new Error("That file name can't be used.");
          const parent = await folderFor(segments.join("/"));

          const url = await generateUploadUrl({ projectId });
          const posted = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
          });
          if (!posted.ok) throw new Error("The file could not be stored.");
          storageId = ((await posted.json()) as { storageId: Id<"_storage"> }).storageId;

          let result = await saveUploadedFile({
            projectId,
            parentId: parent,
            name,
            storageId,
          });
          if (result.status === "conflict") {
            const choice = await askConflict(result.name);
            if (choice === "cancel") {
              await releaseUpload({ projectId, storageId });
              setRows((prev) =>
                prev?.map((row, index) =>
                  index === i ? { ...row, state: "cancelled" } : row,
                ) ?? null,
              );
              continue;
            }
            result = await saveUploadedFile({
              projectId,
              parentId: parent,
              name,
              storageId,
              onConflict: choice,
            });
          }
          if (result.status === "error") throw new Error(result.message);
          if (result.status !== "saved") throw new Error("The file could not be saved.");
          saved++;
          if (result.undoCheckpointId) lastUndo = result.undoCheckpointId;
          setRows((prev) =>
            prev?.map((row, index) => (index === i ? { ...row, state: "saved" } : row)) ?? null,
          );
        } catch (error) {
          if (storageId) {
            await releaseUpload({ projectId, storageId }).catch(() => {});
          }
          const reason = convexErrorMessage(error, error instanceof Error ? error.message : "Upload failed");
          failed.push({ path, reason });
          setRows((prev) =>
            prev?.map((row, index) =>
              index === i ? { ...row, state: "failed", detail: reason } : row,
            ) ?? null,
          );
        }
      }

      if (failed.length === 0 && !cancelRef.current) {
        toast.success(saved === 1 ? "Uploaded 1 file" : `Uploaded ${saved} files`, {
          action: lastUndo
            ? undoAction(() =>
                restore({ checkpointId: lastUndo! }).then(
                  () => toast.success("Restored the files from before the upload"),
                  (error) => toast.error(convexErrorMessage(error, "Couldn't undo the upload")),
                ),
              )
            : undefined,
        });
      } else {
        const lines = failed.map(({ path, reason }) => `${path}: ${reason}`).join("\n");
        toast.error(
          cancelRef.current
            ? `Upload stopped. ${saved} saved.`
            : `${saved} uploaded, ${failed.length} failed.\n${lines}`,
        );
      }
    },
    [ensureFolder, generateUploadUrl, projectId, releaseUpload, restore, saveUploadedFile],
  );

  return { rows, setRows, conflict, answerConflict, cancel, upload };
};
