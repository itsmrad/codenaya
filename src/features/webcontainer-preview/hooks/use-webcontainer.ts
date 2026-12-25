import { useCallback, useEffect, useRef, useState } from "react";
import type { WebContainer, WebContainerProcess } from "@webcontainer/api";

import { buildFileTree } from "@/features/webcontainer-preview/utils/file-tree";
import { createContainerSync } from "@/features/webcontainer-preview/utils/sync-files";
import { installKey } from "@/features/webcontainer-preview/utils/install-key";
import {
  WEBCONTAINER_VITE_PINS,
  pinViteForWebContainer,
} from "@/features/webcontainer-preview/utils/vite-pin";
import { injectPreviewBridge } from "@/features/sandbox-preview/utils/preview-bridge";
import { serialiseDotenv } from "@/features/integrations/dotenv";
import { buildBinaryFileList, buildFlatFileList } from "@/features/sandbox-preview/utils/file-tree";
import {
  NOTHING_TO_PREVIEW,
  STATIC_SERVE_COMMAND,
  bootPlan,
} from "@/features/sandbox-preview/utils/boot-plan";

import { Doc } from "../../../../convex/_generated/dataModel";

// Singleton WebContainer instance
let webcontainerInstance: WebContainer | null = null;
let bootPromise: Promise<WebContainer> | null = null;
/** Knows the project files this page put in that instance, so it can remove those the project drops. */
const containerSync = createContainerSync();

const getWebContainer = async (): Promise<WebContainer> => {
  if (webcontainerInstance) {
    return webcontainerInstance;
  }

  if (!bootPromise) {
    const { WebContainer: WC } = await import("@webcontainer/api");
    bootPromise = WC.boot({ coep: "require-corp" });
  }

  webcontainerInstance = await bootPromise;
  return webcontainerInstance;
};

interface UseWebContainerProps {
  files?: Doc<"files">[];
  enabled: boolean;
  /**
   * Public environment variables only.
   *
   * WebContainer boots in this page, so anything mounted here is readable by the
   * end user in devtools and by anyone they share a preview with. Secret values are
   * deliberately not accepted — the type makes that a compile-time property rather
   * than a convention someone has to remember. Secrets reach the E2B sandbox
   * instead, which runs server-side.
   */
  publicEnv?: Array<{ key: string; value: string }>;
};

