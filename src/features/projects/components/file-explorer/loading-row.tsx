import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

import { getItemPadding, ROW } from "./constants";

export const LoadingRow = ({
  className,
  level = 0,
}: {
  className?: string;
  level?: number;
}) => {
  return (
    <div className={cn(
      ROW, "text-muted-foreground",
      className,
    )}
      style={{ paddingLeft: getItemPadding(level, true) }}
    >
      <Spinner className="size-3.5 text-ring" />
    </div>
  );
};
