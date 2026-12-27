import { APPS } from "./apps";
import { CLASSIC } from "./classic";
import { FEELINGS } from "./feelings";
import { HISTORY } from "./history";
import { MODERN } from "./modern";
import { MOODS } from "./moods";
import { PLACES } from "./places";
import { PRINT } from "./print";
import { SCREENS } from "./screens";
import { SHOPS } from "./shops";
import { WORK } from "./work";
import { WORLD } from "./world";
import type { Row } from "./row";

/** Every look there is, one file for each part of the map. For the server: far too much for a browser. */
export const FILES: Record<string, readonly Row[]> = { apps: APPS, classic: CLASSIC, feelings: FEELINGS, history: HISTORY, modern: MODERN, moods: MOODS, places: PLACES, print: PRINT, screens: SCREENS, shops: SHOPS, work: WORK, world: WORLD };
export const ROWS: readonly Row[] = Object.values(FILES).flat();
