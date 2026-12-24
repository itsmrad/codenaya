"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@clerk/nextjs";
import { useConvex, useConvexAuth } from "convex/react";

import { readStoredAlerts } from "@/lib/push/stored-alerts";

// Loaded only in a browser with alerts on, so other visitors don't pay for it.
const loadDevice = () => import("@/lib/push/device");

const warn = (error: unknown) =>
  console.warn("[push] alerts not updated:", error instanceof Error ? error.name : "unknown error");

/** Keeps this browser's alerts working, ends them at sign-out, and goes to the project of a tapped one. */
export const DeviceAlertsKeeper = () => {
  const { userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const convex = useConvex();
  const router = useRouter();
  const previous = useRef(userId);

  useEffect(() => {
    // Undefined while the session loads.
    if (userId === undefined) return;
    const switched = previous.current && previous.current !== userId;
    previous.current = userId;
    if ((userId === null || switched) && readStoredAlerts()) {
      loadDevice().then((device) => device.stopDeviceAlerts()).catch(warn);
    }
  }, [userId]);

  useEffect(() => {
    if (!isAuthenticated || !readStoredAlerts()) return;
    loadDevice().then((device) => device.renewDeviceAlerts(convex)).catch(warn);
  }, [isAuthenticated, convex]);

  useEffect(() => {
    const workers = navigator.serviceWorker;
    if (!workers) return;
    const openProject = ({ data }: MessageEvent) => {
      if (data?.type === "codenaya:open" && window.location.pathname !== data.path) router.push(data.path);
    };
    workers.addEventListener("message", openProject);
    return () => workers.removeEventListener("message", openProject);
  }, [router]);

  return null;
};
