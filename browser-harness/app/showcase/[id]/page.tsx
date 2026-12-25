"use client";

import { useParams } from "next/navigation";

import type { Id } from "../../../../convex/_generated/dataModel";
import { ShowcaseComments } from "../../../../src/features/showcase/components/showcase-comments";

/** The real page reads its entry on the server, where the harness has no Convex: the comments only. */
export default function Page() {
  const { id } = useParams<{ id: Id<"showcaseProjects"> }>();
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <ShowcaseComments showcaseProjectId={id} title="Bread of the day" />
    </main>
  );
}
