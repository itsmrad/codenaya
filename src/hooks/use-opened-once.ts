import { useState } from "react";

/** True from the first time `open` is: a dialog loaded on demand mounts then, and stays so it closes as before. */
export const useOpenedOnce = (open: boolean) => {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened;
};
