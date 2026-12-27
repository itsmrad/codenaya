import { describe, expect, it } from "vitest";
import { z } from "zod";

import { contrastRatio as contrast } from "@/features/projects/theme";

import { STYLE_AVOID, STYLE_BAN, STYLE_GUIDE, STYLE_RECIPES, STYLE_THEMES, directionSection } from "./design-style";
import {
  CODING_AGENT_PROMPT_NO_SCAFFOLD, CODING_AGENT_SYSTEM_PROMPT, codingPromptFor, FIRST_BUILD_APP_NOTE, NEXT_FIRST_BUILD_APP_NOTE,
  START_FIRST_BUILD_APP_NOTE, SWARM_ORCHESTRATOR_NOTE,
} from "./inngest/constants";
import { isPurple } from "./inngest/tools/banned-styles";
import { INDEX_CSS } from "./inngest/vite-starter";
import { delegatePlanSchema, validatePlan } from "./swarm";

const TASKS = ["a", "b"].map((id) => ({ id, title: id, brief: "Build it.", ownedPaths: [`src/pages/${id}.tsx`] }));

describe("one style guide", () => {
  it("reaches both forms of the system prompt, with every recipe and every item to avoid", () => {
    for (const prompt of [CODING_AGENT_SYSTEM_PROMPT, CODING_AGENT_PROMPT_NO_SCAFFOLD]) expect(prompt).toContain(STYLE_GUIDE);
    for (const line of [...Object.values(STYLE_RECIPES), ...STYLE_AVOID]) expect(STYLE_GUIDE).toContain(line);
  });

  it("bans purple and gradients as a critical rule and in the guide, unless the user asks", () => {
    const rules = CODING_AGENT_SYSTEM_PROMPT.slice(0, CODING_AGENT_SYSTEM_PROMPT.indexOf("</critical_rules>"));
    for (const text of [rules, STYLE_GUIDE, directionSection("Ledger"), directionSection(undefined)]) expect(text).toContain(STYLE_BAN);
    expect(STYLE_AVOID[0]).toBe(STYLE_BAN);
    expect(STYLE_BAN).toMatch(/^NEVER use purple, violet or indigo.*NEVER use gradients.*unless the user's own words ask for them/);
  });

  it("is the only thing in the prompt that sets a look", () => {
    const rest = CODING_AGENT_SYSTEM_PROMPT.replace(STYLE_GUIDE, "").replace(STYLE_BAN, "");
    expect(rest).not.toMatch(/gradient|blur-3xl|exclusively|shadow-sm|rounded-lg|to-blue-400|Geist Sans|stunning/i);
    expect(rest).toContain("your own inline SVG glyph set");
    expect(rest).toContain("NEVER use emoji as icons");
  });

  it("has the direction and fonts set before any UI code, also in a first build and a swarm", () => {
    expect(CODING_AGENT_SYSTEM_PROMPT).toContain("Write the direction down before any UI code");
    expect(CODING_AGENT_SYSTEM_PROMPT).toContain("next/font/google in src/app/layout.tsx");
    for (const note of [FIRST_BUILD_APP_NOTE, NEXT_FIRST_BUILD_APP_NOTE, START_FIRST_BUILD_APP_NOTE]) {
      expect(note).toContain("first set the design direction, tokens and fonts");
    }
    expect(SWARM_ORCHESTRATOR_NOTE).toContain("before the stubs and before any worker starts");
  });

  it("does not argue with a composed style, and is shorter beside one", () => {
    const [plain, styled] = ["", '\n<design_kit name="arcade">'].map((guidance) => codingPromptFor(guidance, true));
    expect(plain).toBe(CODING_AGENT_SYSTEM_PROMPT);
    for (const line of [...Object.values(STYLE_RECIPES), "Colour themes, for when", "glass or frosted cards", "blue as the main colour", "Write 3 realistic testimonials", "4. DESIGN TOKENS"]) {
      expect(plain).toContain(line);
      expect(styled).not.toContain(line);
    }
    for (const line of [STYLE_BAN, "4.5:1", "light AND dark mode", "3. COMPONENT SELECTION"]) expect(styled).toContain(line);
    expect(plain.length - styled.length).toBeGreaterThan(8_000);
  });

  it("keeps the contrast and dark mode rules", () => {
    expect(CODING_AGENT_SYSTEM_PROMPT).toContain("4.5:1");
    expect(CODING_AGENT_SYSTEM_PROMPT).toContain("light AND dark mode");
  });
});

describe("the colour themes", () => {
  it("measures contrast as WCAG does", () => {
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21);
    expect(contrast("#767676", "#FFFFFF")).toBeCloseTo(4.54, 2);
  });

  describe.each(Object.entries(STYLE_THEMES))("%s", (name, { light, dark, fields }) => {
    it.each([["light", light], ["dark", dark]] as const)("is readable in %s", (_mode, [ground, surface, text, quiet, accent, onAccent]) => {
      for (const paper of [ground, surface]) {
        expect(contrast(text, paper)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(quiet, paper)).toBeGreaterThanOrEqual(4.5);
        // A button or a ring must stand out from what it sits on (WCAG 1.4.11).
        expect(contrast(accent, paper)).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(onAccent, accent)).toBeGreaterThanOrEqual(4.5);
    });

    it("has fields that carry near-black text, no purple, and is in the guide", () => {
      for (const field of fields) expect(contrast("#11110F", field)).toBeGreaterThanOrEqual(4.5);
      expect([...light, ...dark, ...fields].filter(isPurple)).toEqual([]);
      expect(STYLE_GUIDE).toContain(`- ${name} (`);
    });
  });
});

describe("the direction handed to helpers", () => {
  it("is a required field for the model", () => {
    expect(z.toJSONSchema(delegatePlanSchema, { target: "draft-7" }).required).toContain("design");
    expect(delegatePlanSchema.safeParse({ tasks: TASKS }).success).toBe(false);
    expect(validatePlan({ design: "Ledger", tasks: TASKS })).toMatchObject({ design: "Ledger" });
  });

  it("is not needed by a call recorded before it existed, so a running job replays", () => {
    expect(validatePlan({ tasks: TASKS })).toEqual({ tasks: TASKS });
  });

  it("points a helper without one to the theme file", () => {
    expect(directionSection("Ledger: petrol on white")).toContain("Ledger: petrol on white\nYour pages");
    expect(directionSection(undefined)).toContain("as they are in the theme file");
  });
});

it("starts new apps on greys without a hue, red for errors aside", () => {
  const colors = [...INDEX_CSS.matchAll(/--([\w-]+): oklch\([\d.]+ ([\d.]+)/g)].filter(([, name]) => name !== "destructive");
  expect(colors.length).toBeGreaterThan(50);
  expect(colors.filter(([, , chroma]) => Number(chroma) !== 0)).toEqual([]);
});
