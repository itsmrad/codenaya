import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { getItemPadding, ROW } from "./constants";
import { onEntryKeyDown } from "./input-keys";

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
    <div className={cn(ROW, "bg-accent")}
      style={{ paddingLeft: getItemPadding(level, type === "file") }}
    >
      {type === "folder" && (
        <ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground", isOpen && "rotate-90")} />
      )}
      <input
        autoFocus
        type="text"
        aria-label={`Rename ${type}`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="min-w-0 flex-1 self-stretch rounded-[7px] bg-transparent outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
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
