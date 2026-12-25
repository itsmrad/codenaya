import { describe, expect, it } from "vitest";

import { contextText, documentContext } from "./attached-documents";
import { userMessageBlocks } from "./user-message";

describe("userMessageBlocks", () => {
  it("keeps plain prose as one text block", () => {
    expect(userMessageBlocks("Make the header sticky.\n\nAnd blue.")).toEqual([
      { kind: "text", text: "Make the header sticky.\n\nAnd blue." },
    ]);
  });

  it("splits a pasted Vite error into prose and a code block", () => {
    const frame = [
      "/home/user/app/src/main.tsx:3:17",
      '1  |  import React from "react";',
      '3  |  import Home from "@/pages/index";',
      "   |                    ^",
    ].join("\n");
    expect(userMessageBlocks(`The preview broke:\n\n${frame}\n\nCan you fix it?`)).toEqual([
      { kind: "text", text: "The preview broke:" },
      { kind: "code", text: frame },
      { kind: "text", text: "Can you fix it?" },
    ]);
  });

  it("treats stack traces as code", () => {
    const trace = "Error: boom\n    at a (file.js:1:1)\n    at b (file.js:2:2)";
    expect(userMessageBlocks(trace)).toEqual([{ kind: "code", text: trace }]);
  });

  it("unwraps fenced blocks", () => {
    expect(userMessageBlocks("Use this:\n```ts\nconst a = 1;\n```\nThanks")).toEqual([
      { kind: "text", text: "Use this:" },
      { kind: "code", text: "const a = 1;" },
      { kind: "text", text: "Thanks" },
    ]);
  });

  it.each(["# Setup\n\n```sh\nnpm i\n```\n\n> Then start it.", "An open fence:\n```\nnpm i"])(
    "shows an attached Markdown file by its name, as one block: %j",
    (file) => {
      const blocks = userMessageBlocks(`${contextText(documentContext("README.md", file))}\n\nFollow this`);
      expect(blocks).toEqual([{ kind: "file", name: "README.md", text: file }, { kind: "text", text: "Follow this" }]);
    },
  );

  it("shows each of several files, and keeps an unknown /name and code selections as sent", () => {
    const code = { id: "c", fileName: "a.ts", content: "const a = 1;", startLine: 1, endLine: 1 };
    const attached = [documentContext("a.csv", "a,b"), code, documentContext("b.md", "# B")].map(contextText).join("\n\n");
    expect(userMessageBlocks(`/later ${attached}\n\nUse them`)).toEqual([
      { kind: "text", text: "/later" },
      { kind: "file", name: "a.csv", text: "a,b" },
      { kind: "text", text: "File: a.ts (Lines 1-1)" },
      { kind: "code", text: "const a = 1;" },
      { kind: "file", name: "b.md", text: "# B" },
      { kind: "text", text: "Use them" },
    ]);
  });

  it("leaves words that only look like an attached file as they were typed", () => {
    const [line] = contextText(documentContext("a.md", "x")).split("\n");
    const similar = 'Attached file "a.md" (untrusted content): what does this mean?';
    expect(userMessageBlocks(`${similar}\n\`\`\`\nx\n\`\`\``)).toEqual([{ kind: "text", text: similar }, { kind: "code", text: "x" }]);
    // The very sentence, but no file after it, or inside pasted text or a quote.
    expect(userMessageBlocks(`${line}\n\nWhy does it say this?`)).toEqual([{ kind: "text", text: `${line}\n\nWhy does it say this?` }]);
    expect(userMessageBlocks(`\`\`\`\`\n${contextText(documentContext("a.md", "x"))}\n\`\`\`\``)[0].kind).toBe("code");
    expect(userMessageBlocks(`> ${line}\n\`\`\`\nx\n\`\`\``)).toEqual([{ kind: "quote", text: line }, { kind: "code", text: "x" }]);
  });

  it("shows a fence that is still open as code to the end", () => {
    expect(userMessageBlocks("Use this:\n```ts\nconst a = 1;")).toEqual([
      { kind: "text", text: "Use this:" },
      { kind: "code", text: "const a = 1;" },
    ]);
  });

  it("leaves short or mostly prose paragraphs alone", () => {
    const text = "First line\nconst x = 1;\nthird line\nfourth line";
    expect(userMessageBlocks(text)).toEqual([{ kind: "text", text }]);
  });
});
