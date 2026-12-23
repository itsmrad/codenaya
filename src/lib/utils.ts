import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// The theme's own shadows (globals.css), else they read as shadow colours and
// an override such as `shadow-none` would not replace them.
const twMerge = extendTailwindMerge({ extend: { theme: { shadow: ["card", "float"] } } })

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
