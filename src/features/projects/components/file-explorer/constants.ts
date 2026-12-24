/** One line of the tree. */
export const ROW = "flex h-6.5 w-full items-center gap-[5px] rounded-[7px] text-[13.5px] pointer-coarse:h-11 pointer-coarse:pr-11 pointer-coarse:text-[15px]";

// Base padding for root level items (after project header)
export const BASE_PADDING = 8;
// Additional padding per nesting level
export const LEVEL_PADDING = 14;

export const getItemPadding = (level: number, isFile: boolean) => {
  // A file has no chevron: its name starts where a folder's name does.
  const fileOffset = isFile ? 19 : 0;
  return BASE_PADDING + level * LEVEL_PADDING + fileOffset;
};
