"use client";

import { useAction, useConvex, useMutation } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { convexErrorMessage } from "@/lib/convex-error";
import { undoAction, useRestoreCheckpoint } from "@/features/conversations/hooks/use-checkpoints";
import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILES,
  uploadTooLargeMessage,
  uploadTooManyMessage,
} from "../upload-limits";
import { uploadEntryName } from "../upload-names";
import type { DroppedUpload } from "../components/file-explorer/upload-drop";

export type UploadRow = {
  path: string;
  state: "waiting" | "uploading" | "saved" | "skipped" | "failed" | "cancelled";
  detail?: string;
};

export type ConflictChoice = "replace" | "keepBoth" | "skip";

type ConflictAsk = {
  name: string;
  /** False when the project is too large for a checkpoint, so a replace has no undo. */
  canUndo: boolean;
  resolve: (choice: ConflictChoice) => void;
};

/** An error with a message written for the user; any other error may carry server text. */
class UploadError extends Error {}

/** Call it above the explorer, which unmounts with its tab, the view mode and a phone rotation. */
export const useFileUpload = (projectId: Id<"projects">) => {
  const generateUploadUrl = useMutation(api.fileUploads.generateUploadUrl);
  const releaseUpload = useMutation(api.fileUploads.releaseUpload);
  const ensureFolder = useMutation(api.fileUploads.ensureFolder);
  const saveUploadedFile = useAction(api.fileUploads.saveUploadedFile);
  const restore = useRestoreCheckpoint();
  const convex = useConvex();

  const [rows, setRows] = useState<UploadRow[] | null>(null);
  const [conflict, setConflict] = useState<ConflictAsk | null>(null);
  /** The upload that is running; one at a time, since its rows and answers are shared. */
  const running = useRef<AbortController | null>(null);
  const applyAll = useRef<ConflictChoice | null>(null);

  const answerConflict = (choice: ConflictChoice, all: boolean) => {
    if (all) applyAll.current = choice;
    conflict?.resolve(choice);
    setConflict(null);
  };

  const cancel = () => {
    running.current?.abort();
    setConflict(null);
  };

  // Leaving the project stops the upload: nobody could answer or cancel it any more.
  useEffect(() => () => running.current?.abort(), []);

  const upload = useCallback(
    async (dropped: DroppedUpload[], parentId: Id<"files"> | undefined) => {
      if (dropped.length === 0) return;
      if (dropped.length > MAX_UPLOAD_FILES) {
        toast.error(uploadTooManyMessage());
        return;
      }

      if (running.current) {
        toast.error("Files are still uploading. Wait for them to finish, or cancel them first.");
        return;
      }

      const controller = new AbortController();
      const { signal } = controller;
      running.current = controller;
      applyAll.current = null;
      setRows(dropped.map(({ path }) => ({ path, state: "waiting" })));

      const folderIds = new Map<string, Id<"files"> | undefined>([["", parentId]]);
      const failed: { path: string; reason: string }[] = [];
      let saved = 0;
      /** From before the first replacement; every later one shares it. */
      let undoCheckpointId: Id<"checkpoints"> | null = null;
      let toldNoUndo = false;

      const setRow = (i: number, row: Omit<UploadRow, "path">) =>
        setRows((prev) => prev?.map((old, index) => (index === i ? { path: old.path, ...row } : old)) ?? null);

      const askConflict = (name: string, canUndo: boolean) => {
        const choice = applyAll.current;
        if (choice && (choice !== "replace" || canUndo || toldNoUndo)) return choice;
        if (!canUndo) toldNoUndo = true;
        return new Promise<ConflictChoice>((resolve) => {
          signal.addEventListener("abort", () => resolve("skip"), { once: true });
          setConflict({ name, canUndo, resolve });
        });
      };

      const folderFor = async (dir: string) => {
        if (folderIds.has(dir)) return folderIds.get(dir);
        const parts = dir.split("/").filter(Boolean);
        let current = parentId;
        let built = "";
        for (const part of parts) {
          built = built ? `${built}/${part}` : part;
          if (!folderIds.has(built)) {
            const name = uploadEntryName(part);
            if (!name) throw new UploadError("That folder name can't be used.");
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
        if (signal.aborted) {
          setRows((prev) =>
            prev?.map((row, index) =>
              index >= i ? { ...row, state: "cancelled" } : row,
            ) ?? null,
          );
          break;
        }

        setRow(i, { state: "uploading" });

        let storageId: Id<"_storage"> | undefined;
        try {
          const segments = path.split("/").filter(Boolean);
          const name = uploadEntryName(segments.pop() ?? "");
          if (!name) throw new UploadError("That file name can't be used.");
          // The server decides from the stored size; this only saves sending it.
          if (file.size > MAX_UPLOAD_FILE_BYTES) throw new UploadError(uploadTooLargeMessage());
          const parent = await folderFor(segments.join("/"));

          const url = await generateUploadUrl({ projectId });
          const posted = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": file.type || "application/octet-stream" },
            body: file,
            signal,
          });
          if (!posted.ok) throw new UploadError("The file could not be stored.");
          storageId = ((await posted.json()) as { storageId: Id<"_storage"> }).storageId;

          signal.throwIfAborted();
          const args = { projectId, parentId: parent, name, storageId };
          let result = await saveUploadedFile(args);
          while (result.status === "conflict") {
            signal.throwIfAborted();
            const choice = await askConflict(result.name, result.canUndo);
            signal.throwIfAborted();
            if (choice === "skip") break;
            result = await saveUploadedFile({
              ...args,
              onConflict: choice,
              undoCheckpointId: undoCheckpointId ?? undefined,
              withoutUndo: toldNoUndo,
            });
          }
          if (result.status === "conflict") {
            await releaseUpload({ projectId, storageId });
            setRow(i, { state: "skipped" });
            continue;
          }
          if (result.status === "error") throw new UploadError(result.message);
          saved++;
          undoCheckpointId ??= result.undoCheckpointId;
          setRow(i, { state: "saved" });
        } catch (error) {
          if (storageId) {
            await releaseUpload({ projectId, storageId }).catch(() => {});
          }
          if (signal.aborted) {
            setRow(i, { state: "cancelled" });
            continue;
          }
          const reason = error instanceof UploadError
            ? error.message
            : convexErrorMessage(error, "Upload failed. Check your connection and try again.");
          failed.push({ path, reason });
          setRow(i, { state: "failed", detail: reason });
        }
      }

      running.current = null;
      const checkpointId = undoCheckpointId;
      // Files added after the first replacement can take the project past what a restore accepts.
      const canUndo = checkpointId !== null &&
        await convex.query(api.fileUploads.canUndo, { projectId }).catch(() => true);
      const description = checkpointId && !canUndo
        ? "The project is now too large to undo the replaced files."
        : undefined;
      const action = checkpointId && canUndo
        ? undoAction(() =>
            restore({ checkpointId }).then(
              () => toast.success("Restored the files from before the first replacement"),
              (error) => toast.error(convexErrorMessage(error, "Couldn't undo the upload")),
            ),
          )
        : undefined;
      if (failed.length === 0 && !signal.aborted) {
        if (saved === 0) toast("No files uploaded");
        else toast.success(saved === 1 ? "Uploaded 1 file" : `Uploaded ${saved} files`, { action, description });
      } else {
        const lines = failed.map(({ path, reason }) => `${path}: ${reason}`).join("\n");
        toast.error(
          signal.aborted
            ? `Upload stopped. ${saved} saved.`
            : `${saved} uploaded, ${failed.length} failed.\n${lines}`,
          { action, description },
        );
      }
    },
    [convex, ensureFolder, generateUploadUrl, projectId, releaseUpload, restore, saveUploadedFile],
  );

  return { rows, setRows, conflict, answerConflict, cancel, upload };
};

export type FileUploads = ReturnType<typeof useFileUpload>;
