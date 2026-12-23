"use client";

import dynamic from "next/dynamic";
import { FileIcon as LucideFileIcon, FolderIcon as LucideFolderIcon } from "lucide-react";
import type { SVGProps } from "react";

type FileTypeIconProps = SVGProps<SVGSVGElement> & {
  fileName: string;
  autoAssign?: boolean;
};

type FolderTypeIconProps = SVGProps<SVGSVGElement> & {
  folderName: string;
};

// The pack maps every extension to an icon, so it stays off the first load.
const PackFileIcon = dynamic(
  () => import("@react-symbols/icons/utils").then((mod) => mod.FileIcon),
  {
    ssr: false,
    loading: () => <LucideFileIcon aria-hidden className="size-4 shrink-0" />,
  },
);

const PackFolderIcon = dynamic(
  () => import("@react-symbols/icons/utils").then((mod) => mod.FolderIcon),
  {
    ssr: false,
    loading: () => <LucideFolderIcon aria-hidden className="size-4 shrink-0" />,
  },
);

export const FileTypeIcon = (props: FileTypeIconProps) => <PackFileIcon {...props} />;

export const FolderTypeIcon = (props: FolderTypeIconProps) => <PackFolderIcon {...props} />;