export const useWebContainer = ({
  files,
  enabled,
  publicEnv,
}: UseWebContainerProps) => {
  const [status, setStatus] = useState<
    "idle" | "booting" | "installing" | "running" | "error"
  >("idle");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restartKey, setRestartKey] = useState(0);
  const [terminalOutput, setTerminalOutput] = useState("");
  const [prevEnabled, setPrevEnabled] = useState(enabled);

  // Reset preview state as soon as the preview is disabled
  if (enabled !== prevEnabled) {
    setPrevEnabled(enabled);
    if (!enabled) {
      setStatus("idle");
      setPreviewUrl(null);
      setError(null);
    }
  }

  const containerRef = useRef<WebContainer | null>(null);
  const installProcessRef = useRef<WebContainerProcess | null>(null);
  const devProcessRef = useRef<WebContainerProcess | null>(null);
  const hasStartedRef = useRef(false);
  /** What the container's packages were installed from. */
  const installKeyRef = useRef<string | null>(null);

  // Initial boot and mount
  useEffect(() => {
    if (!enabled || !files || files.length === 0 || hasStartedRef.current) {
      return;
    }

    hasStartedRef.current = true;
    installKeyRef.current = installKey(buildFlatFileList(files));

    const start = async () => {
      try {
        setStatus("booting");
        setError(null);
        setTerminalOutput("");

        const appendOutput = (data: string) => {
          setTerminalOutput((prev) => prev + data);
        };

        const plan = bootPlan(
          buildFlatFileList(files).map((file) => file.path),
        );
        if (plan === "none") {
          throw new Error(NOTHING_TO_PREVIEW);
        }

        const container = await getWebContainer();
        containerRef.current = container;

        const fileTree = buildFileTree(files);
        const flatFiles = buildFlatFileList(files);
        const binaryFiles = buildBinaryFileList(files);
        // Restart reuses the instance, and `mount` only adds to it.
        await containerSync.prepare(container.fs, flatFiles, binaryFiles);
        await container.mount(fileTree);
        await containerSync.copyPictures(container.fs);
        // Reports the app's runtime errors to the IDE (#223); only the mounted copy changes.
        const rootIndex = files.find((file) => file.name === "index.html" && !file.parentId);
        if (rootIndex?.content) {
          await container.fs.writeFile("index.html", injectPreviewBridge(rootIndex.content));
        }
        const rootPackage = files.find((file) => file.name === "package.json" && !file.parentId);
        const pinnedPackage = rootPackage?.content && pinViteForWebContainer(rootPackage.content);
        if (pinnedPackage) {
          await container.fs.writeFile("package.json", pinnedPackage);
        }
        // Same stream as `$ npm install` / `$ npm run dev`. The Logs panel is an
        // xterm viewport of the tail, so a line written before install has scrolled
        // out by the time it is read. Emit it under Vite's banner instead.
        const pinNotice = pinnedPackage
          ? `WebContainer preview: using vite ${WEBCONTAINER_VITE_PINS.vite} + @vitejs/plugin-react ` +
            `${WEBCONTAINER_VITE_PINS["@vitejs/plugin-react"]} (Vite 8 HMR is unreliable here; ` +
            `the project's package.json is unchanged).\n`
          : null;
        let pinNoticePending = Boolean(pinNotice);
        let devTail = "";
        const emitPinNotice = () => {
          if (!pinNoticePending || !pinNotice) return;
          pinNoticePending = false;
          appendOutput(pinNotice);
        };

        // Public environment variables only. This runs in the browser, so a secret
        // written here would be readable by the end user and by anyone they share
        // the preview with — that is why `publicEnv` is the only env input this
        // hook accepts.
        if (publicEnv && publicEnv.length > 0) {
          const dotenv = serialiseDotenv(publicEnv);
          await container.fs.writeFile(".env", dotenv);
          await container.fs.writeFile(".env.local", dotenv);
          appendOutput(
            `Injected ${publicEnv.length} public environment variable(s): ` +
              `${publicEnv.map((e) => e.key).join(", ")}\n`,
          );
        }

        container.on("server-ready", (_port, url) => {
          setPreviewUrl(url);
          setStatus("running");
        });

        setStatus("installing");

        if (plan === "static") {
          appendOutput("No package.json found, serving index.html statically.\n");
        } else {
          // Parse install command (default: npm install)
          const installCmd = "npm install";
          const [installBin, ...installArgs] = installCmd.split(" ");
          appendOutput(`$ ${installCmd}\n`)
          const installProcess = await container.spawn(installBin, installArgs);
          installProcessRef.current = installProcess;
          installProcess.output.pipeTo(
            new WritableStream({
              write(data) {
                appendOutput(data);
              },
            })
          );
          const installExitCode = await installProcess.exit;

          if (installExitCode !== 0) {
            // The exit code arrives unsigned: -2 reads as 4294967294.
            // No dev banner is coming; keep the pin visible next to the failure.
            emitPinNotice();
            throw new Error(
              `${installCmd} failed with code ${installExitCode | 0}`
            );
          }
        }

        // Parse dev command (default: npm run dev)
        const devCmd =
          plan === "static"
            ? STATIC_SERVE_COMMAND
            : "npm run dev";
        const [devBin, ...devArgs] = devCmd.split(" ");
        appendOutput(`\n$ ${devCmd}\n`);
        const devProcess = await container.spawn(devBin, devArgs);
        devProcessRef.current = devProcess;
        devProcess.output.pipeTo(
          new WritableStream({
            write(data) {
              appendOutput(data);
              if (!pinNoticePending) return;
              // ANSI colour codes can split the banner across chunks.
              devTail = (devTail + data).slice(-80);
              if (devTail.includes("ready in")) emitPinNotice();
            },
          })
        );
      } catch (error) {
        setError(error instanceof Error ? error.message : "Unknown error");
        setStatus("error");
      }
    };

    start();
  }, [
    enabled,
    files,
    publicEnv,
    restartKey,
  ]);

  // Restart the WebContainer processes
  const restart = useCallback(() => {
    installProcessRef.current?.kill();
    devProcessRef.current?.kill();
    installProcessRef.current = null;
    devProcessRef.current = null;

    hasStartedRef.current = false;
    setStatus("idle");
    setPreviewUrl(null);
    setError(null);
    setRestartKey((k) => k + 1);
  }, []);

  // Sync file changes (hot-reload)
  useEffect(() => {
    const container = containerRef.current;
    // A failed install is tried again once its packages change.
    if (!container || !files || (status !== "running" && status !== "error")) return;

    const timeoutId = setTimeout(() => {
      const projectFiles = buildFlatFileList(files);
      // Writing package.json installs nothing, so start again with the new packages.
      const key = installKey(projectFiles);
      if (key !== null && key !== installKeyRef.current) return restart();
      if (status === "error") return;
      const flatFiles = projectFiles.map((file) =>
        file.path === "index.html" ? { ...file, content: injectPreviewBridge(file.content) } : file,
      );
      void containerSync
        .writeText(container.fs, flatFiles, buildBinaryFileList(files))
        .then(() => containerSync.copyPictures(container.fs));
    }, 500);

    return () => clearTimeout(timeoutId);
  }, [files, status, restart]);

  // Reset when disabled
  useEffect(() => {
    if (!enabled) {
      hasStartedRef.current = false;
    }
  }, [enabled]);

  return {
    status,
    previewUrl,
    error,
    restart,
    terminalOutput,
  };
};
