import { type RefObject, type SyntheticEvent, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ComposerMenu, useComposerMenu } from "@/components/composer-menu";
import { FileTypeIcon } from "@/components/file-type-icon";
import { useFiles } from "@/features/projects/hooks/use-files";

import type { Id } from "../../../../convex/_generated/dataModel";
import { fileMention, mentionQuery, mentionablePaths, searchPaths } from "../file-mentions";

/**
 * State for the composer's `@` files picker: the project's files matching the
 * `@query` being typed at the cursor. It opens only by typing, so moving the
 * cursor through a finished message never takes Enter away from sending.
 */
export const useFileMentionMenu = (
  projectId: Id<"projects">,
  input: string,
  setInput: (value: string) => void,
  textareaRef: RefObject<HTMLTextAreaElement | null>,
) => {
  const files = useFiles(projectId);
  // The text and cursor after the last keystroke. A text from elsewhere (another chat's draft) doesn't match it.
  const [typed, setTyped] = useState<{ input: string; cursor: number } | null>(null);
  const cursorAfterPick = useRef<number | null>(null);

  const cursor = typed?.input === input ? typed.cursor : 0;
  const query = mentionQuery(input.slice(0, cursor));
  const typing = query !== undefined;
  // Only while a mention is typed: a run changes the files all the time.
  const paths = useMemo(() => (typing && files ? mentionablePaths(files) : []), [files, typing]);
  const items = useMemo(
    () =>
      searchPaths(paths, query ?? "").map((path) => {
        const slash = path.lastIndexOf("/");
        return { key: path, value: path, label: path.slice(slash + 1), detail: path.slice(0, Math.max(slash, 0)) };
      }),
    [paths, query],
  );

  const menu = useComposerMenu(input, items, (path) => {
    const before = `${input.slice(0, cursor - (query ?? "").length - 1)}${fileMention(path)} `;
    cursorAfterPick.current = before.length;
    setInput(before + input.slice(cursor).replace(/^ /, ""));
    setTyped(null);
  });

  // React leaves the cursor at the end of a value it sets.
  useLayoutEffect(() => {
    if (cursorAfterPick.current === null) return;
    textareaRef.current?.setSelectionRange(cursorAfterPick.current, cursorAfterPick.current);
    cursorAfterPick.current = null;
  }, [input, typed, textareaRef]);

  return {
    ...menu,
    onType: ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>) =>
      setTyped({ input: currentTarget.value, cursor: currentTarget.selectionStart }),
    /** Moving the cursor away closes the menu. */
    onSelectionChange: ({ currentTarget }: SyntheticEvent<HTMLTextAreaElement>) => {
      if (typed && (currentTarget.selectionStart !== typed.cursor || currentTarget.selectionEnd !== typed.cursor)) setTyped(null);
    },
  };
};

/** The files list shown above the composer while an `@file` is typed. */
export const FileMentionMenu = ({ menu }: { menu: ReturnType<typeof useFileMentionMenu> }) => (
  <ComposerMenu
    menu={menu}
    heading="Files"
    hint="Type to search files"
    icon={({ label }) => <FileTypeIcon fileName={label} autoAssign className="size-4 shrink-0" />}
  />
);
