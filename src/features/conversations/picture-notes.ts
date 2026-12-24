import type { Point } from "@/components/drawn-mark";
import { areaOf } from "@/lib/drawn-area";

/**
 * Pins and boxes on an attached picture. They are drawn into the picture, each
 * with a number, and the notes go into the message under the same numbers.
 */

/** Two corners of a box, or twice the same point for a pin, each from 0 to 1 across the picture. */
export type PictureMark = [Point, Point];
export type PictureNote = { mark: PictureMark; text: string };

const NOTE_LINE = /^Note (\d+) on the picture:/gm;

/** Numbers go on through all pictures of a message, so each is there only once. */
export const nextNoteNumber = (text: string) =>
  Math.max(0, ...Array.from(text.matchAll(NOTE_LINE), ([, number]) => Number(number))) + 1;

export const noteLines = (notes: PictureNote[], firstNumber: number) =>
  notes.map(({ text }, index) => `Note ${firstNumber + index} on the picture: ${text}`).join("\n");

type Size = { width: number; height: number };

/** The mark as a line in a picture of this size: one point for a pin, a closed box otherwise. */
export const markLine = ([from, to]: PictureMark, { width, height }: Size): Point[] => {
  const a = { x: from.x * width, y: from.y * height };
  const b = { x: to.x * width, y: to.y * height };
  if (a.x === b.x && a.y === b.y) return [a];
  return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
};

/** What was drawn between two points, in pixels of a picture of this size. A shaky click is a pin. */
export const markBetween = (from: Point, to: Point, { width, height }: Size): PictureMark => {
  const area = areaOf([from, to]);
  const share = ({ x, y }: Point) => ({
    x: Math.min(1, Math.max(0, x / width)),
    y: Math.min(1, Math.max(0, y / height)),
  });
  return [share(from), share(area.width + area.height === 0 ? from : to)];
};

const RADIUS = 12;

/** The picture with its marks, as they looked at the size it was `shown`. */
export const drawMarks = async (
  image: HTMLImageElement,
  marks: PictureMark[],
  { firstNumber, shown, name, type, colors }: {
    firstNumber: number;
    shown: Size;
    name: string;
    type: string;
    colors: { mark: string; number: string };
  },
): Promise<File> => {
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not draw on this picture");
  context.drawImage(image, 0, 0);
  const scale = canvas.width / shown.width;
  context.scale(scale, scale);
  context.lineCap = context.lineJoin = "round";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.font = "600 12px sans-serif";
  marks.forEach((mark, index) => {
    const line = markLine(mark, shown);
    // Light under dark, so it shows on any picture.
    for (const [color, width] of [["#fff", 6], [colors.mark, 3]] as const) {
      if (line.length === 1) break;
      context.beginPath();
      for (const { x, y } of line) context.lineTo(x, y);
      context.strokeStyle = color;
      context.lineWidth = width;
      context.stroke();
    }
    const area = areaOf(line);
    const [x, y] = [Math.max(area.x, RADIUS), Math.max(area.y, RADIUS)];
    for (const [color, radius] of [["#fff", RADIUS], [colors.mark, RADIUS - 2]] as const) {
      context.beginPath();
      context.arc(x, y, radius, 0, 2 * Math.PI);
      context.fillStyle = color;
      context.fill();
    }
    context.fillStyle = colors.number;
    context.fillText(String(firstNumber + index), x, y);
  });
  // A picture that gets too large as PNG is made smaller when it is attached again (prepareChatImage).
  const wanted = type === "image/jpeg" ? type : "image/png";
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, wanted, 0.9));
  if (!blob) throw new Error("Could not draw on this picture");
  return new File([blob], name, { type: blob.type });
};
