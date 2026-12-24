import { createContext, useContext } from "react";

import type { Id } from "../../../../../convex/_generated/dataModel";

export const UploadTargetContext = createContext<{
  pickFiles: (parentId?: Id<"files">) => void;
  dropFiles: (data: DataTransfer, parentId?: Id<"files">) => void;
} | null>(null);

export const useUploadTarget = () => useContext(UploadTargetContext);
