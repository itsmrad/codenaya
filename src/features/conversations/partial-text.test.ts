import { describe, expect, it } from "vitest";

import { sanitizeAgentText } from "./agent-steps";
import { partialReplyText } from "./partial-text";
import { splitSuggestions } from "./suggestions";

const ID = "j977re57j3xkq2m8d4fz6t1vn0c5ab7e";
const UNKNOWN_ID = "k57abc12def34ghi56jkl78mno90pqr1";
const pathOf = (id: string): string | undefined => (id === ID ? "src/App.tsx" : undefined);

const BLOCK = "<suggestions>\n[publish] Publish the site\n- Add dark mode\n</suggestions>";
const SAMPLES: Record<string, string> = {
  prose: "I built the page. It has a hero, 3 cards and a footer.\n\nIt works with every browser, and the id: field is set.\nDone",
  lists: "Changes:\n- Added a form\n* Saved entries\n  - nested\n1. First\n2) Second\n\n---\n| a | b |\n|---|---|\n",
  "fenced code": "Run this:\n```bash\nnpm run dev\n```\nThen:\n\n```tsx title=\"a.tsx\"\nconst a = <T,>(x: T) => [x];\n```\nDone.",
  "code left as written": `See:\n\`\`\`html\n<tool_call a\n<|x\nid:\n${ID} with ID "${ID}"\n- [publish]\n\`\`\`\nOpened ${ID}.\n`,
  "other fences": `~~~js\nconst id = "${ID}";\n~~~\n\`\`\`\`md\n\`\`\`js\nlet a;\n\`\`\`\n\`\`\`\`\nAfter ${ID}.\n`,
  "unclosed fence": "Look:\n```js\nconst a = 1;\nconst b",
  "inline code": "Use `npm run dev` or `[publish]`, then ``a `b` c``.\nA lone ` stays, as does ```this``` one.\n",
  links: "Read [the docs](https://example.com/a_(b)) and [publish](https://example.com).\nSee https://example.com/x?id=1 (or not).\n",
  "document ids": `Opened ${ID} and ${UNKNOWN_ID}.\nUpdated App (ID: ${ID}).\nMade file id: "${UNKNOWN_ID}", then\n\n(id:\n  ${ID}) too.\n`,
  "tool error": `File with ID "${ID}" not found.\nFile\nwith ID '${UNKNOWN_ID}' not found, with ID \`${ID}\` or with IDs.\n\`\`\`\nx\n\`\`\`\nwith ID "${ID}" gone\n`,
  "model tokens": "Done<|im_end|> now.\n<|start\nof|>Next a <| b.\nA | b |> c.\n<|" + "long ".repeat(20) + "|> end\n",
  "tool markup": `Before\n<tool_call>\n<invoke\n  name="x"\n  id="${ID}"\n>\n<parameter name="p">v</parameter>\n</invoke></tool_call>\nAfter <think>hm</think>, a <b>tag</b> and x < y.\n`,
  "unclosed markup": "Before <tool_call\nname a\n\nmore\n```js\na > b;\n```\nAfter > all.\n",
  "markup inside an id": `Opened j977re57j3<|x\n|>xkq2m8d4fz6t1vn0c5ab7e.\nMade (id: j977re57j3<|x\n|>xkq2m8d4fz6t1vn0c5ab7e).\n`,
  "markup inside markup": "Ok <in<|x|>voke\nid=1\n>x\n",
  "tags inside an id": "Opened j977re57j3<think></think>xkq2m8d4<|x\n|>fz6t1vn0c5ab7e.\n",
  "long words": `sha256 ${ID}${UNKNOWN_ID} of ${"0123456789abcdef".repeat(4)}\n${"x1".repeat(40)}`,
  "fence at the end of a line": "Use `[publish]` or `[publish] so```\nThen\n",
  suggestions: `- Built it.\n\n${BLOCK}\n`,
  "suggestions on the line": `Built it. ${BLOCK} More text.`,
  "suggestions in a fence": `Built it.\n\n\`\`\`text\n${BLOCK}\n\`\`\`\nBye.`,
  "suggestions after code": `Run:\n\`\`\`js\na;\n\`\`\`\n${BLOCK}\nBye.`,
  "suggestions after code, unclosed": "Run:\n```js\na;\n```\n<suggestions>\nAdd a foot",
  "suggestions in capitals, unclosed": "Built it.\n<SUGGESTIONS>\nAdd a foot",
  "stray tags": "Built</suggestions> it.\n</suggestions>\nOk <suggest> it.\n",
  "action tags": "**Next steps**\n- [connect:supabase] Save entries\n- [publish]\n[env-vars]\n1. [ Publish ]\n- Then [env-vars] set the email\n- [ ] A task\n",
  "windows line endings": `Built it.\r\n\`\`\`js\r\na;\r\n\`\`\`\r\nOpened (ID:\r\n${ID}).\r\n- [publish]\r\n\`\`\`\r\n${BLOCK.replaceAll("\n", "\r\n")}`,
  emoji: "Done 🎉 and 👩‍💻🇮🇳\nCafé 日本語 🚀",
};

