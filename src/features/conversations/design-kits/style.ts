import type { Colours } from "./colour-words";
import { coloursInWords, wantsSoft } from "./colour-words";
import { FONT_PAIRS, type FontPairName } from "./fonts";
import { DESIGN_KITS, isDesignKit, type DesignKitName } from "./kits";
import type { DesignKit } from "./kit";
import { matchLooks } from "./looks";
import { asks, FEELS, hash, isSite, keysIn, refusesDark, SOBER, SUBJECTS } from "./words";
import { ROWS } from "./worlds";
import type { Row, Tone } from "./worlds/row";

const CORNERS = ["sharp", "soft", "round"] as const;
const LINES = ["none", "thin", "thick"] as const;
const DEPTHS = ["flat", "lifted", "hard", "glass", "clay", "raised", "bevel", "glow"] as const;
const TEXTURES = ["plain", "paper", "dots", "grid", "stripes", "halftone", "scanlines", "checks", "ruled", "waves", "zigzag", "terrazzo", "stars", "weave", "tiles", "sunburst", "orbs"] as const;
const SPACES = ["airy", "normal", "dense"] as const;

/** One person's look, composed: a kit is only its skeleton. */
export interface Style {
  /** "1960s seaside postcard": a few words. */
  name: string;
  kit: DesignKitName;
  colours: Colours;
  fonts: FontPairName;
  corners: (typeof CORNERS)[number];
  lines: (typeof LINES)[number];
  depth: (typeof DEPTHS)[number];
  texture: (typeof TEXTURES)[number];
  space: (typeof SPACES)[number];
  /** It lives in the dark, unless the person wants it light. */
  opens?: "dark";
  /** One visible idea from their subject, one line. */
  signature: string;
}
/** A style to start from. `worldsFor` chooses its kit and one of its colours and faces for somebody. */
export interface StyleWorld extends Style {
  /** Subjects and feelings it suits, keys of SUBJECTS and FEELS. */
  suits: readonly string[];
  tone: Tone;
}

const loose = (value: string): Colours => {
  const [hexes, strength = "normal"] = value.split(":");
  const [main, second] = hexes.split("+");
  return { main, second, strength: strength as Colours["strength"] };
};
const optionsOf = ([, , , colours, fonts]: Row) => ({ colours: colours.split(" ").map(loose), fonts: fonts.split(" ") as FontPairName[] });

