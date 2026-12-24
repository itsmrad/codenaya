import { DownloadIcon, LoaderIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { useDownloadZip } from "../hooks/use-download-zip";

/** The parent holds the download, and renders the scan dialog for `zip.gate`. */
export const DownloadZipButton = ({ zip }: { zip: ReturnType<typeof useDownloadZip> }) => {
  const { download, isDownloading, isBusy, gate } = zip;

  let label = "Download ZIP";
  if (isDownloading) label = "Preparing ZIP...";
  if (gate.checking) label = "Checking for secrets...";

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="w-full"
      disabled={isBusy}
      onClick={download}
    >
      {isBusy ? (
        <LoaderIcon className="size-4 animate-spin" />
      ) : (
        <DownloadIcon className="size-4" />
      )}
      {label}
    </Button>
  );
};
