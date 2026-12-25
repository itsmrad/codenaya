"use client";

import { useQuery } from "convex/react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";

import { FileEditor } from "./file-editor";
import { parseTable, TABLE_ROW_CAP } from "./parse-table";
import { isHttpUrl, previewKind, tableDelimiter, UNDISPLAYABLE } from "./preview-kind";
import type { EditorSession } from "../editor-session";

const svgDataUrl = (content: string) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`;

const ImagePreview = ({ src, name }: { src: string; name: string }) => {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-sm">This picture could not be loaded.</p>
        <DownloadLink url={src} name={name} />
      </div>
    );
  }
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 overflow-auto p-4">
      {/* Project pictures are untrusted, so they stay in an img and never become inline SVG or HTML. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- storage and data URLs, not a Next asset */}
      <img
        // A CORS request: the WebContainer engine's COEP (require-corp) blocks
        // plain cross-origin images, and Convex storage sends CORS.
        crossOrigin={isHttpUrl(src) ? "anonymous" : undefined}
        src={src}
        onError={() => setFailedSrc(src)}
        alt={name}
        className="max-h-full max-w-full object-contain"
        onLoad={(event) => {
          const image = event.currentTarget;
          setSize({ width: image.naturalWidth, height: image.naturalHeight });
        }}
      />
      {size && (
        <p className="text-sm text-muted-foreground">
          {size.width} × {size.height} px
        </p>
      )}
    </div>
  );
};

const DownloadLink = ({ url, name }: { url: string; name: string }) => (
  <a className="text-sm underline" href={url} download={name} rel="noreferrer">
    Download {name}
  </a>
);

// `isolated` is null until the browser has been asked.
export const PdfView = ({ url, name, isolated }: { url: string; name: string; isolated: boolean | null }) => (
  <div className="flex size-full flex-col">
    <div className="flex justify-end border-b px-3 py-1.5">
      <DownloadLink url={url} name={name} />
    </div>
    {/* COEP (the WebContainer engine) blocks the framed file, so no frame there. */}
    {isolated === true && <p className="p-4 text-sm">This page cannot show PDFs. Download the file to open it.</p>}
    {/* CSP is only frame-ancestors 'none', so a blob: or https frame is allowed. The download stays visible if the frame is empty. */}
    {isolated === false && <iframe title={name} src={url} className="min-h-0 w-full flex-1 border-0" />}
  </div>
);

const noSubscribe = () => () => {};

const PdfPreview = ({ url, name }: { url: string; name: string }) => {
  const isolated = useSyncExternalStore(noSubscribe, () => window.crossOriginIsolated, () => null);
  return <PdfView url={url} name={name} isolated={isolated} />;
};

const TablePreview = ({
  file,
  text,
  sessions,
}: {
  file: { _id: Id<"files">; name: string; content?: string; storageId?: string };
  text: string;
  sessions: Map<Id<"files">, EditorSession>;
}) => {
  const [raw, setRaw] = useState(false);
  const parsed = useMemo(() => parseTable(text, tableDelimiter(file.name)), [text, file.name]);
  const header = parsed.rows[0] ?? [];
  const body = parsed.rows.slice(1);

  if (raw) {
    if (!file.storageId) {
      return (
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex justify-end border-b px-3 py-1.5">
            <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setRaw(false)}>Show table</Button>
          </div>
          <div className="min-h-0 flex-1">
            <FileEditor file={file} sessions={sessions} />
          </div>
        </div>
      );
    }
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex justify-end border-b px-3 py-1.5">
          <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setRaw(false)}>Show table</Button>
        </div>
        <pre className="min-h-0 flex-1 overflow-auto p-3 text-sm">{text}</pre>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5">
        <p className="text-sm text-muted-foreground">
          {parsed.truncated
            ? `Showing the first ${TABLE_ROW_CAP} rows.`
            : `${parsed.rows.length} ${parsed.rows.length === 1 ? "row" : "rows"}.`}
        </p>
        <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setRaw(true)}>Show raw text</Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="sticky top-0 bg-muted">
            <tr>
              {header.map((cell, index) => (
                <th key={index} className="border-b px-2 py-1.5 font-medium">{cell}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex} className="border-b px-2 py-1.5 align-top">{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const SvgPreview = ({
  file,
  src,
  sessions,
}: {
  file: { _id: Id<"files">; name: string; content?: string };
  src: string;
  sessions: Map<Id<"files">, EditorSession>;
}) => {
  const [source, setSource] = useState(false);
  if (source && file.content != null) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex justify-end border-b px-3 py-1.5">
          <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setSource(false)}>Show picture</Button>
        </div>
        <div className="min-h-0 flex-1">
          <FileEditor file={file} sessions={sessions} />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      {file.content != null && (
        <div className="flex justify-end border-b px-3 py-1.5">
          <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => setSource(true)}>Show source</Button>
        </div>
      )}
      <div className="min-h-0 flex-1">
        <ImagePreview src={src} name={file.name} />
      </div>
    </div>
  );
};

export const FilePreview = ({
  file,
  sessions,
}: {
  file: {
    _id: Id<"files">;
    name: string;
    content?: string;
    storageId?: string;
  };
  sessions: Map<Id<"files">, EditorSession>;
}) => {
  const kind = previewKind(file.name);
  const storedUrl = useQuery(
    api.files.getFileStorageUrl,
    file.storageId ? { id: file._id } : "skip",
  );
  const url = storedUrl && isHttpUrl(storedUrl) ? storedUrl : null;
  const [binaryText, setBinaryText] = useState<string | "error" | null>(null);

  useEffect(() => {
    if (kind !== "table" || !file.storageId || !url) return;
    let cancelled = false;
    fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error("fetch");
        return response.text();
      })
      .then((text) => {
        if (!cancelled) setBinaryText(text);
      })
      .catch(() => {
        if (!cancelled) setBinaryText("error");
      });
    return () => {
      cancelled = true;
    };
  }, [kind, file.storageId, url]);

  if (file.storageId && storedUrl === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  }

  if (kind === "image") {
    const src = url ?? (file.content != null && file.name.toLowerCase().endsWith(".svg")
      ? svgDataUrl(file.content)
      : null);
    if (!src) return <Undisplayable />;
    if (file.name.toLowerCase().endsWith(".svg")) {
      return <SvgPreview file={file} src={src} sessions={sessions} />;
    }
    return <ImagePreview src={src} name={file.name} />;
  }

  if (kind === "pdf") {
    if (!url) return <Undisplayable />;
    return <PdfPreview url={url} name={file.name} />;
  }

  if (kind === "table") {
    if (file.storageId) {
      if (!url || binaryText === "error") {
        return <Undisplayable url={url} name={file.name} />;
      }
      if (binaryText == null) {
        return <p className="p-4 text-sm text-muted-foreground">Loading table…</p>;
      }
      return <TablePreview file={file} text={binaryText} sessions={sessions} />;
    }
    return <TablePreview file={file} text={file.content ?? ""} sessions={sessions} />;
  }

  return <Undisplayable />;
};

const Undisplayable = ({ url, name }: { url?: string | null; name?: string }) => (
  <div className="size-full flex items-center justify-center">
    <div className="flex flex-col items-center gap-2.5 max-w-md text-center">
      <p className="text-sm">{UNDISPLAYABLE}</p>
      {url && name && <DownloadLink url={url} name={name} />}
    </div>
  </div>
);
