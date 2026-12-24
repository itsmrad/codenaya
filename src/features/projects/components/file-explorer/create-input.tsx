import { useState } from "react";
import { ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { getItemPadding, ROW } from "./constants";
import { onEntryKeyDown } from "./input-keys";

export const CreateInput = ({
  type,
  level,
  onSubmit,
  onCancel
}: {
  type: "file" | "folder",
  level: number,
  onSubmit: (name: string, restoreFocus: boolean) => void;
  onCancel: (restoreFocus: boolean) => void;
}) => {
  const [value, setValue] = useState("");

  const handleSubmit = (restoreFocus = false) => {
    const trimmedValue = value.trim();
    if (trimmedValue) {
      onSubmit(trimmedValue, restoreFocus);
    } else {
      onCancel(restoreFocus);
    }
  }

  return (
    <div className={cn(ROW, "bg-accent")}
      style={{ paddingLeft: getItemPadding(level, type === "file") }}
    >
      {type === "folder" && <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />}
      <input
        autoFocus
        type="text"
        aria-label={`New ${type} name`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="min-w-0 flex-1 self-stretch rounded-[7px] bg-transparent outline-none focus:ring-1 focus:ring-inset focus:ring-ring"
        onBlur={() => handleSubmit()}
        onKeyDown={(e) => onEntryKeyDown(e, handleSubmit, onCancel)}
      />
    </div>
  );
};
