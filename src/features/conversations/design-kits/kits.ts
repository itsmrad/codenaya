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
import { blockTown } from "./block-town";
import { cardDeck } from "./card-deck";
import { coverIssue } from "./cover-issue";
import { cutCollage } from "./cut-collage";
import { decoFrame } from "./deco-frame";
import { deskWindows } from "./desk-windows";
import { glassLayers } from "./glass-layers";
import { goodsShelf } from "./goods-shelf";
import { horizonDrive } from "./horizon-drive";
import { hudConsole } from "./hud-console";
import { indexLines } from "./index-lines";
import { knobPanel } from "./knob-panel";
import { mapPlaces } from "./map-places";
import { objectShelf } from "./object-shelf";
import { oldHomepage } from "./old-homepage";
import { oneLine } from "./one-line";
import { photocopyZine } from "./photocopy-zine";
import { pixelQuest } from "./pixel-quest";
import { scrollChapters } from "./scroll-chapters";
import { sheetDrawing } from "./sheet-drawing";
import { sideNotes } from "./side-notes";
import { swissGrid } from "./swiss-grid";
import { tabApp } from "./tab-app";
import { terminalLines } from "./terminal-lines";
import { tileBoard } from "./tile-board";
import { docsShelf } from "./docs-shelf";
import { oneQuestion } from "./one-question";
import { paperSlips } from "./paper-slips";
import { playbill } from "./playbill";
import { taskColumns } from "./task-columns";
import { monthPlanner } from "./month-planner";
import { linkCard } from "./link-card";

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
  "block-town": blockTown,
  "card-deck": cardDeck,
  "cover-issue": coverIssue,
  "cut-collage": cutCollage,
  "deco-frame": decoFrame,
  "desk-windows": deskWindows,
  "glass-layers": glassLayers,
  "goods-shelf": goodsShelf,
  "horizon-drive": horizonDrive,
  "hud-console": hudConsole,
  "index-lines": indexLines,
  "knob-panel": knobPanel,
  "map-places": mapPlaces,
  "object-shelf": objectShelf,
  "old-homepage": oldHomepage,
  "one-line": oneLine,
  "photocopy-zine": photocopyZine,
  "pixel-quest": pixelQuest,
  "scroll-chapters": scrollChapters,
  "sheet-drawing": sheetDrawing,
  "side-notes": sideNotes,
  "swiss-grid": swissGrid,
  "tab-app": tabApp,
  "terminal-lines": terminalLines,
  "tile-board": tileBoard,
  "docs-shelf": docsShelf,
  "one-question": oneQuestion,
  "paper-slips": paperSlips,
  "playbill": playbill,
  "task-columns": taskColumns,
  "month-planner": monthPlanner,
  "link-card": linkCard,
} satisfies Record<string, DesignKit>;
export type DesignKitName = keyof typeof DESIGN_KITS;

/** Names come from a browser and from saved projects, which may outlive a kit. */
export const isDesignKit = (name: unknown): name is DesignKitName => typeof name === "string" && Object.hasOwn(DESIGN_KITS, name);
