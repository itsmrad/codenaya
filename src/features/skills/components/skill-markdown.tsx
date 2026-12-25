"use client";

import dynamic from "next/dynamic";

import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

// The markdown renderer is large and only needed once a skill is previewed.
const MessageResponse = dynamic(
  () => import("@/components/ai-elements/message").then((m) => m.MessageResponse),
  { loading: () => <Spinner className="size-3.5" /> },
);

/**
 * Renders a skill body as markdown. Raw HTML in the body is dropped rather
 * than rendered, since skills can come from third parties.
 */
export const SkillMarkdown = ({
  children,
  className,
}: {
  children: string;
  className?: string;
}) => (
  <MessageResponse
    mode="static"
    skipHtml
    className={cn("text-sm leading-relaxed", className)}
  >
    {children}
  </MessageResponse>
);
