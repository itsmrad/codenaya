import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { ArrowLeftIcon } from "lucide-react";
import { fetchQuery } from "convex/nextjs";

import { PublicShell } from "@/components/landing/public-shell";
import { Spinner } from "@/components/ui/spinner";
import { CreatorProfile } from "@/features/showcase/components/creator-profile";
import { profilePath } from "@/features/showcase/handle";

import { api } from "../../../../convex/_generated/api";

// As on /showcase/[id]: the navbar reads the pathname, unknown while prerendering.
export const instant = false;

type ProfilePageProps = {
  params: Promise<{ handle: string }>;
};

/** One public profile, shared by the metadata and the page render. */
const getProfile = cache(async (handle: string) => {
  // The Convex client calls Math.random(), which must not run while prerendering.
  await connection();
  return await fetchQuery(api.showcase.getProfile, { handle });
});

export const generateMetadata = async ({ params }: ProfilePageProps): Promise<Metadata> => {
  const profile = await getProfile((await params).handle);
  if (!profile) return { title: "Profile not found — Codenaya", robots: { index: false } };

  const title = `${profile.name} — Codenaya showcase`;
  const description = `Apps by ${profile.name}, built with Codenaya.`;
  const cover = profile.entries.find((entry) => entry.previewUrl);
  const images = cover?.previewUrl
    ? [{ url: cover.previewUrl, alt: cover.title }]
    : [{ url: "/og.png", width: 1200, height: 630, alt: "Codenaya" }];

  return {
    title,
    description,
    alternates: { canonical: profilePath(profile.handle) },
    openGraph: { type: "profile", siteName: "Codenaya", url: profilePath(profile.handle), title, description, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
};

const ProfileContent = async ({ params }: ProfilePageProps) => {
  const profile = await getProfile((await params).handle);
  if (!profile) notFound();
  return <CreatorProfile profile={profile} />;
};

const ProfilePage = (props: ProfilePageProps) => (
  <PublicShell>
    <Link
      href="/showcase"
      className="flex h-11 items-center gap-2 border-b border-border px-6 text-xs text-muted-foreground transition-colors hover:text-foreground md:px-8"
    >
      <ArrowLeftIcon className="size-3.5" />
      Community showcase
    </Link>
    <div className="border-b border-border px-6 py-10 md:px-8 md:py-14">
      <Suspense
        fallback={
          <div className="flex justify-center py-24">
            <Spinner className="size-6 text-ring" />
          </div>
        }
      >
        <ProfileContent {...props} />
      </Suspense>
    </div>
  </PublicShell>
);

export default ProfilePage;
