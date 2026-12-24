"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { useFilesWithContent } from "@/features/projects/hooks/use-files";
import type { Id } from "../../../../convex/_generated/dataModel";

import { FileEditor } from "./file-editor";
import { parseTable, TABLE_ROW_CAP } from "./parse-table";
import { isHttpUrl, previewKind, tableDelimiter } from "./preview-kind";
import type { EditorSession } from "../editor-session";

const UNDISPLAYABLE =
  "The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding.";

const storageUrlFor = (
  files: { _id: string; storageUrl: string | null }[] | undefined,
  fileId: string,
) => {
  const url = files?.find((file) => file._id === fileId)?.storageUrl ?? null;
  return url && isHttpUrl(url) ? url : null;
};

const ImagePreview = ({ src, name }: { src: string; name: string }) => {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  return (
    <div className="flex size-full flex-col items-center justify-center gap-2 overflow-auto p-4">
      {/* Project pictures are untrusted, so they stay in an img and never become inline SVG or HTML. */}
      {/* eslint-disable-next-line @next/next/no-img-element -- storage and blob URLs, not a Next asset */}
      <img
        src={src}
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

const PdfPreview = ({ url, name }: { url: string; name: string }) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | undefined;
    let cancelled = false;
    setSrc(null);
    setFailed(false);
    fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error("fetch");
        const blob = await response.blob();
        const pdf = blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
        objectUrl = URL.createObjectURL(pdf);
        if (!cancelled) setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (failed) {
    return (
      <div className="flex size-full flex-col items-center justify-center gap-2.5 p-4 text-center">
        <p className="text-sm">This PDF could not be shown.</p>
        <a className="text-sm underline" href={url} download={name} rel="noreferrer">
          Download {name}
        </a>
      </div>
    );
  }

  if (!src) {
    return <p className="p-4 text-sm text-muted-foreground">Loading PDF…</p>;
  }

  return (
    <div className="flex size-full flex-col">
      <div className="flex justify-end border-b px-3 py-1.5">
        <a className="text-sm underline" href={url} download={name} rel="noreferrer">
          Download
        </a>
      </div>
      <iframe title={name} src={src} className="min-h-0 w-full flex-1 border-0" />
    </div>
  );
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
            <Button size="sm" variant="outline" onClick={() => setRaw(false)}>Show table</Button>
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
          <Button size="sm" variant="outline" onClick={() => setRaw(false)}>Show table</Button>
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
        <Button size="sm" variant="outline" onClick={() => setRaw(true)}>Show raw text</Button>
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

export const FilePreview = ({
  file,
  projectId,
  sessions,
}: {
  file: {
    _id: Id<"files">;
    name: string;
    content?: string;
    storageId?: string;
  };
  projectId: Id<"projects">;
  sessions: Map<Id<"files">, EditorSession>;
}) => {
  const kind = previewKind(file.name);
  const files = useFilesWithContent(file.storageId ? projectId : null);
  const storedUrl = storageUrlFor(files, file._id);
  const [binaryText, setBinaryText] = useState<string | null>(null);
  const svgSrc = useMemo(() => {
    if (file.storageId || !file.name.toLowerCase().endsWith(".svg") || file.content == null) return null;
    return URL.createObjectURL(new Blob([file.content], { type: "image/svg+xml" }));
  }, [file.content, file.name, file.storageId]);

  useEffect(() => () => {
    if (svgSrc) URL.revokeObjectURL(svgSrc);
  }, [svgSrc]);

  useEffect(() => {
    if (kind !== "table" || !file.storageId || !storedUrl) {
      setBinaryText(null);
      return;
    }
    let cancelled = false;
    fetch(storedUrl)
      .then((response) => {
        if (!response.ok) throw new Error("fetch");
        return response.text();
      })
      .then((text) => {
        if (!cancelled) setBinaryText(text);
      })
      .catch(() => {
        if (!cancelled) setBinaryText(null);
      });
    return () => {
      cancelled = true;
    };
  }, [kind, file.storageId, storedUrl]);

  if (kind === "image") {
    const src = storedUrl ?? svgSrc;
    if (!src) return <Undisplayable />;
    return <ImagePreview src={src} name={file.name} />;
  }

  if (kind === "pdf") {
    if (!storedUrl) return <Undisplayable />;
    return <PdfPreview url={storedUrl} name={file.name} />;
  }

  if (kind === "table") {
    const text = file.storageId ? binaryText : (file.content ?? "");
    if (file.storageId && text == null) {
      return storedUrl
        ? <p className="p-4 text-sm text-muted-foreground">Loading table…</p>
        : <Undisplayable />;
    }
    return <TablePreview file={file} text={text ?? ""} sessions={sessions} />;
  }

  return <Undisplayable />;
};

const Undisplayable = () => (
  <div className="size-full flex items-center justify-center">
    <div className="flex flex-col items-center gap-2.5 max-w-md text-center">
      <p className="text-sm">{UNDISPLAYABLE}</p>
    </div>
  </div>
);
