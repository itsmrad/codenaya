"use client";

import dynamic from "next/dynamic";

// CodeMirror stays out of the project page until a diff is opened.
export const DiffViewer = dynamic(
  () => import("./diff-viewer-impl").then((mod) => mod.DiffViewer),
  {
    ssr: false,
    loading: () => <div data-slot="diff-viewer" className="isolate size-full bg-background" />,
  },
);
