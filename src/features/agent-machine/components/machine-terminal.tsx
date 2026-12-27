"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { ClipboardPasteIcon, ExternalLinkIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { getTerminalTheme } from "@/lib/terminal-theme";

import "@xterm/xterm/css/xterm.css";

const openLink = (uri: string) => window.open(uri, "_blank", "noopener,noreferrer");

interface MachineTerminalProps {
  url: string;
  ticket: string;
  /** The connection is over, with one of the `CLOSE_` codes or the browser's own. */
  onClosed: (code: number) => void;
}

/**
 * The terminal of an agent machine (ADR 0026). It connects to the machine itself, so what is typed and
 * shown here passes no server of ours. Session Replay leaves it out.
 */
export const MachineTerminal = ({ url, ticket, onClosed }: MachineTerminalProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const { resolvedTheme } = useTheme();
  /** The latest address that the terminal shows as a link. Hard to hit in a terminal on a phone. */
  const [link, setLink] = useState<string>();
  const closed = useEffectEvent(onClosed);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const terminal = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.35,
      fontFamily: [getComputedStyle(container).getPropertyValue("--font-plex-mono").trim(), "monospace"].filter(Boolean).join(", "),
      allowTransparency: true,
      // Without its own question before a link opens.
      linkHandler: { activate: (_event, uri) => openLink(uri) },
    });
    terminalRef.current = terminal;
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    // Tab moves on like anywhere else, so the keyboard can leave the terminal.
    terminal.attachCustomKeyEventHandler((event) => event.key !== "Tab");
    const links = terminal.parser.registerOscHandler(8, (data) => {
      const uri = data.slice(data.indexOf(";") + 1);
      if (uri.startsWith("https://")) setLink(uri);
      return false;
    });
    terminal.open(container);
    fitAddon.fit();
    terminal.focus();

    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    let isOver = false;
    // First the ticket, which is good for this one connection, then only what the user types.
    socket.onopen = () => socket.send(JSON.stringify({ ticket, cols: terminal.cols, rows: terminal.rows }));
    socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => terminal.write(new Uint8Array(data));
    socket.onclose = ({ code }) => { if (!isOver) closed(code); };
    const typed = terminal.onData((data) => { if (socket.readyState === WebSocket.OPEN) socket.send(data); });

    return () => {
      isOver = true;
      socket.close();
      typed.dispose();
      links.dispose();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, [url, ticket]);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.options.theme = getTerminalTheme(resolvedTheme);
  }, [resolvedTheme, url, ticket]);

  const paste = async () => {
    try {
      terminalRef.current?.paste(await navigator.clipboard.readText());
      terminalRef.current?.focus();
    } catch {
      toast.error("Your browser didn't allow it. Paste into the terminal instead.");
    }
  };

  return (
    <div className="min-w-0 space-y-3">
      <div data-sentry-block className="rounded-md border border-border p-3">
        <div ref={containerRef} className="h-[min(20rem,40dvh)] min-w-0 [&_.xterm-viewport]:bg-transparent!" />
      </div>
      <div className="flex flex-wrap gap-2 max-sm:**:data-[slot=button]:min-h-11">
        {link && (
          <Button type="button" size="sm" onClick={() => openLink(link)}>
            <ExternalLinkIcon aria-hidden="true" />
            Open sign-in page
          </Button>
        )}
        <Button type="button" size="sm" variant="outline" onClick={paste}>
          <ClipboardPasteIcon aria-hidden="true" />
          Paste
        </Button>
      </div>
    </div>
  );
};
