import { describe, expect, it } from "vitest";

import { contextText, documentContext } from "./attached-documents";
import {
  MAX_FILE_SUGGESTIONS,
  fileMention,
  mentionQuery,
  mentionablePaths,
  parseFileMentions,
  searchPaths,
  withMentionNote,
} from "./file-mentions";

describe("parseFileMentions", () => {
  it("reads the user's words after an attached Markdown file, not the file", () => {
    const file = "Text\n```\nsee @src/Old.tsx";
    expect(parseFileMentions(`${contextText(documentContext("a.md", file))}\n\nFix @src/App.tsx`)).toEqual(["src/App.tsx"]);
  });

  it("reads the user's words after selected code that opens a code block without closing it", () => {
    const code = contextText({ id: "c", fileName: "README.md", content: "# Setup\n```bash\nnpm i @src/Old.tsx", startLine: 1, endLine: 3 });
    expect(parseFileMentions(`${code}\n\nFix @src/App.tsx`)).toEqual(["src/App.tsx"]);
  });

  it.each([
    ["@src/App.tsx is broken", ["src/App.tsx"]],
    ["fix @src/App.tsx.", ["src/App.tsx"]],
    ["(see @src/App.tsx), then @a.css", ["src/App.tsx", "a.css"]],
    ["@src/App.tsx's header", ["src/App.tsx"]],
    ["line\n@app/[id]/(shop)/page.tsx", ["app/[id]/(shop)/page.tsx"]],
    ["@a.ts @a.ts @b.ts", ["a.ts", "b.ts"]],
    ['read @"my notes.txt" and @"Dockerfile"', ["my notes.txt", "Dockerfile"]],
  ])("reads %j", (text, paths) => expect(parseFileMentions(text)).toEqual(paths));

  it.each([
    "install @types/node and @tanstack/react-query@5.1",
    "write to anna@example.com",
    "ask @anna",
    "use @Injectable() here",
    "`@src/App.tsx`",
    "```css\n@import url(a.css);\n @src/App.tsx\n```",
    "```\n@src/App.tsx",
    "@/lib/utils.ts",
    "@../secret.ts",
    "@",
  ])("finds nothing in %j", (text) => expect(parseFileMentions(text)).toEqual([]));

  it("stays fast on a long run of dots", () => {
    const start = performance.now();
    parseFileMentions(` @${".".repeat(50_000)}`.repeat(2));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

it("writes a mention that reads back as the same path", () => {
  const paths = ["src/App.tsx", "Dockerfile", "my notes.txt", "app/@modal/page.tsx", "it's.md", ".gitignore", "clip.3gp"];
  for (const path of paths) expect(parseFileMentions(`Look at ${fileMention(path)} please`)).toEqual([path]);
  expect(fileMention("src/App.tsx")).toBe("@src/App.tsx");
  expect(fileMention("Dockerfile")).toBe('@"Dockerfile"');
});

describe("mentionQuery", () => {
  it.each([
    ["@", ""],
    ["fix @src/Ap", "src/Ap"],
    ["fix (@Ap", "Ap"],
    ["`a` then @Ap", "Ap"],
  ])("opens after %j", (text, query) => expect(mentionQuery(text)).toBe(query));

  it.each(["", "anna@example", "@App.tsx ", "`@Ap", "```\n@Ap", "@types/node@"])("stays closed after %j", (text) =>
    expect(mentionQuery(text)).toBeUndefined(),
  );
});

describe("the files to pick from", () => {
  const file = (name: string, updatedAt = 1, parentId?: string, type: "file" | "folder" = "file") => ({
    _id: name, name, updatedAt, type, ...(parentId ? { parentId } : {}),
  });

  it("lists files by path, the last changed first, without folders and secret files", () => {
    const files = [
      file("src", 9, undefined, "folder"), file("App.tsx", 1, "src"), file("main.tsx", 5, "src"),
      file(".env"), file(".env.local", 1, "src"), file("server.pem"), file(".env.example"), file('odd".txt'),
    ];
    expect(mentionablePaths(files)).toEqual(["src/main.tsx", "src/App.tsx", ".env.example"]);
  });

  it("ranks a file's name over its folders, and stops at the limit", () => {
    expect(searchPaths(["button/index.ts", "src/IconButton.tsx", "src/Button.tsx", "a.ts"], "BUTTON"))
      .toEqual(["src/Button.tsx", "src/IconButton.tsx", "button/index.ts"]);
    expect(searchPaths(Array.from({ length: 5000 }, (_, i) => `f${i}.ts`), "")).toHaveLength(MAX_FILE_SUGGESTIONS);
  });
});

it("notes the files for the agent, never a secret one", () => {
  expect(withMentionNote("Fix it")).toBe("Fix it");
  expect(withMentionNote("Show @.env")).toBe("Show @.env");
  const noted = withMentionNote("Fix @src/App.tsx and @.env.local");
  expect(noted).toMatch(/^Fix @src\/App\.tsx and @\.env\.local\n\n\[/);
  expect(noted.split("\n\n")[1]).toContain('with @: "src/App.tsx". Read');
  // Only what the user wrote counts, not what was added to it.
  expect(withMentionNote("Fix it\n\n@page.ts", "Fix it")).toBe("Fix it\n\n@page.ts");
});
