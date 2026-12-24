"use client";

import { useCallback, useEffect, useState } from "react";

import type { readPreviewMessage } from "../utils/preview-bridge";
import { NO_ACTIVITY, addActivity, type AppActivity } from "../utils/preview-inspector";

/** How long a loaded page has to answer before it counts as unable to report. */
const ANSWER_TIMEOUT_MS = 3000;

/**
 * The running app's console messages and requests, as its page reports them while
 * `asking`. In memory only, and gone when the app loads a new page, as in a browser.
 */
export const useAppActivity = ({
  asking,
  loaded,
  post,
}: {
  asking: boolean;
  /** The preview's frame finished loading its current page. */
  loaded: boolean;
  /** Posts to the preview's verified origin. */
  post: (kind: "inspect:on" | "inspect:off") => void;
}) => {
  const [activity, setActivity] = useState(NO_ACTIVITY);
  // "silent": this page never answered, e.g. a sandbox started before this existed.
  const [link, setLink] = useState<"waiting" | "open" | "silent">("waiting");
  const [wasLoaded, setWasLoaded] = useState(loaded);
  if (wasLoaded !== loaded) {
    setWasLoaded(loaded);
    if (!loaded) setLink("waiting");
  }

  useEffect(() => {
    if (!asking) return;
    post("inspect:on");
    return () => post("inspect:off");
  }, [asking, post]);

  useEffect(() => {
    if (!asking || !loaded || link !== "waiting") return;
    const timer = setTimeout(() => setLink("silent"), ANSWER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [asking, loaded, link]);

  /** Takes every message the preview sends; only new pages and activity matter here. */
  const receive = useCallback(
    (reported: ReturnType<typeof readPreviewMessage>) => {
      if (reported?.kind === "page") {
        setActivity(NO_ACTIVITY);
        setLink("waiting");
        // The new page starts out silent.
        if (asking) post("inspect:on");
      } else if (reported?.kind === "inspect") {
        setLink("open");
        setActivity((previous) => addActivity(previous, reported));
      }
    },
    [asking, post],
  );
  const clear = useCallback(
    (list: keyof AppActivity) => setActivity((previous) => ({ ...previous, [list]: NO_ACTIVITY[list] })),
    [],
  );

  return { activity, silent: link === "silent", receive, clear };
};
