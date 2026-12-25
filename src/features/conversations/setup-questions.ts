import { MAX_PROJECT_INSTRUCTIONS_LENGTH } from "@/features/projects/instructions";
import { MAX_PROMPT_LENGTH } from "@/lib/prompt-limit";

/**
 * Questions before the first build of an empty project (#344), for people who
 * have never heard of a database: what the app should do for them, never which
 * service does it. An answer that needs a service names it to the agent only
 * (`means`). Asked in the client before the first prompt is sent. Pure, so the
 * rules are unit-tested.
 * shortcut: keyword matching, not a model; misses unusual wording and most
 * languages, which then only get asked for the style. An `askUser` agent tool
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
  /** Shown in an empty field for an answer in their own words. */
  ownWords?: string;
}

/** The longest answer in their own words. */
export const MAX_OWN_WORDS = 160;

/** Only for a request that names a website or an app and nothing else. */
const PURPOSE: SetupQuestion = {
  id: "purpose",
  label: "What is it for?",
  topic: "What it is for",
  options: ["My shop or business", "To show my work", "A party or an event", "A club or a group", "Just for me"],
  ownWords: "My bakery, with prices and opening hours",
};

/** Its options are style worlds, which the window draws; the picked one is the answer `world`. */
const STYLE: SetupQuestion = {
  id: "style",
  label: "Which of these feels like you?",
  topic: "How it should feel",
  options: [],
  ownWords: "Like an old cookbook, with warm colors",
};

/** The run leaves out the line that starts with this topic when it looks for colours they asked for. */
const WORLD = { id: "world", topic: "Style", means: undefined };

const STORAGE = /\b(supabase|convex|firebase|neon|postgres\w*|mysql|sqlite|mongo\w*|airtable|google sheets?|local ?storage|in (the|my) browser)\b/i;

/** What the app may need, the words that imply it, and the words that already answer it. Only the first one that applies is asked. */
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

/** Whoever writes this many words has said what matters to them, and is asked nothing. */
export const ENOUGH_WORDS = 40;

/** Words that ask for a website or an app without saying what for, in a few languages. */
const FILLER = new RegExp(`^(?:${[
  "a|an|the|me|my|i|we|our|us|you|it|for|to|of|with|and|please|pls|can|could|would|will|like|want|need|have|make|build|create|design|get|give|help|just|some|something|new|own|good|great|nice|beautiful|first",
  "web|site|website|webpage|homepage|page|pages|landing|online|app|apps|application|mobile|business|company|personal|project",
  "ich|m[oö]chte|will|brauche|eine?n?|mir|bitte|webseite|seite|mach|erstelle?",
  "quiero|necesito|hazme|crea|una?|por|favor|p[aá]gina|sitio|para|mi|quero|preciso|uma?|je|veux|voudrais|cr[eé]er?|fais|moi|mon|site|internet",
  "mujhe|ek|banao|bana|do|chahiye|मुझे|एक|वेबसाइट|ऐप|चाहिए|बनाओ|बना|दो",
].join("|")})$`, "iu");

const wordsOf = (prompt: string) => prompt.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/**
 * The questions for a first prompt, one after the other and at most 3: what it is for, only when
 * they named nothing at all; which style, unless they said so or picked one (`hasLook`); and the
 * one thing the app needs to know. Empty means build straight away.
 */
export function setupQuestionsFor(prompt: string, hasLook = false): SetupQuestion[] {
  const words = wordsOf(prompt);
  if (!words.length || words.length >= ENOUGH_WORDS) return [];
  const need = NEEDS.find(({ match, settled }) => match.test(prompt) && !settled.test(prompt));
  return [
    ...(words.every((word) => FILLER.test(word) || LOOK.test(word)) ? [PURPOSE] : []),
    ...(hasLook || LOOK.test(prompt) ? [] : [STYLE]),
    ...(need ? [need] : []),
  ];
}

/** Question id → chosen option or their own words, and `world` → the picked style. Unanswered questions are left out. */
export type SetupAnswers = Record<string, string>;

const decisionLines = (answers: SetupAnswers) =>
  [PURPOSE, WORLD, STYLE, ...NEEDS].flatMap(({ id, topic, means }) => {
    const answer = answers[id]?.replace(/\s+/g, " ").trim().slice(0, MAX_OWN_WORDS);
    return answer ? [`- ${topic}: ${means?.[answer] ?? answer}`] : [];
  });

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
