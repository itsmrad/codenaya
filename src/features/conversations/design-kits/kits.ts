import type { DesignKit } from "./kit";
import { arcade } from "./arcade";
import { bigButtons } from "./big-buttons";
import { bookingBoard } from "./booking-board";
import { brightShop } from "./bright-shop";
import { calmStep } from "./calm-step";
import { cleanTable } from "./clean-table";
import { colourBlocks } from "./colour-blocks";
import { drawnSite } from "./drawn-site";
import { friendlyChat } from "./friendly-chat";
import { frontPage } from "./front-page";
import { invitation } from "./invitation";
import { largePrint } from "./large-print";
import { livingScene } from "./living-scene";
import { loudPoster } from "./loud-poster";
import { nightLime } from "./night-lime";
import { photoFeed } from "./photo-feed";
import { photoMarket } from "./photo-market";
import { photoNames } from "./photo-names";
import { plainNumbers } from "./plain-numbers";
import { quietLuxury } from "./quiet-luxury";
import { quietPage } from "./quiet-page";
import { retroDial } from "./retro-dial";
import { ribbonRows } from "./ribbon-rows";
import { sidePanel } from "./side-panel";
import { smallDrawings } from "./small-drawings";
import { soberSite } from "./sober-site";
import { actionTiles } from "./action-tiles";
import { dayProgramme } from "./day-programme";
import { fixedSide } from "./fixed-side";
import { priceBoard } from "./price-board";
import { softwareSite } from "./software-site";
import { stepList } from "./step-list";
import { stickerBook } from "./sticker-book";
import { warmDashboard } from "./warm-dashboard";

/** A new kit is one file and its line here. */
export const DESIGN_KITS = {
  "warm-dashboard": warmDashboard,
  "night-lime": nightLime,
  "colour-blocks": colourBlocks,
  "drawn-site": drawnSite,
  "small-drawings": smallDrawings,
  "photo-market": photoMarket,
  arcade,
  "bright-shop": brightShop,
  "quiet-luxury": quietLuxury,
  "big-buttons": bigButtons,
  "clean-table": cleanTable,
  "loud-poster": loudPoster,
  "front-page": frontPage,
  "step-list": stepList,
  "ribbon-rows": ribbonRows,
  "living-scene": livingScene,
  "photo-names": photoNames,
  "plain-numbers": plainNumbers,
  "software-site": softwareSite,
  "side-panel": sidePanel,
  "friendly-chat": friendlyChat,
  "booking-board": bookingBoard,
  "quiet-page": quietPage,
  "photo-feed": photoFeed,
  invitation,
  "retro-dial": retroDial,
  "sticker-book": stickerBook,
  "calm-step": calmStep,
  "large-print": largePrint,
  "sober-site": soberSite,
  "price-board": priceBoard,
  "fixed-side": fixedSide,
  "day-programme": dayProgramme,
  "action-tiles": actionTiles,
} satisfies Record<string, DesignKit>;
export type DesignKitName = keyof typeof DESIGN_KITS;

/** Names come from a browser and from saved projects, which may outlive a kit. */
export const isDesignKit = (name: unknown): name is DesignKitName => typeof name === "string" && Object.hasOwn(DESIGN_KITS, name);
