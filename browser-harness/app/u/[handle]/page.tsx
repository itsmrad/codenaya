"use client";

import { useParams } from "next/navigation";
import { useQuery } from "convex/react";

import { PublicShell } from "../../../../src/components/landing/public-shell";
import { CreatorProfile } from "../../../../src/features/showcase/components/creator-profile";
import { api } from "../../../../convex/_generated/api";

/** The app's own page reads the profile on the server, where the harness has no database. */
export default function ProfilePage() {
  const profile = useQuery(api.showcase.getProfile, { handle: String(useParams().handle) });
  return (
    <PublicShell>
      <div className="border-b border-border px-6 py-10 md:px-8 md:py-14">{profile && <CreatorProfile profile={profile} />}</div>
    </PublicShell>
  );
}
