export type PreviewZoom = number | "fit";

export const PREVIEW_ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5];

/** The width "Fit to width" shows a desktop preview at: a panel beside the chat is often narrower. */
export const FIT_DESKTOP_WIDTH = 1280;

/**
 * The frame's own size and the scale it is drawn at, filling the panel's height.
 * Zooming out widens a frame the panel had to squeeze (desktop: the whole app
 * gets more room, as in a browser); zooming in magnifies without reflowing.
 */
export const previewFrame = (
  panel: { width: number; height: number },
  deviceWidth: number | null,
  zoom: PreviewZoom,
) => {
  const scale = zoom === "fit" ? Math.min(1, panel.width / (deviceWidth ?? FIT_DESKTOP_WIDTH)) : zoom;
  return {
    scale,
    width: Math.min(deviceWidth ?? Infinity, panel.width / Math.min(scale, 1)),
    height: panel.height / scale,
  };
};
