import { describe, expect, test } from "vitest";

import { MAX_PROJECT_INSTRUCTIONS_LENGTH, buildProjectInstructionsSection } from "@/features/projects/instructions";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

import {
  MAX_OWN_WORDS,
  MAX_SETUP_QUESTIONS,
  setupQuestionsFor,
  withSetupAnswers,
  withSetupDecisions,
} from "./setup-questions";

const answers = { style: "but with blue", world: "Old cookbook" };
const LINES = "- Style: Old cookbook\n- How it should feel: but with blue";
const ids = (prompt: string, hasLook?: boolean) => setupQuestionsFor(prompt, hasLook).map(({ id }) => id);

/** Invented people, as they would write. */
const PEOPLE: [who: string, prompt: string, asked: string[]][] = [
  ["someone who cares for an old father", "my dad forgets his pills, he needs something with big letters that reminds him, he gets confused with phones", ["style", "remind"]],
  ["a child", "a dinosaur game where the dino eats leaves and i can pick its hat and it gets bigger every time", ["style"]],
  ["a shop owner", "Website for my flower shop with opening hours, a contact form and photos of our bouquets", ["style", "inbox"]],
  ["a student, in Spanish", "quiero una página para organizar mis apuntes de la universidad por materia y repasar antes del examen", ["style"]],
  ["a farmer, in Hindi", "मुझे अपने खेत का हिसाब रखना है, बीज और खाद का खर्च, और कौन सी फसल कब बोई थी", ["style"]],
  ["a couple", "Our wedding page in maroon and gold with the day's plan, how to get there and rsvp for our guests", ["inbox"]],
  ["a gym", "gym members see the classes of the week and the trainer writes who came to each one of them", ["style", "auth"]],
  ["a lawyer", "A serious site for our law office with our areas of practice, the team and how to reach us, nothing flashy", []],
  ["someone who grieves", "a quiet place for my grandmother where the family can put photos and write what they miss about her", ["style"]],
  ["a gamer", "dark and cool tracker for my speedruns with the best time per level and a graph of the last runs", ["data"]],
  ["a teacher, in German", "eine Seite, auf der meine Klasse Vokabeln übt, mit Punkten und einer Liste der schwierigen Wörter", ["style"]],
  ["a developer", "Kanban board in Next.js, Supabase for storage and auth, Resend for reminders, shadcn, minimal look", []],
];

