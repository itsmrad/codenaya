import type { DesignKitName } from "./index";

/**
 * What people call a kit in the style gallery. A kit is in the gallery once it has a
 * name here and a picture at `kitPicture`. Apart from the kits, whose code is far too
 * large for the page that shows the prompt box.
 */
export const KIT_NAMES: Partial<Record<DesignKitName, string>> = {
  "warm-dashboard": "Warm dashboard",
  "night-lime": "Dark and bold",
  "colour-blocks": "Color blocks",
  "drawn-site": "Drawn scene",
  "small-drawings": "Small drawings",
  "photo-market": "Photo windows",
  arcade: "Pixel game",
  "bright-shop": "Bright shop",
  "quiet-luxury": "Quiet luxury",
  "big-buttons": "Big buttons",
  "clean-table": "Clean table",
  "loud-poster": "Loud poster",
  "front-page": "Newspaper",
  "step-list": "Compact tool",
  "ribbon-rows": "Ribbon rows",
  "living-scene": "Living scene",
  "photo-names": "Full photo",
  "plain-numbers": "Plain numbers",
  "software-site": "Software site",
  "side-panel": "Side panel",
  "friendly-chat": "Friendly chat",
  "booking-board": "Booking board",
  "quiet-page": "Quiet page",
  "photo-feed": "Photo feed",
  invitation: "Invitation",
  "retro-dial": "Retro dial",
  "sticker-book": "Sticker book",
  "calm-step": "Calm step",
  "large-print": "Large print",
  "sober-site": "Sober site",
  "price-board": "Price board",
  "fixed-side": "Split page",
  "day-programme": "Day programme",
  "action-tiles": "Action tiles",
};

export const kitPicture = (name: DesignKitName) => `/design-kits/${name}.webp`;

/** A kit people can pick; a saved draft may hold any text. */
export const isPickableKit = (name: unknown): name is DesignKitName =>
  typeof name === "string" && Object.hasOwn(KIT_NAMES, name);
