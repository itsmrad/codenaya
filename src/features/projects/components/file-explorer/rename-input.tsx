import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { FileTypeIcon, FolderTypeIcon } from "@/components/file-type-icon";
import { getItemPadding } from "./constants";
import { onEntryKeyDown } from "./input-keys";
import { cn } from "@/lib/utils";

export const RenameInput = ({
  type,
  defaultValue,
  isOpen,
  level,
  onSubmit,
  onCancel
}: {
  type: "file" | "folder",
  defaultValue: string;
  isOpen?: boolean;
  level: number,
  onSubmit: (name: string, restoreFocus: boolean) => void;
  onCancel: (restoreFocus: boolean) => void;
}) => {
  const [value, setValue] = useState(defaultValue);

  const handleSubmit = (restoreFocus = false) => {
    const trimmedValue = value.trim() || defaultValue;
    onSubmit(trimmedValue, restoreFocus);
  }

  return (
    <div className="w-full flex items-center gap-1 h-5.5 bg-accent/30"
      style={{ paddingLeft: getItemPadding(level, type === "file") }}
    >
      <div className="flex items-center gap-0.5">
        {type === "folder" && (
          <ChevronRightIcon className={cn(
            "size-4 shrink-0 text-muted-foreground",
            isOpen && "rotate-90",
          )} />
        )}
        {type === "file" && (
          <FileTypeIcon fileName={value} autoAssign className="size-4" />
        )}
        {type === "folder" && (
          <FolderTypeIcon className="size-4" folderName={value} />
        )}
      </div>
      <input
        autoFocus
        type="text"
        aria-label={`Rename ${type}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
        onBlur={() => handleSubmit()}
        onKeyDown={(e) => onEntryKeyDown(e, handleSubmit, onCancel)}
        onFocus={(e) => {
          if (type === "folder") {
            e.currentTarget.select();
          } else {
            const value = e.currentTarget.value;
            const lastDotIndex = value.lastIndexOf(".");
            if (lastDotIndex > 0) {
              e.currentTarget.setSelectionRange(0, lastDotIndex);
            } else {
              e.currentTarget.select();
            }
          }
        }}
      />
    </div>
  );
};
