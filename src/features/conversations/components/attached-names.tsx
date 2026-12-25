import { FileTextIcon } from "lucide-react";

/** The files and code selections that go with a message being edited. */
export const AttachedNames = ({ names }: { names: string[] }) =>
  names.length > 0 && (
    <ul aria-label="Attached files" className="flex min-w-0 flex-wrap gap-1.5">
      {names.map((name, index) => (
        <li key={index} className="flex max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 text-xs text-muted-foreground">
          <FileTextIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate" title={name}>{name}</span>
        </li>
      ))}
    </ul>
  );