/** Skeletons that hold for the subject in every world: a chat is a chat. Website, then app; the first row with any that matches. "loose": they give way to those of a look the person names. */
const JOBS: [words: RegExp, site: DesignKitName[], app: DesignKitName[], loose?: "loose"][] = [
  [/\b(?:large print|(?:big|large|huge) (?:text|letters|print|buttons?)|elderly|seniors|grand(?:ma|pa|mother|father)|confused|medicines?|pills?)\b/i, ["large-print", "sober-site"], ["large-print"]],
  [/\b(?:kids?|child(?:ren)?|toddlers?|(?:son|daughter),?(?: who)?(?: is)? [2-9]\b|(?:[2-9]|two|three|four|five|six|seven|eight|nine)[- ]years?[- ]olds?)\b/i, ["bright-shop", "drawn-site", "sticker-book", "block-town", "old-homepage", "tile-board", "action-tiles"], ["big-buttons", "arcade", "sticker-book", "pixel-quest", "tab-app", "card-deck"]],
  [/\b(?:cute\w*|kawaii|coquette|stickers?|scrap ?book)\b/i, ["sticker-book", "drawn-site", "bright-shop", "old-homepage", "tile-board", "action-tiles"], ["sticker-book", "small-drawings", "colour-blocks", "tab-app", "card-deck", "pixel-quest"], "loose"],
  [/\b(?:wedding|invitation|rsvp|birthday party|housewarming)\b/i, ["invitation", "photo-names", "deco-frame", "one-line", "card-deck", "cut-collage", "scroll-chapters", "swiss-grid", "cover-issue", "playbill", "link-card"], ["invitation", "card-deck", "tab-app", "one-question", "month-planner"]],
  [/\b(?:law(?:yers?| firm| office)?|legal|clinic|doctors?|dentists?|notary|accountants?|insurance|funeral|therapists?)\b/i, ["sober-site", "front-page", "quiet-luxury", "fixed-side", "side-notes", "one-line", "swiss-grid", "index-lines", "scroll-chapters", "action-tiles", "docs-shelf"], ["warm-dashboard", "side-panel", "clean-table", "booking-board", "index-lines", "side-notes", "tab-app", "task-columns"]],
  [/\b(?:software|saas|startup|developers?|api)\b/i, ["software-site", "loud-poster", "front-page", "bright-shop", "tile-board", "swiss-grid", "sheet-drawing", "scroll-chapters", "glass-layers", "side-notes", "index-lines", "docs-shelf"], ["step-list", "warm-dashboard", "side-panel", "clean-table", "tile-board", "terminal-lines", "side-notes", "task-columns"], "loose"],
  [/\b(?:hotel|hostel|rooms|guest ?house|holiday homes?|real estate)\b/i, ["photo-market", "photo-names", "quiet-luxury", "drawn-site", "front-page", "bright-shop", "fixed-side", "action-tiles", "map-places", "scroll-chapters", "cover-issue", "card-deck", "object-shelf"], ["booking-board", "photo-market", "map-places", "tab-app"], "loose"],
  [/\b(?:news|magazine|blog|newsletter)\b/i, ["front-page", "photo-names", "loud-poster", "quiet-luxury", "fixed-side", "cover-issue", "side-notes", "index-lines", "scroll-chapters", "swiss-grid", "playbill"], ["quiet-page", "photo-feed", "ribbon-rows", "side-notes", "index-lines", "tab-app"], "loose"],
  [/\b(?:portfolio|photograph\w*|gallery|exhibition)\b/i, ["photo-names", "quiet-luxury", "front-page", "loud-poster", "photo-market", "drawn-site", "bright-shop", "fixed-side", "action-tiles", "index-lines", "swiss-grid", "cover-issue", "cut-collage", "one-line", "scroll-chapters", "object-shelf", "desk-windows", "tile-board", "link-card"], ["photo-feed", "photo-market", "index-lines", "tab-app"], "loose"],
  [/\b(?:chat(?:bot)?|messag(?:es|ing|er)|assistant)\b/i, [], ["friendly-chat"]],
  [/\b(?:book(?:ing|ings)|appointments?|reservations?|rota|shifts?)\b/i, [], ["booking-board", "warm-dashboard", "clean-table", "tab-app", "map-places", "month-planner"]],
  [/\b(?:orders|inventory|stock|admin|invoices?|warehouse)\b/i, [], ["clean-table", "side-panel", "warm-dashboard", "index-lines", "task-columns", "paper-slips"]],
  [/\b(?:crm|clients?|customers?|leads|patients|recruit\w*)\b/i, [], ["side-panel", "clean-table", "warm-dashboard", "index-lines", "tab-app", "task-columns"]],
  [/\b(?:podcasts?|radio|playlists?|(?:music|audio) player)\b/i, [], ["retro-dial", "colour-blocks", "knob-panel", "tab-app", "index-lines"]],
  [/\b(?:deploy\w*|builds?|logs|pipelines?|monitor\w*|incidents?)\b/i, [], ["step-list", "clean-table", "plain-numbers", "terminal-lines", "hud-console", "task-columns"], "loose"],
  [/\b(?:games?|quests?|quiz\w*|flashcards?)\b/i, [], ["arcade", "big-buttons", "colour-blocks", "pixel-quest", "card-deck", "one-question"], "loose"],
  [/\b(?:anxi\w+|panic attacks?|stress(?! ?test)|calm\w*|(?:can'?t|cannot|cant) (?:sleep|focus))\b/i, [], ["calm-step", "small-drawings", "one-line", "card-deck", "one-question"], "loose"],
  [/\b(?:journal|diary|notes?|writ(?:e|ing)|dreams)\b/i, [], ["quiet-page", "sticker-book", "small-drawings", "photo-feed", "side-notes", "one-line", "card-deck", "tab-app"], "loose"],
  [/\b(?:budget\w*|expenses?|money|savings?|sales|profit|invest\w*)\b/i, [], ["plain-numbers", "colour-blocks", "warm-dashboard", "tile-board", "tab-app", "index-lines", "paper-slips"], "loose"],
  [/\b(?:workouts?|gym|training|sessions?)\b/i, [], ["night-lime", "ribbon-rows", "colour-blocks", "warm-dashboard", "knob-panel", "tab-app", "tile-board"], "loose"],
  [/\b(?:feed|social|share|travel log|restaurants? i)\b/i, [], ["photo-feed", "photo-market", "tab-app", "map-places"], "loose"],
  [/\b(?:flights?|trains?|weather|departures?)\b/i, [], ["living-scene", "colour-blocks", "ribbon-rows", "tile-board", "knob-panel", "glass-layers", "tab-app"], "loose"],
  [/\b(?:recipes?|plants?|collection|books|wardrobe)\b/i, [], ["small-drawings", "photo-feed", "quiet-page", "colour-blocks", "photo-market", "tab-app", "object-shelf", "index-lines", "card-deck", "side-notes"], "loose"],
];
/** Skeletons for all other subjects, by the tone of the world. Website, then app. */
const TONE_KITS: Record<Tone, [site: DesignKitName[], app: DesignKitName[]]> = {
  quiet: [["quiet-luxury", "photo-names", "front-page", "photo-market", "drawn-site", "sober-site", "fixed-side", "price-board", "day-programme", "one-line", "side-notes", "swiss-grid", "deco-frame", "cover-issue", "index-lines", "scroll-chapters", "card-deck", "playbill", "docs-shelf"], ["plain-numbers", "ribbon-rows", "warm-dashboard", "small-drawings", "one-line", "side-notes", "tab-app", "index-lines", "knob-panel", "month-planner", "paper-slips"]],
  loud: [["loud-poster", "bright-shop", "photo-names", "drawn-site", "action-tiles", "price-board", "day-programme", "cut-collage", "swiss-grid", "tile-board", "cover-issue", "index-lines", "goods-shelf", "playbill", "link-card", "paper-slips"], ["colour-blocks", "night-lime", "ribbon-rows", "tile-board", "knob-panel", "goods-shelf", "tab-app", "index-lines", "task-columns", "paper-slips"]],
  warm: [["drawn-site", "photo-market", "bright-shop", "front-page", "photo-names", "price-board", "fixed-side", "action-tiles", "day-programme", "object-shelf", "map-places", "cut-collage", "card-deck", "scroll-chapters", "goods-shelf", "side-notes", "paper-slips", "playbill", "link-card", "docs-shelf"], ["small-drawings", "warm-dashboard", "colour-blocks", "ribbon-rows", "tab-app", "object-shelf", "card-deck", "tile-board", "month-planner", "paper-slips", "task-columns"]],
  play: [["bright-shop", "drawn-site", "sticker-book", "loud-poster", "action-tiles", "price-board", "tile-board", "cut-collage", "block-town", "old-homepage", "goods-shelf", "object-shelf", "one-question", "link-card"], ["small-drawings", "colour-blocks", "sticker-book", "ribbon-rows", "tab-app", "tile-board", "card-deck", "knob-panel", "one-question", "month-planner", "task-columns"]],
};

/** The colour a shade warmer or cooler, lighter or deeper: two postcards are not printed in the same red. */
const shade = (hex: string, seed: string) => {
  const [r, g, b] = hex.slice(1).match(/../g)!.map((part) => parseInt(part, 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const [range, light] = [max - min, (max + min) / 2];
  // Greys, black and cream get no hue, which would only make them dirty.
  if (range < 0.12) {
    const step = (hash(`${seed}:${hex}:light`) % 13) - 6;
    return `#${[r, g, b].map((part) => Math.round(Math.min(250, Math.max(8, part * 255 + step))).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  }
  const hue = ((max === r ? (g - b) / range + 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4) * 60) % 360;
  const turn = (hash(`${seed}:${hex}:hue`) % 21) - 10;
  // Blues only turn back towards green: nobody asked for purple.
  const turned = (hue + (hue > 200 && hue < 345 ? -Math.abs(turn) : turn) + 360) % 360;
  const saturation = range / (1 - Math.abs(2 * light - 1));
  const lit = Math.min(0.92, Math.max(0.1, light + ((hash(`${seed}:${hex}:light`) % 9) - 4) / 100));
  const reach = saturation * Math.min(lit, 1 - lit);
  const part = (at: number) => { const k = (at + turned / 30) % 12; return Math.round((lit - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, "0"); };
  return `#${part(0)}${part(8)}${part(4)}`.toUpperCase();
};

/** A row as a whole style: for this seed one of its colours and faces, and `kit` as the skeleton. */
const dress = (row: Row, seed: string, kit: DesignKitName): StyleWorld => {
  const [name, suits, tone, , , parts, signature] = row;
  const { colours, fonts } = optionsOf(row);
  const colour = colours[hash(`${seed}:${name}:colours`) % colours.length];
  const [corners, lines, depth, texture, space, opens] = parts.split(" ") as [Style["corners"], Style["lines"], Style["depth"], Style["texture"], Style["space"], Style["opens"]];
  // Half of them on a page in their own colour: "normal" leaves it nearly white, and then most apps look alike. Quiet ones stay calm.
  const strength = colour.strength === "normal" && tone !== "quiet" && hash(`${seed}:${name}:page`) % 2 === 0 ? "strong" : colour.strength;
  return {
    name, kit, colours: { ...colour, main: shade(colour.main, seed + name), strength }, fonts: fonts[hash(`${seed}:${name}:fonts`) % fonts.length],
    corners, lines, depth, texture, space, ...(opens ? { opens } : {}), signature, suits: suits.split(" "), tone,
  };
};

/** Skeletons that are built around photos: without any they become random pictures or empty blocks. */
const NEEDS_PHOTOS: readonly DesignKitName[] = ["photo-names", "photo-market", "photo-feed", "quiet-luxury"];
const HAS_PHOTOS = /\b(?:photo\w*|pictures?|pics?|images?)\b/i;
const suitsKind = (kit: DesignKitName, site: boolean) => { const { site: fits }: DesignKit = DESIGN_KITS[kit]; return site ? Boolean(fits) : fits !== "only"; };
/** The skeletons for these words in a world. Those of the look itself, as long as the subject has no form of its own: a chat is a chat. */
const kitsFor = (words: string, [, , tone, , , , , , own = ""]: Row, named = false): DesignKitName[] => {
  const site = isSite(words);
  const photos = asks(words, HAS_PHOTOS);
  const without = (kits: DesignKitName[]) => { const rest = photos ? kits : kits.filter((kit) => !NEEDS_PHOTOS.includes(kit)); return rest.length > 0 ? rest : kits; };
  const job = JOBS.find(([pattern, forSite, forApp]) => (site ? forSite : forApp).length > 0 && asks(words, pattern));
  const ofJob = job && without(site ? job[1] : job[2]);
  const ofLook = own.split(" ").filter(isDesignKit).filter((kit) => suitsKind(kit, site) && (photos || !NEEDS_PHOTOS.includes(kit)));
  const both = ofLook.filter((kit) => ofJob?.includes(kit));
  if (ofJob && !(job[3] === "loose" && named && ofLook.length > 0)) return both.length > 0 ? both : ofJob;
  return ofLook.length > 0 ? ofLook : without(TONE_KITS[tone][site ? 0 : 1]);
};
/** The colours of the words instead of the world's, and its own ones soft where the words want that. */
const inWords = (world: StyleWorld, words: string): StyleWorld => {
  const named = coloursInWords(words);
  return { ...world, colours: named ?? (wantsSoft(words) ? { ...world.colours, strength: "soft" } : world.colours) };
};

/** The world somebody picked on a card, with a skeleton for their words. */
export const worldNamed = (name: string, words: string, seed: string): StyleWorld | null => {
  const row = ROWS.find(([own]) => own === name);
  if (!row) return null;
  const kits = kitsFor(words, row);
  return inWords(dress(row, seed, kits[hash(`${seed}:${name}:kit`) % kits.length]), words);
};

/** Style worlds as wide as people's taste. Pure data: also for cards in the browser. */
export const STYLE_WORLDS: readonly StyleWorld[] = ROWS.map((row) => dress(row, "", TONE_KITS[row[2]][0][0]));

/** Every person who names a look gets another version of it: how far below the best answer one still counts. */
const NEAR = 0.75;
/** About two rare words of a look, or three less rare ones. */
const CLEAR = 2.5;

/**
 * `count` different worlds for these words, another choice for every `seed`. A look they name, in their words or in
 * `look` (what somebody read out of them), fills all places it can. Else fitting ones come first and at least a third
 * are a surprise that still suits. `recent` holds the names, kits and fonts of the person's last projects: those worlds
 * stay out, their kits and fonts as far as others are left. Colours the words name, and "soft", go into every world.
 */
export const worldsFor = (words: string, seed: string, recent: readonly string[] = [], count = 6, look = ""): StyleWorld[] => {
  const all = `${words}\n${look}`;
  const [subjects, feels] = [keysIn(words, SUBJECTS), keysIn(all, FEELS)];
  const sober = SOBER.test(words);
  const soft = wantsSoft(words);
  const noDark = refusesDark(all);
  const matches = matchLooks(words, look).filter(({ row: [name, , , , , parts], named }) => !recent.includes(name) && (named || !noDark || !parts.endsWith(" dark")));
  const asked = matches.some(({ named }) => named);
  const scored = matches.filter(({ row: [, , tone, , , , , , , only], named, score }) =>
    named || ((only !== "asked" || (look !== "" && score > 2)) && (feels.length > 0 || !(sober || soft) || tone === "quiet" || tone === "warm")))
    .map(({ row, score }) => {
      const suits = row[1].split(" ");
      // One that speaks of the subject comes first more often, not always.
      return { row, at: hash(`${seed}:${row[0]}`) / (1 + 40 * score), score: score + feels.filter((feel) => suits.includes(feel)).length * 2 + (subjects.some((subject) => suits.includes(subject)) ? 1 : sober && suits.includes("sober") ? 0.5 : 0) };
    }).sort((a, b) => a.at - b.at);
  const best = Math.max(...scored.map(({ score }) => score));
  const fitting = scored.filter(({ score }) => score > 0 && score >= (asked || look ? best * NEAR : best - 1)).sort((a, b) => (asked || look ? 0 : Math.floor(b.score) - Math.floor(a.score)));
  const others = scored.filter((one) => !fitting.includes(one));
  const chosen: StyleWorld[] = [];
  const take = (from: typeof scored, most: number) => {
    // First only what differs in face and colour from those already there, then anything.
    for (const strict of [true, false]) for (const { row } of from) {
      if (chosen.length >= most) return;
      if (chosen.some(({ name }) => name === row[0])) continue;
      const own = kitsFor(all, row, asked);
      // All frames of this look used by their last projects: one of its tone then.
      const kits = own.every((kit) => recent.includes(kit)) ? kitsFor(all, [...row.slice(0, 8), ""] as unknown as Row) : own;
      const start = hash(`${seed}:${row[0]}:kit`) % kits.length;
      const turned = [...kits.slice(start), ...kits.slice(0, start)];
      const world = dress(row, seed, turned.find((kit) => !recent.includes(kit) && !chosen.some((one) => one.kit === kit)) ?? turned.find((kit) => !recent.includes(kit)) ?? turned[0]);
      const other = optionsOf(row).fonts.find((fonts) => !recent.includes(fonts));
      if (recent.includes(world.fonts) && other) world.fonts = other;
      if (strict && (recent.includes(world.fonts) || chosen.some(({ fonts, colours }) => fonts === world.fonts || colours.main === world.colours.main))) continue;
      chosen.push(world);
    }
  };
  take(fitting, asked ? count : Math.ceil((count * 2) / 3));
  // Somebody who named a look gets the ones nearest to it, no surprise.
  if (asked) others.sort((a, b) => b.score - a.score);
  const rest = asked ? others.filter(({ score }) => score >= best / 3) : others;
  take(rest, count);
  take(asked ? [...fitting, ...rest] : scored, count);
  return chosen.map((world) => inWords(world, words));
};

/**
 * The world for words this code cannot read by itself: `about` says in plain English what is built, `look` how they
 * want it to look, where they told that without its usual name or in another language. Null when it adds nothing.
 */
export const worldRead = (words: string, { about, look, chosen }: { about: string; look: string; chosen: StyleWorld }, seed: string, recent: readonly string[] = []): StyleWorld | null => {
  const best = matchLooks("", look).sort((a, b) => b.score - a.score)[0];
  const isNew = (best.named || best.score >= CLEAR) && !matchLooks(words).some(({ named }) => named);
  const all = `${words}\n${about}`;
  if (isNew || (keysIn(words, SUBJECTS).length === 0 && keysIn(about, SUBJECTS).length > 0)) return worldsFor(all, seed, recent, 1, isNew ? look : "")[0] ?? null;
  // The look stays, on a page frame for what they really want.
  return isSite(all) === isSite(words) ? null : worldNamed(chosen.name, all, seed);
};

const MAX_NAME = 60;
/** The longest free line; it is somebody's text and goes into a prompt as data. */
export const MAX_SIGNATURE = 160;
const line = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/[<>`"{}\s]+/g, " ").trim().slice(0, max) : "");
const oneOf = <Part extends string>(value: unknown, parts: readonly Part[]) => parts.find((part) => part === value);
const isHex = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/**
 * The model's answer, or a world somebody picked, within the limits: every bad part comes from the first world.
 * Null only when there is nothing to build on. A kit in `recentKits` gives way to one the worlds offer.
 */
export const parseStyle = (value: unknown, worlds: readonly StyleWorld[], recentKits: readonly string[] = []): Style | null => {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const base = worlds[0] ?? STYLE_WORLDS.find(({ name }) => name === raw.name);
  if (!base) return null;
  const { main, second, strength } = (raw.colours ?? {}) as Record<string, unknown>;
  const kit = isDesignKit(raw.kit) ? raw.kit : base.kit;
  return {
    name: line(raw.name, MAX_NAME) || base.name,
    kit: (recentKits.includes(kit) && worlds.find((world) => !recentKits.includes(world.kit))?.kit) || kit,
    colours: isHex(main) ? { main: main.toUpperCase(), ...(isHex(second) ? { second: second.toUpperCase() } : {}), strength: oneOf(strength, ["soft", "normal", "strong", "full"] as const) ?? "normal" } : base.colours,
    fonts: typeof raw.fonts === "string" && Object.hasOwn(FONT_PAIRS, raw.fonts) ? (raw.fonts as FontPairName) : base.fonts,
    corners: oneOf(raw.corners, CORNERS) ?? base.corners,
    lines: oneOf(raw.lines, LINES) ?? base.lines,
    depth: oneOf(raw.depth, DEPTHS) ?? base.depth,
    texture: oneOf(raw.texture, TEXTURES) ?? base.texture,
    space: oneOf(raw.space, SPACES) ?? base.space,
    ...(base.opens ? { opens: base.opens } : {}),
    signature: line(raw.signature, MAX_SIGNATURE) || base.signature,
  };
};
