import { useRef, useState } from "react";
import ky, { HTTPError } from "ky";
import { z } from "zod";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { useForm } from "@tanstack/react-form";
import { FaGithub } from "react-icons/fa";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { SERVER_ROUTE_TIMEOUT_MS } from "@/lib/request-timeouts";
import { GITHUB_NOT_LINKED } from "../constants";
import { importBranchToSend, parseGithubBranch, parseGithubRepo } from "../utils/github-repo";
import { savePendingImport } from "../utils/pending-import";
import { GithubNotLinkedAlert } from "./github-not-linked-alert";

import { Id } from "../../../../convex/_generated/dataModel";

const formSchema = z.object({
  url: z
    .string()
    .refine((url) => parseGithubRepo(url) !== null, "Enter a GitHub repository URL like https://github.com/owner/repo"),
});

interface ImportGithubDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefills the URL field, e.g. from an "Open in Codenaya" link. */
  defaultUrl?: string;
}

export const ImportGithubDialog = ({
  open,
  onOpenChange,
  defaultUrl = "",
}: ImportGithubDialogProps) => {
  const router = useRouter();
  const [githubNotLinked, setGithubNotLinked] = useState(false);
  const [url, setUrl] = useState(defaultUrl);
  const [branches, setBranches] = useState<string[]>([]);
  const [defaultBranch, setDefaultBranch] = useState<string>();
  const [branch, setBranch] = useState<string>();
  const [typedBranch, setTypedBranch] = useState("");
  const [truncated, setTruncated] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [branchError, setBranchError] = useState<string>();
  const slug = parseGithubRepo(url);
  const branchFetch = useRef<AbortController | null>(null);

  const resetBranchPicker = () => {
    branchFetch.current?.abort();
    branchFetch.current = null;
    setBranches([]);
    setDefaultBranch(undefined);
    setBranch(undefined);
    setTypedBranch("");
    setTruncated(false);
    setPickerOpen(false);
    setLoadingBranches(false);
    setBranchError(undefined);
  };

  const loadBranches = async () => {
    if (!slug) return;
    setPickerOpen(true);
    setLoadingBranches(true);
    setBranchError(undefined);
    branchFetch.current?.abort();
    const abort = new AbortController();
    branchFetch.current = abort;
    try {
      const listed = await ky
        .get("/api/github/import", {
          searchParams: { url: slug },
          timeout: SERVER_ROUTE_TIMEOUT_MS,
          signal: abort.signal,
        })
        .json<{ defaultBranch: string; branches: string[]; truncated: boolean }>();
      if (abort.signal.aborted) return;
      setGithubNotLinked(false);
      setBranches(listed.branches);
      setDefaultBranch(listed.defaultBranch);
      setBranch(listed.defaultBranch);
      setTruncated(listed.truncated);
    } catch (error) {
      if (abort.signal.aborted) return;
      setBranches([]);
      setBranch(undefined);
      setDefaultBranch(undefined);
      setTruncated(false);
      if (error instanceof HTTPError) {
        const body = await error.response.json<{ code?: string }>().catch(() => null);
        if (body?.code === GITHUB_NOT_LINKED) {
          setGithubNotLinked(true);
          return;
        }
      }
      setBranchError("Couldn't load branches. Import still uses the default branch.");
    } finally {
      if (!abort.signal.aborted) setLoadingBranches(false);
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setGithubNotLinked(false);
      resetBranchPicker();
    }
    onOpenChange(nextOpen);
  };

  const form = useForm({
    defaultValues: {
      url: defaultUrl,
    },
    validators: {
      onSubmit: formSchema,
    },
    onSubmit: async ({ value }) => {
      setGithubNotLinked(false);
      const typed = typedBranch.trim();
      if (typed && !parseGithubBranch(typed)) {
        toast.error("Invalid branch name");
        return;
      }
      const sendBranch = importBranchToSend(typed || branch, defaultBranch);
      try {
        const { projectId } = await ky
          .post("/api/github/import", {
            json: { url: value.url, ...(sendBranch && { branch: sendBranch }) },
            timeout: SERVER_ROUTE_TIMEOUT_MS,
          })
          .json<{ 
            success: boolean; 
            projectId: Id<"projects">,
            eventId: string;
          }>()

        toast.success("Importing repository...");
        onOpenChange(false);
        form.reset();

        router.push(`/projects/${projectId}`);
      } catch (error) {
        if (error instanceof HTTPError) {
          // A proxy or a crash can answer with HTML; still fall through to the toast.
          const body = await error.response
            .json<{ error?: string; code?: string; projectId?: Id<"projects"> }>()
            .catch(() => null);
          if (body?.code === GITHUB_NOT_LINKED) {
            setGithubNotLinked(true);
            return;
          }
          // The project was made and says why it is empty: open it.
          if (body?.code === "dispatch_failed" && body.projectId) {
            toast.error(body.error);
            onOpenChange(false);
            form.reset();
            router.push(`/projects/${body.projectId}`);
            return;
          }
          if (body?.error) {
            toast.error(body.error);
            return;
          }
        }
        toast.error("Unable to import repository. Please check the URL and try again");
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {/* A small window, like the prompt box: a title bar, the form, a footer. */}
      <DialogContent showCloseButton={false} className="gap-0 overflow-hidden rounded-lg p-0 sm:max-w-lg">
        <div className="flex h-10 items-center justify-between border-b border-border bg-muted/40 pl-4 pr-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-2">
            <span className="size-1.5 motion-safe:animate-pulse rounded-full bg-brand" />
            New project
          </span>
          <DialogClose className="grid size-8 place-items-center rounded-md transition-colors hover:bg-muted hover:text-foreground">
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogClose>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            form.handleSubmit();
          }}
        >
          <div className="px-6 pt-6 pb-6">
            <DialogHeader className="mb-6">
              <DialogTitle className="flex items-center gap-2.5 text-2xl font-semibold tracking-[-0.03em]">
                <FaGithub className="size-5" />
                <span>
                  Import from <span className="text-brand">GitHub</span>
                </span>
              </DialogTitle>
              <DialogDescription className="text-[15px] leading-relaxed">
                Paste a repository URL. A new project is created with its contents.
              </DialogDescription>
            </DialogHeader>
            <form.Field name="url">
              {(field) => {
                const isInvalid =
                  field.state.meta.isTouched && !field.state.meta.isValid;

                return (
                  <Field data-invalid={isInvalid}>
                    <FieldLabel
                      htmlFor={field.name}
                      className="text-xs font-normal text-muted-foreground"
                    >
                      Repository URL
                    </FieldLabel>
                    <Input
                      id={field.name}
                      name={field.name}
                      value={field.state.value}
                      onBlur={field.handleBlur}
                      onChange={(e) => {
                        const next = e.target.value;
                        field.handleChange(next);
                        setUrl(next);
                        // A new address must not keep the previous repo's branch.
                        if (parseGithubRepo(next) !== slug) resetBranchPicker();
                      }}
                      aria-invalid={isInvalid}
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="https://github.com/owner/repo"
                      className="h-10 rounded-md font-mono text-[13px] focus-visible:border-brand/50 focus-visible:ring-4 focus-visible:ring-brand/10"
                    />
                    {isInvalid && <FieldError errors={field.state.meta.errors} />}
                  </Field>
                );
              }}
            </form.Field>
            {slug && (
              <Field className="mt-4">
                <FieldLabel htmlFor="import-branch" className="text-xs font-normal text-muted-foreground">
                  Branch
                </FieldLabel>
                {!pickerOpen ? (
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[13px] text-foreground">Default branch</p>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-8 rounded-md"
                      onClick={() => void loadBranches()}
                    >
                      Choose another
                    </Button>
                  </div>
                ) : loadingBranches ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    Loading branches...
                  </p>
                ) : branches.length > 0 && branch ? (
                  <Select
                    value={branch}
                    onValueChange={(name) => {
                      setBranch(name);
                      setTypedBranch("");
                    }}
                  >
                    <SelectTrigger id="import-branch" className="h-10 w-full rounded-md font-mono text-[13px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" className="max-h-60 w-[var(--radix-select-trigger-width)]">
                      {branches.map((name) => (
                        <SelectItem key={name} value={name} className="font-mono text-[13px]">
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-[13px] text-foreground">Default branch</p>
                )}
                {truncated && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs text-muted-foreground">
                      This repository has more branches than listed. Type a branch name to use one that isn&apos;t shown.
                    </p>
                    <Input
                      id="import-branch-typed"
                      value={typedBranch}
                      onChange={(e) => setTypedBranch(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="branch-name"
                      className="h-10 rounded-md font-mono text-[13px] focus-visible:border-brand/50 focus-visible:ring-4 focus-visible:ring-brand/10"
                    />
                  </div>
                )}
              </Field>
            )}
            {branchError && (
              <p role="status" className="mt-3 text-xs text-muted-foreground">
                {branchError}
              </p>
            )}
            {githubNotLinked && (
              <div className="mt-4">
                <GithubNotLinkedAlert
                  description="This repository is private or doesn't exist. Public repositories import without GitHub; connect GitHub to import private ones."
                  onConnect={() => slug && savePendingImport(slug)}
                />
              </div>
            )}
          </div>
          <DialogFooter className="items-center border-t border-border bg-muted/30 px-6 py-3.5 sm:justify-between">
            <span className="hidden text-xs text-muted-foreground sm:block">
              Public repos import without GitHub linked
            </span>
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
              <Button
                type="button"
                variant="outline"
                className="rounded-md"
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              <form.Subscribe
                selector={(state) => [state.canSubmit, state.isSubmitting]}
              >
                {([canSubmit, isSubmitting]) => (
                  <Button
                    type="submit"
                    disabled={!canSubmit || isSubmitting}
                    className="rounded-md"
                  >
                    {isSubmitting ? "Importing..." : "Import"}
                  </Button>
                )}
              </form.Subscribe>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
