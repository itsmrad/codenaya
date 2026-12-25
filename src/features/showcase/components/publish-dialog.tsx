"use client";

import { useState } from "react";
import { toast } from "sonner";
import { UploadIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { convexErrorMessage, getAppError } from "@/lib/convex-error";

import {
  TECH_STACK_OPTIONS,
  DESIGN_STYLE_OPTIONS,
  CATEGORY_OPTIONS,
} from "../constants/tags";
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from "../limits";
import { usePublish, useUpdateEntry, useGenerateUploadUrl, type OwnEntry } from "../hooks/use-showcase";
import { CHAT_IMAGE_TYPES } from "@/features/conversations/chat-images";
import { useFiles } from "@/features/projects/hooks/use-files";
import { useSecurityGate } from "@/features/security/hooks/use-security-gate";
import { SecurityScanDialog } from "@/features/security/components/security-scan-dialog";
import { Id } from "../../../../convex/_generated/dataModel";

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: Id<"projects">;
  projectName: string;
  /** The published entry; the form then changes it instead of publishing. */
  entry?: OwnEntry | null;
}

export const PublishDialog = ({
  open,
  onOpenChange,
  projectId,
  projectName,
  entry,
}: PublishDialogProps) => {
  const publish = usePublish();
  const updateEntry = useUpdateEntry();
  const generateUploadUrl = useGenerateUploadUrl();
  const gate = useSecurityGate(projectId);
  const files = useFiles(open ? projectId : null);
  // An empty project has nothing to show; wait for files to load before saying so.
  const hasNoFiles =
    files !== undefined && !files.some((file) => file.type === "file");

  const [title, setTitle] = useState(projectName);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [techStack, setTechStack] = useState<string[]>([]);
  const [designStyle, setDesignStyle] = useState<string[]>([]);
  const [previewImageId, setPreviewImageId] = useState<Id<"_storage"> | null>(null);

  const [prevSync, setPrevSync] = useState({ open, projectName });

  // Keep title in sync when projectName loads or dialog opens. A published
  // entry fills in the whole form, once: never over what the owner is typing.
  if (prevSync.open !== open || prevSync.projectName !== projectName) {
    setPrevSync({ open, projectName });
    if (open && entry) {
      if (!prevSync.open) {
        setTitle(entry.title);
        setDescription(entry.description);
        setCategory(entry.category);
        setTechStack(entry.techStack);
        setDesignStyle(entry.designStyle);
        setPreviewImageId(null);
      }
    } else if (open && projectName) {
      setTitle(projectName);
    }
  }
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const toggleTag = (list: string[], setList: (v: string[]) => void, tag: string) => {
    if (list.includes(tag)) {
      setList(list.filter((t) => t !== tag));
    } else {
      setList([...list, tag]);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Cleared so that picking the same file again, after a failure, fires a change.
    e.target.value = "";
    if (!file) return;

    setUploading(true);
    try {
      const url = await generateUploadUrl();
      const result = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": file.type },
        body: file,
      });
      if (!result.ok) throw new Error("Upload failed");
      const { storageId } = await result.json();
      setPreviewImageId(storageId);
    } catch {
      toast.error("Failed to upload image");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (!title.trim()) {
      toast.error("Title is required");
      return;
    }
    if (!category) {
      toast.error("Please select a category");
      return;
    }

    await gate.guard(publishEntry);
  };

  const publishEntry = async (acknowledgeSecretFindings: boolean) => {
    setSubmitting(true);
    try {
      await (entry ? updateEntry : publish)({
        projectId,
        title: title.trim(),
        description: description.trim(),
        previewImageId: previewImageId ?? undefined,
        techStack,
        designStyle,
        category,
        acknowledgeSecretFindings,
      });
      toast.success(entry ? "Showcase entry updated" : "Published to showcase!");
      // The entry owns the upload now; sending its id again is refused.
      setPreviewImageId(null);
      onOpenChange(false);
    } catch (err: unknown) {
      // Too large for the server-side secret scan: the owner can still publish after confirming.
      if (!acknowledgeSecretFindings && getAppError(err)?.reason === "scan_too_large") {
        gate.confirmUnchecked(publishEntry);
        return;
      }
      toast.error(convexErrorMessage(err, entry ? "Failed to update" : "Failed to publish"));
    } finally {
      setSubmitting(false);
    }
  };

  let submitLabel = entry ? "Update" : "Publish";
  if (submitting) submitLabel = entry ? "Updating..." : "Publishing...";
  if (gate.checking) submitLabel = "Checking for secrets...";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Only the form scrolls, so Cancel and Publish stay in view. */}
      <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col">
        <SecurityScanDialog pending={gate.pending} onDismiss={gate.dismiss} />
        <DialogHeader>
          <DialogTitle>{entry ? "Update your showcase entry" : "Publish to Showcase"}</DialogTitle>
          <DialogDescription>
            {entry
              ? "Change the picture or the words. Copies are always made from the project's current files."
              : "Share your project with the community. Anyone can import a copy of its current files, including files you add after publishing."}
          </DialogDescription>
        </DialogHeader>

        {/* The line shows that the form goes on under the buttons. */}
        <div className="min-h-0 overflow-y-auto -mx-6 border-b px-6 space-y-5 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="publish-title" className="text-xs font-medium text-muted-foreground">Title</Label>
            <Input
              id="publish-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="My awesome project"
              maxLength={MAX_TITLE_LENGTH}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="publish-description" className="text-xs font-medium text-muted-foreground">Description</Label>
            <Textarea
              id="publish-description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="A short description of your project..."
              rows={3}
              maxLength={MAX_DESCRIPTION_LENGTH}
            />
            <p className="text-[10px] text-muted-foreground text-right">
              {description.length}/{MAX_DESCRIPTION_LENGTH}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-muted-foreground">
              Preview Screenshot
            </Label>
            <div className="flex items-center gap-3">
              {entry?.previewUrl && !previewImageId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={entry.previewUrl} alt="Current screenshot" className="h-12 w-20 rounded-md border border-border object-cover" />
              )}
              <label className="relative flex items-center gap-2 px-3 py-2 rounded-lg border border-border/50 bg-muted/30 text-xs text-muted-foreground hover:bg-muted/50 cursor-pointer transition-colors focus-within:ring-2 focus-within:ring-ring">
                <UploadIcon className="size-3.5" />
                {previewImageId || entry?.previewUrl ? "Replace" : "Upload"}
                <input
                  type="file"
                  accept={CHAT_IMAGE_TYPES.join(",")}
                  className="sr-only"
                  onChange={handleImageUpload}
                  disabled={uploading || submitting || gate.checking}
                />
              </label>
              {previewImageId && (
                <span className="text-xs text-muted-foreground">✓ Uploaded</span>
              )}
              {uploading && (
                <span className="text-xs text-muted-foreground">Uploading...</span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="publish-category" className="text-xs font-medium text-muted-foreground">Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="publish-category">
                <SelectValue placeholder="Select a category" />
              </SelectTrigger>
              <SelectContent>
                {CATEGORY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Tech Stack</label>
            <div className="flex flex-wrap gap-1.5">
              {TECH_STACK_OPTIONS.map((tag) => (
                <Badge
                  key={tag}
                  asChild
                  variant={techStack.includes(tag) ? "default" : "outline"}
                  className="cursor-pointer text-[11px] px-2 py-0.5"
                >
                  <button type="button" aria-pressed={techStack.includes(tag)} onClick={() => toggleTag(techStack, setTechStack, tag)}>
                    {tag}
                    {techStack.includes(tag) && <XIcon className="size-2.5 ml-1" />}
                  </button>
                </Badge>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-muted-foreground">Design Style</label>
            <div className="flex flex-wrap gap-1.5">
              {DESIGN_STYLE_OPTIONS.map((tag) => (
                <Badge
                  key={tag}
                  asChild
                  variant={designStyle.includes(tag) ? "default" : "outline"}
                  className="cursor-pointer text-[11px] px-2 py-0.5"
                >
                  <button type="button" aria-pressed={designStyle.includes(tag)} onClick={() => toggleTag(designStyle, setDesignStyle, tag)}>
                    {tag}
                    {designStyle.includes(tag) && <XIcon className="size-2.5 ml-1" />}
                  </button>
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {hasNoFiles && (
          <p className="text-xs text-muted-foreground">
            Add some files to this project before publishing it.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={
              submitting || uploading || gate.checking || hasNoFiles || !title.trim() || !category
            }
          >
            {submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
