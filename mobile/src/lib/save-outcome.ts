/** `waiting`: no answer yet. Offline, a Convex mutation doesn't fail, it stays queued until the phone is online. */
export type SaveOutcome = "saved" | "rejected" | "waiting";

/** What became of a save within `ms`; `saving` resolves to false when the server refused it. */
export const saveOutcome = async (saving: Promise<boolean>, ms: number): Promise<SaveOutcome> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), ms);
  });
  const saved = await Promise.race([saving, limit]);
  clearTimeout(timer);
  return saved === undefined ? "waiting" : saved ? "saved" : "rejected";
};

/** What to ask before the editor closes; undefined when nothing can be lost. */
export const leaveQuestion = (outcome: SaveOutcome, name: string) => {
  if (outcome === "saved") return undefined;
  return outcome === "rejected"
    ? {
        title: `Couldn't save ${name}`,
        message: "Leave without saving? Your latest edits will be lost.",
        destructive: true,
      }
    : {
        title: `Still saving ${name}`,
        message: "Your edits aren't saved yet. If you leave, they are sent once you're online, as long as the app stays open.",
        destructive: false,
      };
};
