import { MAX_PROJECT_INSTRUCTIONS_LENGTH } from "@/features/projects/instructions";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

/**
 * Questions before the first build of an empty project (#344), for people who
 * have never heard of a database: what the app should do for them, never which
 * service does it. An answer that needs a service names it to the agent only
 * (`means`). Asked in the client before the first prompt is sent. Pure, so the
 * rules are unit-tested.
 * shortcut: keyword matching, not a model; misses unusual wording and most
 * languages, which then only get asked for the feeling. An `askUser` agent tool
 * can replace it later (#344, option A).
 */

export interface SetupQuestion {
  id: string;
  /** Shown above the chips. */
  label: string;
  /** Names the answer for the agent. */
  topic: string;
  options: readonly string[];
  /** Picked up front; the owner can change it or Skip. */
  recommended?: string;
  /** What an option tells the agent, where its words are not enough. */
  means?: Readonly<Record<string, string>>;
}

/** None is picked up front: without an answer the agent reads the feeling from the request. */
const FEEL: SetupQuestion = {
  id: "style",
  label: "How should it feel?",
  topic: "How it should feel",
  options: ["Calm and soft", "Cute and cosy", "Bright and fun", "Dark and cool", "Elegant", "Simple and clear"],
};

const AUDIENCE: SetupQuestion = { id: "audience", label: "Who is it for?", topic: "Audience", options: ["Just me", "A small team", "My customers", "Anyone online"] };

/** Asked for any app, whatever it does. */
export const SETUP_QUESTIONS: readonly SetupQuestion[] = [FEEL, AUDIENCE];

const STORAGE = /\b(supabase|convex|firebase|neon|postgres\w*|mysql|sqlite|mongo\w*|airtable|google sheets?|local ?storage|in (the|my) browser)\b/i;

/** What the app may need, the words that imply it, and the words that already answer it. Most important first. */
const NEEDS: readonly (SetupQuestion & { match: RegExp; settled: RegExp })[] = [
  {
    id: "inbox",
    label: "When someone books or writes to you, where should it arrive?",
    topic: "What visitors send",
    options: ["In a list only I can see", "In my email", "Nowhere yet, just show how it looks"],
    recommended: "In a list only I can see",
    means: {
      "In a list only I can see": "saved in Supabase, with a page behind a sign-in where the owner reads it",
      "In my email": "sent to the owner by email with Resend; no database",
      "Nowhere yet, just show how it looks": "an example in the browser for now; don't connect a service",
    },
    match: /\b(reserv\w*|book(ing|ings)?|appointments?|forms?|contact|sign[- ]?ups?|waitlist|newsletter|submissions?|rsvp|guestbook)\b/i,
    settled: STORAGE,
  },
  {
    id: "data",
    label: "Should it remember things on all your devices, or only on this one?",
    topic: "Where it is kept",
    options: ["Only on this one, ready at once", "On all my devices"],
    // Works in the first build, without connecting anything.
    recommended: "Only on this one, ready at once",
    means: {
      "Only on this one, ready at once": "in the browser of this device; no sign-in and no service",
      "On all my devices": "saved in Supabase behind a sign-in, so it is the same on every device",
    },
    match: /\b(track\w*|journal|diary|notes?|to-?dos?|habits?|planner|budget|expenses?|inventory|stock|database|crm|schedul\w*|remember|reminders?|collection)\b/i,
    settled: STORAGE,
  },
  {
    id: "payments",
    label: "Should people be able to pay in it?",
    topic: "Payments",
    options: ["Yes, they pay online", "Not now"],
    recommended: "Yes, they pay online",
    // Provider-neutral: the payment provider is not decided.
    means: { "Yes, they pay online": "add a payment step" },
    match: /\b(payments?|checkout|cart|e-?commerce|shop|online store|sell\w*|subscriptions?|donat\w*|tickets?|deposits?|order online|online orders?)\b/i,
    settled: /\b(stripe|paypal|razorpay|paddle|lemon ?squeezy|no payments?)\b/i,
  },
  {
    id: "auth",
    label: "Should everyone have an account of their own?",
    topic: "Sign-in",
    options: ["Yes, everyone signs in", "No, it is open to all"],
    recommended: "Yes, everyone signs in",
    means: { "Yes, everyone signs in": "sign-in with Supabase Auth", "No, it is open to all": "no sign-in" },
    match: /\b(accounts|members?(hip)?|user profiles?|admin (panel|area|dashboard))\b/i,
    settled: /\b(log ?in|sign ?in|supabase|firebase|clerk|auth0|oauth)\b/i,
  },
  {
    id: "remind",
    label: "How should it remind you?",
    topic: "Reminders",
    options: ["On the screen, while it is open", "By email"],
    recommended: "On the screen, while it is open",
    means: { "On the screen, while it is open": "messages in the app; no service", "By email": "emails sent with Resend" },
    match: /\b(remind\w*|notif\w*|alerts?)\b/i,
    settled: /\b(e-?mails?|sms|whatsapp|push|resend|sendgrid|twilio)\b/i,
  },
];

