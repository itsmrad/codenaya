"use client";

import { useState, useRef, useEffect } from "react";
import { CopyIcon, CheckIcon, SmartphoneIcon, ExternalLinkIcon, QrCodeIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PREVIEW_BAR_ICON } from "./preview-device-toggle";
import { PreviewQrCode } from "./qr-code";

interface OpenOnPhonePopoverProps {
  previewUrl: string | null;
  /** An Expo project's own address for Expo Go; null hides that choice. */
  expoUrl?: string | null;
  status: string;
  activeEngine: string;
}

/** Expo Go's form of a running Expo preview's address, while opening it on a phone is switched on (#345). */
export const expoGoUrl = (framework: string, previewUrl: string | null | undefined) =>
  process.env.SHOW_EXPO_PHONE === "true" && framework === "expo" && previewUrl ? `exps://${new URL(previewUrl).host}` : null;

export const OpenOnPhonePopover = ({
  previewUrl,
  expoUrl = null,
  status,
  activeEngine,
}: OpenOnPhonePopoverProps) => {
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("web");
  const inExpoGo = tab === "android" && Boolean(expoUrl);
  const url = inExpoGo ? expoUrl : previewUrl;
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Clean up any pending copy timeout on unmount
  useEffect(() => {
    return () => {
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  // WebContainers run in-browser and have no reachable public host for a phone
  if (activeEngine !== "sandbox") {
    return null;
  }

  // Strictly running state: status must be "running" and previewUrl must be populated
  const isRunning = status === "running" && Boolean(previewUrl);
  if (!isRunning && open) setOpen(false);

  const handleCopy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Preview link copied");
      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
      copyTimeoutRef.current = setTimeout(() => {
        setCopied(false);
        copyTimeoutRef.current = null;
      }, 2000);
    } catch {
      toast.error("Failed to copy link");
    }
  };

  return (
    <div className="hidden @md/ide:inline-flex">
      <span
        className="flex"
        title={isRunning ? "Open on phone" : "Available once the preview is running"}
      >
        <Popover open={open && isRunning} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button
              size="icon"
              variant="ghost"
              className={PREVIEW_BAR_ICON}
              disabled={!isRunning}
              aria-label="Open on phone"
            >
              <QrCodeIcon className="size-4" />
            </Button>
          </PopoverTrigger>
          {isRunning && url && (
            <PopoverContent
              align="end"
              className="w-72 p-4 flex flex-col items-center gap-3 bg-popover text-popover-foreground border shadow-lg rounded-xl"
            >
              <div className="w-full flex items-center justify-between text-xs">
                <span className="font-medium flex items-center gap-1.5">
                  <SmartphoneIcon className="size-3.5 text-muted-foreground" />
                  Open on phone
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-success">
                  <span className="size-1.5 rounded-full bg-success animate-pulse" />
                  Live
                </span>
              </div>

              <Tabs
                value={inExpoGo ? "android" : "web"}
                onValueChange={(value) => {
                  setTab(value);
                  setCopied(false);
                }}
                className="w-full items-center gap-3"
              >
                {expoUrl && (
                  <TabsList className="w-full" aria-label="How to open it">
                    <TabsTrigger value="web">Web version</TabsTrigger>
                    <TabsTrigger value="android">Android app</TabsTrigger>
                  </TabsList>
                )}
                <TabsContent value={inExpoGo ? "android" : "web"} className="flex flex-col items-center gap-3">
                  <div className="p-3 bg-white rounded-lg border shadow-xs flex items-center justify-center">
                    <PreviewQrCode url={url} />
                  </div>
                  <p className="text-[11px] text-muted-foreground text-center leading-relaxed">
                    {inExpoGo
                      ? "Install Expo Go on your Android phone and scan this code in it. Anyone with this address can open the app while the preview runs."
                      : "Live while this project is open on this computer. Changes appear on your phone as you build."}
                    {expoUrl && !inExpoGo && " On an iPhone, use this web version: Expo Go there opens only projects from your own Expo account."}
                  </p>
                </TabsContent>
              </Tabs>

              <div className="w-full flex items-center gap-1.5 pt-1">
                <input
                  type="text"
                  readOnly
                  value={url}
                  className="flex-1 min-w-0 h-7 px-2 rounded-md bg-muted/50 border text-[11px] font-mono truncate select-all outline-none"
                  aria-label="Preview URL"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-xs shrink-0"
                  onClick={handleCopy}
                  aria-label={copied ? "Copied" : "Copy preview URL"}
                >
                  {copied ? (
                    <CheckIcon className="size-3.5 text-success" />
                  ) : (
                    <CopyIcon className="size-3.5" />
                  )}
                </Button>
                {!inExpoGo && <Button
                  asChild
                  size="sm"
                  variant="outline"
                  className="size-7 p-0 shrink-0"
                >
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Open preview in new tab"
                  >
                    <ExternalLinkIcon className="size-3.5" />
                  </a>
                </Button>}
              </div>
            </PopoverContent>
          )}
        </Popover>
      </span>
    </div>
  );
};