describe("setupQuestionsFor", () => {
  test.each(PEOPLE)("asks %s only what they left open", (_, prompt, asked) => {
    expect(ids(prompt)).toEqual(asked);
  });

  test("what it is for is asked only when they named nothing at all", () => {
    for (const bare of ["make me a website", "a nice pink website please", "I want an app for my business", "quiero una página web", "ich möchte eine Webseite", "mujhe ek website chahiye", "मुझे एक वेबसाइट चाहिए"]) {
      expect(ids(bare)[0], bare).toBe("purpose");
    }
    for (const named of ["a website for my cafe", "habit tracker for runners", "a portfolio", "a CRM", "मेरी दुकान के लिए वेबसाइट"]) expect(ids(named), named).not.toContain("purpose");
    expect(ids("habit tracker for runners")).toEqual(["style", "data"]);
    expect(ids("a cute quiz")).toEqual([]);
    expect(ids("   ")).toEqual([]);
  });

  test("whoever wrote enough is asked nothing", () => {
    const long = "a place where the parents of our school class can see who brings what to the summer party, write down what is still missing, and book a time to help with the tables in the morning or with the cleaning up in the evening";
    expect(ids(long)).toEqual([]);
    expect(ids(long.split(" ").slice(0, 20).join(" "))).toEqual(["style"]);
  });

  test("the feeling is asked unless they said it or picked a style", () => {
    const prompt = "a page where my choir finds the songs for the next concert";
    expect(ids(prompt)).toEqual(["style"]);
    expect(ids(prompt, true)).toEqual([]);
    expect(ids(`${prompt}, baby pink`)).toEqual([]);
    expect(ids(`${prompt}, en rosa`)).toEqual([]);
    expect(ids(`${prompt}, गुलाबी`)).toEqual([]);
    // A mode is not a look.
    expect(ids(`${prompt} with dark mode`)).toEqual(["style"]);
  });

  test("nothing is asked about a service they name", () => {
    expect(ids("a simple habit tracker that saves to Firebase for me")).toEqual([]);
    expect(ids("a simple online store for my candles, paid with Stripe")).toEqual([]);
    expect(ids("a simple to-do list that reminds me by email, kept in my browser")).toEqual([]);
  });

  test("a long pasted text is read at once", () => {
    const start = performance.now();
    setupQuestionsFor("co rem book minima 12 über ".repeat(2_000));
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("at most 3 questions and one need among them, in words without a service or a technical term", () => {
    expect(ids("a shop site with checkout, members, reminders, analytics, hosting and a booking form")).toEqual(["style", "inbox"]);
    const every = ["a website", "booking", "habits", "shop", "members", "notify me"].flatMap((word) => setupQuestionsFor(word));
    expect(MAX_SETUP_QUESTIONS).toBe(3);
    expect(new Set(every.map(({ id }) => id))).toEqual(new Set(["inbox", "data", "payments", "auth", "remind", "style", "purpose"]));
    for (const { label, options, recommended, means } of every) {
      expect([label, ...options].join(" ")).not.toMatch(/supabase|convex|resend|vercel|netlify|posthog|stripe|paypal|host|database|provider/i);
      if (recommended) expect(options).toContain(recommended);
      for (const option of Object.keys(means ?? {})) expect(options).toContain(option);
    }
  });
});

describe("withSetupAnswers", () => {
  test("adds the answered questions below the prompt", () => {
    expect(withSetupAnswers("a CRM", answers)).toBe(`a CRM\n\nDecisions from setup:\n${LINES}`);
  });

  test("tells the agent which service a plain answer needs", () => {
    expect(withSetupAnswers("bookings", { inbox: "In my email", data: "On all my devices", payments: "Not now", remind: "By email" })).toBe(
      "bookings\n\nDecisions from setup:\n- What visitors send: sent to the owner by email with Resend; no database\n" +
      "- Where it is kept: saved in Supabase behind a sign-in, so it is the same on every device\n- Payments: Not now\n- Reminders: emails sent with Resend",
    );
  });

  test("keeps an answer in their own words to one short line", () => {
    const text = withSetupAnswers("a website", { purpose: `  my\nbakery ${"x".repeat(400)}`, style: "  " });
    const line = text.split("Decisions from setup:\n")[1];
    expect(line).toMatch(/^- What it is for: my bakery x+$/);
    expect(line).toHaveLength("- What it is for: ".length + MAX_OWN_WORDS);
  });

  test("Skip (or nothing picked) sends the prompt unchanged", () => {
    expect(withSetupAnswers("a CRM", null)).toBe("a CRM");
    expect(withSetupAnswers("a CRM", {})).toBe("a CRM");
  });

  test("leaves the answers out rather than pass the prompt limit", () => {
    const long = "x".repeat(MAX_PROMPT_LENGTH - 10);
    expect(withSetupAnswers(long, answers)).toBe(long);
  });
});

describe("withSetupDecisions", () => {
  test("appends under the heading, keeping the owner's text", () => {
    expect(withSetupDecisions("Use TypeScript.", answers)).toBe(
      `Use TypeScript.\n\n## Decisions from setup\n${LINES}`,
    );
    expect(withSetupDecisions(undefined, answers)).toBe(`## Decisions from setup\n${LINES}`);
  });

  test("adds nothing on Skip or past the instructions limit", () => {
    expect(withSetupDecisions("Use TypeScript.", null)).toBeNull();
    expect(withSetupDecisions("x".repeat(MAX_PROJECT_INSTRUCTIONS_LENGTH - 10), answers)).toBeNull();
  });

  test("the next run's prompt includes the saved decisions", () => {
    const section = buildProjectInstructionsSection(withSetupDecisions(undefined, answers)!);
    expect(section).toContain(`## Decisions from setup\n${LINES}`);
  });
});
