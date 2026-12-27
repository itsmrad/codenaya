import { audioBar } from "./audio-bar";
import { barList } from "./bar-list";
import { billSlip } from "./bill-slip";
import { chatThread } from "./chat-thread";
import { checkAnswers } from "./check-answers";
import { choiceCards } from "./choice-cards";
import { countDown } from "./count-down";
import { familyTree } from "./family-tree";
import { fileDrop } from "./file-drop";
import { lineChart } from "./line-chart";
import { orderTrack } from "./order-track";
import { photoBox } from "./photo-box";
import { planCompare } from "./plan-compare";
import { ringGoal } from "./ring-goal";
import { seatMap } from "./seat-map";
import { sortTable } from "./sort-table";
import { starRating } from "./star-rating";
import { timeSlots } from "./time-slots";
import { weekGrid } from "./week-grid";
import { yearDots } from "./year-dots";
import { asks } from "../words";
import type { Part } from "./part";

export const PARTS: Record<string, Part> = {
  audioBar, barList, billSlip, chatThread, checkAnswers, choiceCards, countDown, familyTree, fileDrop, lineChart, orderTrack, photoBox, planCompare, ringGoal, seatMap, sortTable, starRating, timeSlots, weekGrid, yearDots,
};

/** The one part this request needs most: the one whose words it uses most, none that the kit brings itself. */
export const partFor = (request: string, kit: string): Part | null => {
  const wanted = Object.values(PARTS).filter(({ needs, inKits }) => !inKits?.includes(kit) && asks(request, needs));
  const uses = ({ needs }: Part) => request.match(new RegExp(needs.source, "gi"))?.length ?? 0;
  return wanted.sort((a, b) => uses(b) - uses(a))[0] ?? null;
};
