import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  NeedsYouCard,
  createSendOnce,
  creditsSpentLabel,
  glyphForClosed,
  numberKeyOptionIndex,
  trimmedTextAnswer,
} from "./needs-you-card";

const OPTIONS = [
  { id: "yes", label: "Approve" },
  { id: "no", label: "Deny" },
];

const markup = (props: Partial<Parameters<typeof NeedsYouCard>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(NeedsYouCard, {
      question: "Allow this command?",
      onAnswer: () => {},
      options: OPTIONS,
      ...props,
    }),
  );

const key = (
  over: Partial<Parameters<typeof numberKeyOptionIndex>[0]> = {},
): ReturnType<typeof numberKeyOptionIndex> =>
  numberKeyOptionIndex({
    key: "1",
    optionCount: 2,
    focusInsideCard: true,
    typingInField: false,
    modifierKey: false,
    composing: false,
    ...over,
  });

describe("numberKeyOptionIndex", () => {
  it("picks the matching option when focus is inside the card", () => {
    expect(key({ key: "1" })).toBe(0);
    expect(key({ key: "2" })).toBe(1);
  });

  it("ignores keys while typing, with a modifier, during IME, or with focus outside", () => {
    expect(key({ typingInField: true })).toBeNull();
    expect(key({ modifierKey: true })).toBeNull();
    expect(key({ composing: true })).toBeNull();
    expect(key({ focusInsideCard: false })).toBeNull();
  });

  it("ignores keys that have no option", () => {
    expect(key({ key: "3" })).toBeNull();
    expect(key({ key: "0" })).toBeNull();
    expect(key({ key: "a" })).toBeNull();
  });
});

describe("trimmedTextAnswer", () => {
  it("sends non-empty text and ignores empty text", () => {
    expect(trimmedTextAnswer("  ship it  ")).toBe("ship it");
    expect(trimmedTextAnswer("")).toBeNull();
    expect(trimmedTextAnswer("   ")).toBeNull();
  });
});

describe("createSendOnce", () => {
  it("answers once while a send is pending, then allows another after reject", async () => {
    const gate = createSendOnce();
    let rejectFirst: (reason?: unknown) => void = () => {};
    const first = gate.run(
      () =>
        new Promise<void>((_, reject) => {
          rejectFirst = reject;
        }),
    );
    expect(gate.busy()).toBe(true);
    expect(await gate.run(() => {})).toBe("skipped");
    rejectFirst(new Error("network"));
    expect(await first).toBe("error");
    expect(gate.busy()).toBe(false);
    expect(await gate.run(() => {})).toBe("ok");
  });

  it("lets a later answer through after a successful send", async () => {
    const gate = createSendOnce();
    expect(await gate.run(() => {})).toBe("ok");
    expect(await gate.run(() => {})).toBe("ok");
  });
});

describe("creditsSpentLabel", () => {
  it("uses singular and plural", () => {
    expect(creditsSpentLabel(1)).toBe("1 credit spent");
    expect(creditsSpentLabel(3)).toBe("3 credits spent");
  });
});

describe("glyphForClosed", () => {
  it("maps closed text to the matching glyph", () => {
    expect(glyphForClosed("Run stopped")).toBe("stopped");
    expect(glyphForClosed("Answered")).toBe("done");
    expect(glyphForClosed("Expired")).toBe("waiting");
  });
});

describe("NeedsYouCard markup", () => {
  it("renders options as buttons with number keys and no recommended first option", () => {
    const html = markup();
    expect(html).toContain("Needs you");
    expect(html).toContain("Allow this command?");
    expect(html).toContain("<button");
    expect(html).toContain("Approve");
    expect(html).toContain("Deny");
    expect(html).not.toContain("recommended");
    expect(html).not.toMatch(/aria-pressed="true"/);
  });

  it("shows credits only when given, in singular and plural", () => {
    expect(markup()).not.toContain("credit spent");
    expect(markup({ creditsSpent: 1 })).toContain("1 credit spent");
    expect(markup({ creditsSpent: 3 })).toContain("3 credits spent");
  });

  it("shows a source link only when href is set", () => {
    expect(markup({ source: { botName: "Scout", projectName: "Shop" } })).toContain("Scout · Shop");
    expect(markup({ source: { botName: "Scout", projectName: "Shop" } })).not.toContain("<a ");
    expect(markup({ source: { botName: "Scout", href: "/projects/1" } })).toContain('href="/projects/1"');
  });

  it("shows detail in wrapping mono and a text field when asked", () => {
    const html = markup({ detail: "npm install left-pad", allowText: true });
    expect(html).toContain("npm install left-pad");
    expect(html).toContain("font-mono");
    expect(html).toContain('aria-label="Your answer"');
  });

  it("closes the card: replaces the heading, disables controls, keeps them readable", () => {
    const html = markup({ closed: "Answered", allowText: true, creditsSpent: 1 });
    expect(html).toContain("Answered");
    expect(html).not.toContain("Needs you");
    expect(html).toContain("Approve");
    expect(html).toContain("disabled");
    expect(html).toContain("disabled:opacity-100");
    expect(html).toContain("disabled:text-muted-foreground");
    expect(html).toContain("1 credit spent");
  });

  it("labels the section with the question", () => {
    const html = markup();
    const labelledBy = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(labelledBy).toBeTruthy();
    expect(html).toContain(`id="${labelledBy}"`);
    expect(html).toContain("<section");
  });
});
