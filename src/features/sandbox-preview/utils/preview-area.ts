import type { Area } from "@/lib/drawn-area";

import {
  type PickedElement,
  pickedElement,
  PREVIEW_MESSAGE_SOURCE,
  PREVIEW_PROTOCOL_VERSION,
  previewTargetOrigin,
} from "./preview-bridge";

/** The app answers at once, unless its preview started before the bridge could. */
const ANSWER_TIMEOUT_MS = 2_000;

/** `area` on the screen, as the page in `frame` measures it: zoom scales the frame from outside. */
export const areaInFrame = (area: Area, frame: Pick<HTMLElement, "getBoundingClientRect" | "offsetWidth" | "clientLeft">): Area => {
  const rect = frame.getBoundingClientRect();
  const scale = rect.width / frame.offsetWidth || 1;
  return {
    x: (area.x - rect.left) / scale - frame.clientLeft,
    y: (area.y - rect.top) / scale,
    width: area.width / scale,
    height: area.height / scale,
  };
};

/**
 * Asks the app which of its elements `area` is about. The answer comes back on a port that
 * only the page at the preview's origin was given; what it holds is still page content. Null without one.
 */
export const pickArea = (frame: Window, previewUrl: string, area: Area): Promise<PickedElement | null> =>
  new Promise((resolve) => {
    const origin = previewTargetOrigin(previewUrl);
    if (!origin) return resolve(null);
    const { port1, port2 } = new MessageChannel();
    const finish = (element: PickedElement | null) => {
      clearTimeout(timer);
      port1.close();
      resolve(element);
    };
    const timer = setTimeout(() => finish(null), ANSWER_TIMEOUT_MS);
    port1.onmessage = ({ data }) => finish(pickedElement.safeParse(data).data ?? null);
    frame.postMessage(
      { source: PREVIEW_MESSAGE_SOURCE, version: PREVIEW_PROTOCOL_VERSION, kind: "area:pick", area },
      origin,
      [port2],
    );
  });