const finished = (reply: string, paths?: typeof pathOf) => sanitizeAgentText(splitSuggestions(reply).content, paths);

/** Every length of the reply at which what is shown is not a start of its final text, or is shorter than before. */
const faults = (reply: string, options: Parameters<typeof partialReplyText>[1]) => {
  const final = finished(reply, options?.pathOf);
  const found: string[] = [];
  let before = "";
  for (let length = 0; length <= reply.length; length++) {
    const shown = partialReplyText(reply.slice(0, length), options);
    if (!final.startsWith(shown)) found.push(`${length}: not in the final text: ${JSON.stringify(shown.slice(-40))}`);
    if (!shown.startsWith(before)) found.push(`${length}: took back ${JSON.stringify(before.slice(-40))}`);
    before = shown;
  }
  return found;
};

describe("partialReplyText", () => {
  describe.each(Object.entries(SAMPLES))("%s", (_, reply) => {
    it.each([
      ["at line ends", {}],
      ["at line ends, with paths", { pathOf }],
      ["when idle", { idle: true }],
      ["when idle, with paths", { idle: true, pathOf }],
    ])("only ever grows towards the final text, %s", (_mode, options) => {
      expect(faults(reply, options)).toEqual([]);
    });

    it("never shows less when idle", () => {
      for (let length = 0; length <= reply.length; length++) {
        const text = reply.slice(0, length);
        expect(partialReplyText(text, { idle: true }).startsWith(partialReplyText(text))).toBe(true);
      }
    });
  });

  it("shows whole lines", () => {
    expect(partialReplyText("Built it.\nIt has a fo")).toBe("Built it.");
    expect(partialReplyText("Built it.\nIt has a form.\n")).toBe("Built it.\nIt has a form.");
  });

  it("shows the unfinished line when idle, up to its last word or anything that could be markup", () => {
    const idle = (text: string) => partialReplyText(text, { idle: true });
    expect(idle("Built it.\nIt has a fo")).toBe("Built it.\nIt has a");
    expect(idle("Built it.\nIt has a form.")).toBe("Built it.\nIt has a form.");
    expect(idle("It has a form, <tool")).toBe("It has a form,");
    expect(idle("It has a form, `a")).toBe("It has a form,");
    expect(idle("Built it.\n- ")).toBe("Built it.");
    expect(idle("Built it. 🎉".slice(0, -1))).toBe("Built it.");
    // Cut short of what could still be `with ID "…"` or `id: …`.
    expect(idle('No file with ID "')).toBe("No file");
    expect(idle("The file id: ")).toBe("The file");
  });

  it("holds a fence until the line after it", () => {
    expect(partialReplyText("Run:\n```js\n")).toBe("Run:");
    expect(partialReplyText("Run:\n```js\na;\n")).toBe("Run:\n```js\na;");
  });

  it("shows nothing from the suggestions block on", () => {
    const text = `Built it.\n\n${BLOCK}\nMore.\n`;
    expect(partialReplyText(text)).toBe("Built it.");
    expect(partialReplyText(text, { idle: true })).toBe("Built it.");
  });

  it("holds markup that is still open, and shows it once it cannot be markup", () => {
    expect(partialReplyText("Ok.\n<invoke\nname\n")).toBe("Ok.");
    expect(partialReplyText("Ok.\n<invoke\nname\n>\nNext.\n")).toBe("Ok.\n\nNext.");
    expect(partialReplyText("Ok.\n<|a\n")).toBe("Ok.");
    expect(partialReplyText(`Ok.\n<|${"a".repeat(65)}\n`)).toBe(`Ok.\n<|${"a".repeat(65)}`);
  });

  it("stays fast on a long run of backticks", () => {
    const text = `${"`".repeat(32_000)}x\ny\n`;
    const start = performance.now();
    partialReplyText(text);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it("resolves ids with pathOf", () => {
    expect(partialReplyText(`Opened ${ID}.\n`, { pathOf })).toBe("Opened src/App.tsx.");
    expect(partialReplyText(`Opened ${ID}.\n`)).toBe("Opened a file.");
  });
});
