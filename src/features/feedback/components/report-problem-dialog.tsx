"use client";

import dynamic from "next/dynamic";

// Fetched once the user menu is on the page, so signed-out pages don't pay for the form.
export const ReportProblemDialog = dynamic(
  () => import("./report-problem-dialog-impl").then((mod) => mod.ReportProblemDialog),
  { ssr: false },
);
