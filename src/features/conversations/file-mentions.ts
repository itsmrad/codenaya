import { isSecretPath } from "../../../convex/secretFiles";
import { type PathIndexFile, buildPathIndex, normalizePath } from "./agent-steps";

/**
 * Files a message points at with `@`: `@src/App.tsx`, or `@"my notes.txt"` for a
 * path the plain form can't hold. They are plain text in the message, so one that
 * is renamed later never blocks a send.
 */

/** Files the `@` menu shows at once. */
export const MAX_FILE_SUGGESTIONS = 20;
/** Files the note to the agent names. */
const MAX_NOTED_FILES = 20;

// Bounded, so a long run of dots stays cheap. "@" ends it: `@types/node@20` is a package.
const MENTION = /(?:^|[\s(])@(?:"([^"\n]{1,1000})"|([^\s@"'’`<>,;:!?*|\\]{1,1000}))/g;
// Without a file extension it is a package, a person or a decorator: `@types/node`, `@anna`, `@Injectable()`.
const FILE_EXTENSION = /\.[a-z][a-z0-9]*$/i;

/** Code is never a mention. A fence ends at one as long, and an unfinished one reaches to the end. */
const withoutCode = (text: string) => text.replace(/(`{3,})[\s\S]*?(?:\1|$)|`[^`\n]*`/g, "x");

/** The paths a message points at, each once, in order. */
export const parseFileMentions = (text: string): string[] => {
  const paths = [...withoutCode(text).matchAll(MENTION)].flatMap(([, quoted, plain]) => {
    // "(see @src/App.tsx)." ends in punctuation, not in a longer name.
    const path = quoted ?? plain.replace(/[.)\]}…]+$/, "");
    return normalizePath(path) === path && (quoted || FILE_EXTENSION.test(path)) ? [path] : [];
  });
  return [...new Set(paths)];
};

/** How a message points at `path`. */
export const fileMention = (path: string) =>
  parseFileMentions(`@${path}`)[0] === path ? `@${path}` : `@"${path}"`;

/** The `query` of an `@query` that ends at the cursor, given the text before it; undefined when there is none. */
export const mentionQuery = (beforeCursor: string) => {
  const text = withoutCode(beforeCursor);
  // An open backtick: inline code is being typed.
  if (text.slice(text.lastIndexOf("\n") + 1).includes("`")) return undefined;
  return text.match(/(?:^|[\s(])@([^\s@"'`]*)$/)?.[1];
};

/** The paths a user may point at, the last changed first. Secret files are left out: the agent can't read them. */
export const mentionablePaths = (files: (PathIndexFile & { type: "file" | "folder"; updatedAt: number })[]) => {
  const pathOf = buildPathIndex(files);
  return files
    .filter((file) => file.type === "file")
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .flatMap((file) => pathOf(file._id) ?? [])
    // The quoted form can't hold these.
    .filter((path) => !isSecretPath(path) && !/["`\n]/.test(path));
};

/** The first matches for `query`: a file name that starts with it, then one that holds it, then any path that does. */
export const searchPaths = (paths: string[], query: string) => {
  const wanted = query.toLowerCase();
  const ranked: string[][] = [[], [], []];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const at = lower.slice(lower.lastIndexOf("/") + 1).indexOf(wanted);
    if (at >= 0) ranked[at === 0 ? 0 : 1].push(path);
    else if (lower.includes(wanted)) ranked[2].push(path);
  }
  return ranked.flat().slice(0, MAX_FILE_SUGGESTIONS);
};

/** `request` with a note that names the files `text` points at, or as it is. */
export const withMentionNote = (request: string, text = request) => {
  const paths = parseFileMentions(text).filter((path) => !isSecretPath(path)).slice(0, MAX_NOTED_FILES);
  if (paths.length === 0) return request;
  return `${request}

[The user pointed at these project files with @: ${paths.map((path) => JSON.stringify(path)).join(", ")}. Read them first instead of searching for what is meant. If one is not in the project, look for the file it was renamed to. If it never was a file, such as a package name, ignore it here.]`;
};
