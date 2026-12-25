import sharp from "sharp";

/** A tile this wide and high counts as changed as a whole, so a picture's size on the page counts, not its ink. */
const TILE = 40;
/** What a visitor sees at once: a small change on a long page weighs as much as on a short one. */
const SCREEN = 800;
/** How far a colour may be off before a pixel differs: more than JPEG's own noise around an edge. */
const PIXEL_TOLERANCE = 24;
/** The part of a tile that has to differ. */
const TILE_SHARE = 0.1;
/** The part of the most changed screen that has to differ. A word or a date is less, a button's colour is more. */
const SCREEN_SHARE = 0.01;
/** Of our own pictures: 1280 by 4000. The app runs beside them, so a file may claim anything. */
const MAX_PIXELS = 1280 * 4000;

const decode = async (jpeg: Uint8Array) => {
  const { data, info } = await sharp(jpeg, { limitInputPixels: MAX_PIXELS }).toColourspace("srgb").removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, ...info };
};

/** The changed part of the screen that changed most, from 0 to 1. Throws for what is no picture. */
export const changedShare = async (before: Uint8Array, after: Uint8Array) => {
  const [a, b] = await Promise.all([decode(before), decode(after)]);
  if (a.width !== b.width || a.channels !== b.channels) return 1;
  const columns = Math.ceil(a.width / TILE);
  const rows = Math.ceil(Math.max(a.height, b.height) / TILE);
  const { width, channels } = a;
  const shared = Math.min(a.height, b.height);

  const isChanged = (column: number, row: number) => {
    let pixels = 0;
    let differing = 0;
    for (let y = row * TILE; y < (row + 1) * TILE; y++) {
      for (let x = column * TILE; x < Math.min((column + 1) * TILE, width); x++) {
        pixels++;
        // Only one of the two is this long.
        if (y >= shared) {
          if (y < Math.max(a.height, b.height)) differing++;
          continue;
        }
        const at = (y * width + x) * channels;
        for (let channel = 0; channel < channels; channel++) {
          if (Math.abs(a.data[at + channel] - b.data[at + channel]) > PIXEL_TOLERANCE) {
            differing++;
            break;
          }
        }
      }
    }
    return differing >= pixels * TILE_SHARE;
  };

  const perRow = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => isChanged(column, row)).filter(Boolean).length);
  const rowsPerScreen = SCREEN / TILE;
  const perScreen = perRow.map((_, row) => perRow.slice(row, row + rowsPerScreen).reduce((sum, count) => sum + count, 0));
  return Math.max(0, ...perScreen) / (columns * rowsPerScreen);
};

export const looksDifferent = async (before: Uint8Array, after: Uint8Array) => (await changedShare(before, after)) >= SCREEN_SHARE;
