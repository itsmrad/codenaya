"use client";

import dynamic from "next/dynamic";
import { FileIcon as LucideFileIcon } from "lucide-react";
import type { SVGProps } from "react";

type FileTypeIconProps = SVGProps<SVGSVGElement> & {
  fileName: string;
  autoAssign?: boolean;
};

// The pack maps every extension to an icon, so it stays off the first load.
const PackFileIcon = dynamic(
  () => import("@react-symbols/icons/utils").then((mod) => mod.FileIcon),
  {
    ssr: false,
    loading: () => <LucideFileIcon aria-hidden className="size-4 shrink-0" />,
  },
);

export const FileTypeIcon = (props: FileTypeIconProps) => <PackFileIcon {...props} />;
