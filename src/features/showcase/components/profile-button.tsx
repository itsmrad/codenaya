"use client";

import { useState } from "react";
import Link from "next/link";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { convexErrorMessage } from "@/lib/convex-error";

import { api } from "../../../../convex/_generated/api";
import { handleError, MAX_HANDLE_LENGTH, normalizeHandle, profilePath } from "../handle";

/** Opens the form for the person's own public profile. Nothing while signed out. */
export const ProfileButton = () => {
  const { isAuthenticated } = useConvexAuth();
  const handle = useQuery(api.creatorProfiles.mine, isAuthenticated ? {} : "skip");
  const [open, setOpen] = useState(false);
  if (handle === undefined) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">Your profile</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Your public profile</DialogTitle>
          <DialogDescription>
            One page with every project you published, under the name and picture your showcase entries already show.
            It exists only once you choose a handle.
          </DialogDescription>
        </DialogHeader>
        <ProfileForm handle={handle} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
};

const ProfileForm = ({ handle, onDone }: { handle: string | null; onDone: () => void }) => {
  const setHandle = useMutation(api.creatorProfiles.setHandle);
  const remove = useMutation(api.creatorProfiles.remove);
  const [value, setValue] = useState(handle ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wanted = normalizeHandle(value);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      toast.success(done);
      onDone();
    } catch (thrown) {
      setError(convexErrorMessage(thrown, "Could not save your profile"));
    } finally {
      setBusy(false);
    }
  };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const problem = handleError(wanted);
    if (problem) return setError(problem);
    void run(() => setHandle({ handle: wanted }), "Profile saved");
  };

  return (
    <form onSubmit={save} className="min-w-0 space-y-5">
      <Field data-invalid={error ? true : undefined}>
        <FieldLabel htmlFor="profile-handle">Handle</FieldLabel>
        <Input
          id="profile-handle"
          value={value}
          onChange={(event) => { setValue(event.target.value); setError(null); }}
          maxLength={MAX_HANDLE_LENGTH}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={Boolean(error)}
          aria-describedby="profile-address"
        />
        <FieldDescription id="profile-address" className="break-all">
          Your address: {profilePath(wanted || "your-handle")}
          {handle && wanted !== handle && ". The old address will stop working."}
        </FieldDescription>
        {error && <FieldError>{error}</FieldError>}
      </Field>
      {handle && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" asChild>
            <Link href={profilePath(handle)}>Open profile</Link>
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void run(() => remove({}), "Profile removed")}>
            Remove profile
          </Button>
        </div>
      )}
      <DialogFooter>
        <Button type="submit" disabled={busy || !wanted || wanted === handle}>Save</Button>
      </DialogFooter>
    </form>
  );
};
