import { useSyncExternalStore } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";

/**
 * Reduced motion for markup that depends on it: `false` while hydrating, like
 * the server, then the real value, so the first render always matches.
 * Apart from reveal.tsx: the sign-in pages use it and must not load the motion library.
 */
export const useHydratedReducedMotion = () =>
  useSyncExternalStore(
    (onChange) => {
      const query = matchMedia(REDUCE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => matchMedia(REDUCE).matches,
    () => false,
  );