/**
 * Words that say how it should look or feel. Common colours in a few languages; one that is
 * missed costs a question that can be left empty.
 */
const LOOK = new RegExp(`(?<!\\p{L})(?:${[
  "look(?:s|ing)? like|styled?|theme|aesthetic|feel(?:s|ing)?|eyes|flashy|fancy",
  "cute|co[sz]y|calm|soft|gentle|pastel|warm|bright|fun|colou?rful|playful|bold|cool|elegant|royal|luxur\\w+|classy|minimal\\w*|simple|clean|modern|professional|serious|sober|retro|vintage|pixel|brutalist|editorial|dark(?! mode)",
  "pink|red|blue|green|yellow|orange|purple|violet|lavender|lilac|maroon|teal|turquoise|beige|brown|gold(?:en)?|silver|black|white|gr[ae]y|#[0-9a-f]{6}",
  "ros[ae]|roj[oa]|azul|verde|amarillo|morado|negr[oa]|blanc[oa]|bonit[oa]|tranquil[oa]|elegante|sencill[oa]|rosado|vermelho|preto|simples",
  "rosafarben|rot|blau|gr[uü]n|gelb|lila|schwarz|wei(?:ß|ss)|schlicht|gem[uü]tlich|ruhig|bunt",
  "rouge|bleue?|verte?|jaune|violette?|noire?|blanche?|doux|douce|mignonn?e?|sobre",
  "gulabi|neela|hara|laal|safed|kaala|pyara|pyari|sundar|गुलाबी|नीला|हरा|लाल|सफेद|काला|प्यारा",
].join("|")})(?![\\p{L}\\p{M}])`, "iu");

export const MAX_SETUP_QUESTIONS = 3;

/** Prompts with fewer words than this ("a CRM", "habit tracker for runners") get asked who it is for, too. */
export const SETUP_QUESTIONS_WORD_LIMIT = 8;

const isShort = (prompt: string) => prompt.trim().split(/\s+/).filter(Boolean).length < SETUP_QUESTIONS_WORD_LIMIT;

/**
 * The questions for a first prompt, at most 3: what the app needs, then how it should feel
 * unless they said so or picked a style (`hasLook`), then who it is for. Empty means build straight away.
 */
export function setupQuestionsFor(prompt: string, hasLook = false): SetupQuestion[] {
  if (!prompt.trim()) return [];
  const feel = hasLook || LOOK.test(prompt) ? [] : [FEEL];
  const needs: SetupQuestion[] = NEEDS.filter(({ match, settled }) => match.test(prompt) && !settled.test(prompt))
    // One question about keeping things is enough.
    .filter(({ id }, _, all) => id !== "data" || !all.some((need) => need.id === "inbox"));
  return [...needs.slice(0, MAX_SETUP_QUESTIONS - feel.length), ...feel, ...(isShort(prompt) ? [AUDIENCE] : [])].slice(0, MAX_SETUP_QUESTIONS);
}

/** Question id → chosen option. Unanswered questions are left out. */
export type SetupAnswers = Record<string, string>;

const decisionLines = (answers: SetupAnswers) =>
  [...SETUP_QUESTIONS, ...NEEDS].flatMap(({ id, topic, means }) => (answers[id] ? [`- ${topic}: ${means?.[answers[id]] ?? answers[id]}`] : []));

const HEADING = "Decisions from setup";

/**
 * The first prompt with the answers below it, as part of the request text;
 * unchanged when there are none (Skip), or when they'd push it past the
 * routes' prompt limit.
 */
export function withSetupAnswers(prompt: string, answers: SetupAnswers | null): string {
  const lines = answers ? decisionLines(answers) : [];
  const next = lines.length ? `${prompt}\n\n${HEADING}:\n${lines.join("\n")}` : prompt;
  return next.length > MAX_PROMPT_LENGTH ? prompt : next;
}

/**
 * The project instructions with the answers appended under "Decisions from
 * setup", never replacing the owner's text. Null when there is nothing to add,
 * or when it would pass the instructions limit (the first prompt still has them).
 */
export function withSetupDecisions(instructions: string | undefined, answers: SetupAnswers | null): string | null {
  const lines = answers ? decisionLines(answers) : [];
  if (!lines.length) return null;
  const section = `## ${HEADING}\n${lines.join("\n")}`;
  const existing = instructions?.trim();
  const next = existing ? `${existing}\n\n${section}` : section;
  return next.length > MAX_PROJECT_INSTRUCTIONS_LENGTH ? null : next;
}
