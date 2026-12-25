"use client";

import dynamic from "next/dynamic";
import { useAuth } from "@clerk/nextjs";

// Loaded after sign-in, so signed-out pages don't pay for it.
const CommandPalette = dynamic(
  () => import("./command-palette").then((mod) => mod.CommandPalette),
  { ssr: false },
);

export const CommandPaletteGate = ({ restrictFree }: { restrictFree: boolean }) =>
  useAuth().isSignedIn ? <CommandPalette restrictFree={restrictFree} /> : null;
