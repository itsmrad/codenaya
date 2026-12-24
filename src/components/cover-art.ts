/**
 * Project covers: small prints of the landing page's country, drawn dot by dot from a seed. The same
 * seed always prints the same picture. The inks are the scene tokens of globals.css and nothing else;
 * a tone between two inks is a dither of both, as on the landing page.
 */
export const INKS = {
  sky: "#3e8ede",
  high: "#1f5fbf",
  haze: "#cfe4f5",
  meadow: "#7fa83b",
  grass: "#2f5d3a",
  sun: "#ffd23f",
  poppy: "#f2553d",
  mauve: "#8c6a8e",
  rose: "#e9a7a0",
  night: "#0d1730",
  deep: "#070d1e",
  star: "#dce8ff",
} as const;

type Ink = keyof typeof INKS;
type Ramp = readonly Ink[];
/** What a shape prints at a dot: a tone from 0 to 1 along a ramp of inks, or nothing. */
type Shade = (x: number, y: number) => readonly [Ramp, number] | false;
type Line = (x: number) => number;

/** In dots. A dot is 2 px on a 288 px card. */
export const WIDTH = 144;
export const HEIGHT = 90;

type Hour = Record<"sky" | "land" | "far" | "cloud" | "crop" | "disc", Ramp>;
/** The hour sets the light. Skies run from the top to the horizon, the other ramps from shadow to light. */
const HOURS = {
  dawn: { sky: ["rose", "rose", "haze", "star"], land: ["grass", "meadow", "sun", "haze"], far: ["mauve", "rose", "haze"], cloud: ["mauve", "rose", "star", "star"], crop: ["mauve", "mauve", "star"], disc: ["sun"] },
  day: { sky: ["high", "sky", "haze", "star"], land: ["night", "grass", "meadow", "sun"], far: ["high", "sky", "haze"], cloud: ["sky", "haze", "star", "star"], crop: ["high", "sky", "haze"], disc: ["sun"] },
  gold: { sky: ["sun", "sun", "star"], land: ["night", "grass", "meadow", "sun"], far: ["high", "sky", "haze"], cloud: ["poppy", "rose", "star", "star"], crop: ["poppy", "poppy", "rose"], disc: ["poppy"] },
  dusk: { sky: ["high", "mauve", "rose", "sun"], land: ["deep", "night", "mauve", "rose"], far: ["night", "mauve", "rose"], cloud: ["mauve", "rose", "sun", "sun"], crop: ["high", "mauve", "rose"], disc: ["poppy"] },
  night: { sky: ["deep", "night", "high"], land: ["deep", "grass", "sky", "sky"], far: ["night", "high", "sky"], cloud: ["high", "sky", "haze"], crop: ["night", "high", "sky"], disc: ["star"] },
} as const satisfies Record<string, Hour>;

const INK_NAMES = Object.keys(INKS) as Ink[];
const { abs, floor, hypot, max, min, sin, sqrt, PI } = Math;
const clamp = (v: number) => min(1, max(0, v));
const smooth = (v: number) => clamp(v) ** 2 * (3 - 2 * clamp(v));

/** FNV-1a, then a mix, so ids that differ in one letter share nothing. */
const hashSeed = (seed: string) => {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  return (hash ^ (hash >>> 12)) >>> 0;
};

/** The press: the hour's inks, the seed's dice, and `paint`, which prints a shape over what is there. */
const press = (seed: string) => {
  let state = hashSeed(seed);
  const dice = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (a: number, b: number) => a + (b - a) * dice();
  const pick = <T,>(list: readonly T[]) => list[floor(dice() * list.length)];
  const dots = new Uint8Array(WIDTH * HEIGHT);
  const mirrored = dice() < 0.5;
  /** Only inside left, top, right, bottom, so a blade of grass does not cost a whole sheet. */
  const paint = (shade: Shade, left = 0, top = 0, right = WIDTH, bottom = HEIGHT) => {
    for (let y = max(0, floor(top)); y < min(HEIGHT, bottom); y++) {
      for (let x = max(0, floor(left)); x < min(WIDTH, right); x++) {
        const print = shade(x, y);
        if (!print) continue;
        const [ramp, tone] = print;
        const at = min(clamp(tone), 0.9999) * (ramp.length - 1);
        // Interleaved gradient noise: an even grain without a visible grid.
        const grain = (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1;
        const ink = ramp[floor(at) + (smooth((at % 1) * 1.8 - 0.4) > grain ? 1 : 0)];
        dots[y * WIDTH + (mirrored ? WIDTH - 1 - x : x)] = INK_NAMES.indexOf(ink);
      }
    }
  };
  /** A slow rolling line. */
  const ridge = (base: number, swing: number, length = 90): Line => {
    const [a, b] = [between(0, 9), between(0, 9)];
    return (x) => base + swing * (0.7 * sin((x / length) * 2 * PI + a) + 0.3 * sin((x / length) * 4.7 * PI + b));
  };
  return { dots, paint, dice, between, pick, ridge };
};
type Press = ReturnType<typeof press> & { hour: Hour };
type Disc = readonly [x: number, y: number, radius: number];

const sky = ({ paint, hour, between, dice }: Press, horizon: number, sun?: Disc) => {
  const night = hour === HOURS.night;
  const drift = between(0, 9);
  paint((x, y) => {
    const streaks = 0.05 * sin(x * 0.045 + y * 0.13 + drift) + 0.03 * sin(x * 0.11 - y * 0.2 + drift);
    const glow = sun ? clamp(1 - hypot(x - sun[0], (y - sun[1]) * 1.3) / (sun[2] * 3)) * (night ? 0.25 : 0.5) : 0;
    return [hour.sky, y / horizon + streaks + glow];
  });
  if (night) {
    for (let i = 0; i < 26; i++) {
      const [a, b, arm] = [floor(between(2, WIDTH - 2)), floor(between(2, horizon * 0.8)), dice() < 0.2 ? 1 : 0];
      paint((x, y) => abs(x - a) + abs(y - b) <= arm && [hour.disc, 0], a - 1, b - 1, a + 2, b + 2);
    }
  }
  if (sun) {
    const [a, b, r] = sun;
    paint((x, y) => hypot(x - a + 0.5, y - b + 0.5) < r && [hour.disc, 0], a - r, b - r, a + r, b + r);
  }
};

/** Lit along its crest, darker below. */
const hill = ({ paint, hour, between }: Press, line: Line, lit = 0.78, dark = 0.3, fall = 30, furrows = 0) => {
  const drift = between(0, 9);
  paint((x, y) => {
    const depth = y - line(x);
    if (depth < -(((x * 7 + floor(x * x * 0.37)) % 3) * 0.8)) return false; // a fringe of grass
    const slope = smooth(depth / fall);
    const furrow = furrows * (sin(depth * 0.9 + x * 0.12) > 0 ? 1 : -1) * slope;
    return [hour.land, depth < 1.6 ? lit + 0.14 : lit + (dark - lit) * slope + 0.05 * sin(x * 0.06 + y * 0.09 + drift) + furrow];
  });
};

/** Distant hills, with mist in the valley at their feet. */
const range = ({ paint, hour }: Press, line: Line, tone: number, mist = 0) =>
  paint((x, y) => y > line(x) && [hour.far, tone + mist * smooth((y - line(x)) / 18)]);

const poppy = ({ paint, between }: Press, a: number, b: number, r: number, foot: number) => {
  const lean = between(-5, 5);
  paint((x, y) => abs(x - a - lean * sin(((y - b) / (foot - b)) * PI)) < max(0.6, r * 0.06) && [["grass", "meadow"], 0.4], a - 9, b, a + 9, foot);
  for (const [px, py, size] of [[-0.55, -0.22, 0.86], [0.55, -0.22, 0.86], [0, -0.42, 0.84], [0.04, 0.34, 0.9]]) {
    paint((x, y) => {
      const [dx, dy] = [(x - a) / r - px, ((y - b) / r - py) * 1.2];
      const turn = Math.atan2(dy, dx);
      const rim = size * (0.82 + 0.05 * sin(turn * 5 + px * 7) + 0.03 * sin(turn * 11));
      const q = hypot(dx, dy);
      const veins = r > 9 ? 0.06 * sin(Math.atan2(y - b, x - a) * 26) : 0;
      return q < rim && [["night", "poppy", "rose"], 0.24 + 0.4 * smooth(hypot(x - a, y - b) / r - 0.15) - 0.16 * (dx + dy) + veins + (q > rim - 0.07 ? 0.16 : 0)];
    }, a - 2 * r, b - 2 * r, a + 2 * r, b + 2 * r);
  }
  paint((x, y) => {
    const q = hypot(x - a, (y - b) * 1.1) / r;
    const stamen = q > 0.24 && q < 0.34 && sin(Math.atan2(y - b, x - a) * 14) > 0.55;
    return (q < 0.17 || (r > 9 && stamen)) && [["deep", "meadow"], q < 0.08 ? 0.8 : 0];
  }, a - r, b - r, a + r, b + r);
};

/** Each scene is a different mass on the card, so neighbours differ before their colours do. */
const SCENES = {
  rows: (p: Press) => {
    const { paint, hour, between } = p;
    const [horizon, vanish, r] = [between(32, 40), between(50, 94), between(10, 14)];
    sky(p, horizon + 4, [vanish, horizon - r * between(0.3, 0.8), r]);
    const line: Line = (x) => horizon + 0.0016 * (x - vanish) ** 2;
    hill(p, line, 0.78, 0.36, 16);
    paint((x, y) => {
      const depth = y - line(x) - 2;
      const row = ((x - vanish) / (depth + 7)) * 5.2;
      const off = abs(row - Math.round(row));
      const width = 0.3 + 0.07 * sin(y * (2.2 - 0.014 * depth) + Math.round(row) * 2);
      return depth > 1.5 && abs(row) < 7.5 && off < width && [hour.crop, 1 - (0.8 * off) / width - (row < 0 ? 0 : 0.18)];
    });
  },
  cypress: (p: Press) => {
    const { paint, hour, between } = p;
    const rise = between(30, 38);
    const line: Line = (x) => 70 - rise * (x / WIDTH) ** 1.6 + 2 * sin(x * 0.07);
    sky(p, 66, [between(22, 48), between(24, 44), between(8, 12)]);
    range(p, p.ridge(58, 4), 0.45);
    hill(p, line, 0.78, 0.3, 34);
    for (let x0 = between(68, 78), i = 0; x0 < 140; x0 += between(11, 18), i++) {
      const [foot, tall] = [line(x0) + 1, between(24, 36) * (0.75 + 0.07 * i)];
      paint((x, y) => {
        const t = (y - foot) / (tall * 0.55);
        return t > 0 && t < 1 && abs(x - x0 - 0.55 * (y - foot)) < 2.6 * sin(PI * (0.9 * t + 0.1)) && [hour.land, 0.18];
      });
      paint((x, y) => {
        const t = (foot + 1 - y) / tall;
        if (t < 0 || t > 1) return false;
        const across = (x - x0) / (tall * 0.115 * sin(PI * 0.98 * t ** 0.62 + 0.05) * (1 - 0.25 * t) + 0.5 * sin(y * 2.1 + x0) + 0.3);
        return abs(across) < 1 && [hour.land, 0.36 - 0.34 * across + 0.07 * sin(y * 1.3 + x * 2)];
      }, x0 - 7, foot - tall, x0 + 7, foot + 2);
    }
  },
  river: (p: Press) => {
    const { paint, hour, between } = p;
    const horizon = between(26, 32);
    sky(p, horizon + 6, [between(30, 114), horizon - between(4, 12), between(6, 9)]);
    range(p, p.ridge(horizon - 1, 4, 70), 0.4);
    const line = p.ridge(horizon + 7, 2);
    hill(p, line, 0.82, 0.4, 60, 0.06);
    const [bend, reach] = [between(0, 6), between(10, 20)];
    paint((x, y) => {
      const t = (y - line(x)) / (HEIGHT - horizon);
      const across = (x - 72 - (reach + 34 * t) * sin(t * 5.2 + bend) * 0.9) / (1.2 + 3 * t + 18 * t * t);
      if (t < 0.02 || abs(across) > 1.18) return false;
      return abs(across) > 1 ? [hour.land, 0.22] : [hour.far, 0.7 + 0.35 * across + 0.12 * sin(y * 1.9 + sin(x * 0.3))];
    });
  },
  cloud: (p: Press) => {
    const { paint, hour, between } = p;
    sky(p, 130);
    const [middle, base, size] = [between(58, 86), between(62, 68), between(42, 52)];
    // A heap: high puffs first, so the low ones stand in front and hang round and uneven under it, each with its own light.
    const heap = Array.from({ length: 90 }, (_, i) => {
      const u = between(-1, 1);
      const r = size * between(0.09, 0.2) * (1 - 0.35 * abs(u));
      const top = size * (1 - u * u) ** 0.7 * (0.82 + 0.18 * sin(u * 7 + base));
      return [middle + u * size * 1.2, base - max(0, top - r) * (1 - i / 89), r] as const;
    });
    for (const [a, b, r] of heap) {
      paint((x, y) => {
        const [dx, dy] = [(x - a) / r, (y - b) / r];
        const q = dx * dx + dy * dy;
        return q < 1 && [hour.cloud, 0.12 + (0.62 * (base - y)) / size - 0.15 * dx - 0.26 * dy + 0.1 * sqrt(1 - q)];
      }, a - r, b - r, a + r + 1, b + r + 1);
    }
    hill(p, p.ridge(77, 3, 120), 0.72, 0.3, 16);
  },
  poppy: (p: Press) => {
    const { between, dice } = p;
    sky(p, 96);
    const [x, r] = [between(56, 80), between(25, 29)];
    if (dice() < 0.6) poppy(p, x + between(46, 54), between(44, 58), between(8, 11), 86);
    poppy(p, x, between(36, 41), r, 86);
    hill(p, p.ridge(81, 3, 60), 0.6, 0.3, 14);
  },
  peaks: (p: Press) => {
    const { hour, between } = p;
    const dusk = hour === HOURS.dusk;
    const sun = () => [between(34, 110), between(20, 27), between(10, 14)] as const;
    // At dusk the peaks stand against rose: the yellow at the end of that sky looks like a second sun behind them.
    if (dusk) sky({ ...p, hour: { ...hour, sky: hour.sky.slice(0, 3) } }, 32, sun());
    else sky(p, 62, sun());
    (dusk ? [0.42, 0.1, 0] : [0.5, 0.34, 0.12, 0]).forEach((tone, i, all) =>
      range(p, p.ridge(36 + (i * 42) / (all.length - 1), 8 - i, 50 + i * 16), tone, dusk ? 0.14 : 0.5));
    hill(p, p.ridge(83, 2), 0.6, 0.2, 12);
  },
  sea: (p: Press) => {
    const { paint, hour, between } = p;
    const [horizon, r, a] = [between(46, 54), between(24, 30), between(54, 90)];
    sky(p, horizon + 2, [a, horizon - between(0, 8), r]);
    paint((x, y) => {
      const depth = (y - horizon) / (HEIGHT - horizon);
      const wave = sin((y * 2.4) / (1 + depth * 1.6) + 0.6 * sin(x * 0.09 + y));
      if (abs(x - a) < r * (1 - 0.35 * depth) * (0.62 + 0.5 * wave) && wave > -0.35) return [hour.disc, 0];
      return [hour.far, 0.42 - 0.4 * depth + 0.13 * wave];
    }, 0, horizon);
    hill(p, (x) => HEIGHT - 2 - 26 * clamp(1 - x / 70) ** 1.5, 0.5, 0.2, 20);
  },
  fields: (p: Press) => {
    const { paint, hour, between } = p;
    const [lean, tilt] = [between(0.25, 0.5), between(-0.6, -0.3)];
    const plots = Array.from({ length: 40 }, () => [between(0, PI), between(0, 1), between(0, 1)]);
    paint((x, y) => {
      const near = 1 + (y / HEIGHT) * 0.9; // seen from a hot-air balloon
      const [a, b] = [(x - 72) / near + 72, (y * 1.8) / near];
      const wobble = 3 * sin(a * 0.06 + b * 0.03);
      const [u, v] = [(a + lean * b + wobble) / 30, (b + tilt * a + 60 + wobble) / 25];
      if (abs((u % 1) - 0.5) > 0.465 || abs((((v % 1) + 1) % 1) - 0.5) > 0.46) return [hour.land, 0.2];
      const [turn, tone, crop] = plots[(((floor(u) * 7 + floor(v) * 13) % 40) + 40) % 40];
      const furrow = sin((a * Math.cos(turn) + b * sin(turn)) * 1.15);
      return crop < 0.28 ? [hour.crop, 0.45 + 0.4 * furrow] : [hour.land, 0.38 + 0.5 * tone + 0.1 * furrow];
    });
  },
  meadow: (p: Press) => {
    const { paint, hour, between, dice } = p;
    sky(p, 84, [between(30, 114), between(18, 28), between(9, 13)]);
    hill(p, p.ridge(80, 2, 60), 0.3, 0.15, 10);
    const blades = (count: number, low: number, high: number) => {
      for (let i = 0; i < count; i++) {
        const [root, tall, lean, width, tone] = [between(-4, WIDTH + 4), between(low, high), between(-14, 14), between(0.7, 1.6), dice()];
        paint((x, y) => {
          const t = (HEIGHT - y) / tall;
          return t < 1 && abs(x - root - lean * t * t) < width * (1 - t) + 0.35 && [hour.land, 0.16 + (0.5 * tone + 0.25) * t];
        }, root - 17, HEIGHT - tall, root + 17);
      }
    };
    blades(60, 34, 52);
    for (let i = 0, x = between(8, 24); x < 138; x += between(16, 34), i++) poppy(p, x, between(46, 66), between(4, 7.5), HEIGHT);
    blades(70, 16, 32);
  },
  tree: (p: Press) => {
    const { paint, hour, between } = p;
    const [a, size] = [between(46, 90), between(20, 25)];
    const line: Line = (x) => 73 - 14 * Math.exp(-((x - a) ** 2) / 1800) + 2 * sin(x * 0.05);
    const foot = line(a);
    // By night the dark inks are the sky's own, and the crown would float.
    const trunk = hour === HOURS.night ? [["high"], 0] as const : [["deep", "night"], 0.4] as const;
    sky(p, 84, [a - between(40, 50), between(16, 30), between(8, 11)]);
    hill(p, line, 0.78, 0.3, 26);
    paint((x, y) => hypot((x - a - 13) / 17, (y - foot - 7 - (x - a) * 0.22) / 5) < 1 && [hour.land, 0.16]);
    paint((x, y) => abs(x - a) < (y > foot ? 2.6 : 1.6) && trunk, a - 4, foot - size, a + 4, foot + 2);
    const crown = foot - size * 1.4;
    const leaves = Array.from({ length: 22 }, (_, i) => {
      const [turn, out] = [i * 2.4 + between(-0.5, 0.5), sqrt(i / 22) * size * between(0.6, 0.76)];
      return [a + Math.cos(turn) * out * 1.15, crown + sin(turn) * out * 0.84, size * between(0.28, 0.42)] as const;
    }).sort((s, t) => t[1] - s[1]);
    paint((x, y) => {
      for (let i = 0; i < leaves.length; i++) {
        const [dx, dy] = [(x - leaves[i][0]) / leaves[i][2], (y - leaves[i][1]) / leaves[i][2]];
        if (dx * dx + dy * dy < 1 - 0.12 * sin(x * 2.3 + y * 1.7)) return [hour.land, 0.42 - 0.16 * dx - 0.26 * dy - 0.012 * (y - crown)];
      }
      return false;
    });
  },
};
export type CoverScene = keyof typeof SCENES;

/** The picture as ink numbers, row by row from the top left. */
export const drawCover = (seed: string, scene?: CoverScene, hour?: keyof typeof HOURS) => {
  const sheet = press(seed);
  const [anyScene, anyHour] = [sheet.pick(Object.keys(SCENES) as CoverScene[]), sheet.pick(Object.keys(HOURS) as (keyof typeof HOURS)[])];
  const chosen = scene ?? anyScene;
  // Seen from above there is no sky, so by night the fields are only blue noise.
  SCENES[chosen]({ ...sheet, hour: HOURS[hour ?? (chosen === "fields" && anyHour === "night" ? "gold" : anyHour)] });
  return sheet.dots;
};

const drawn = new Map<string, string>();

export const isDrawn = (seed: string) => drawn.has(seed);

/**
 * The picture as a data URL, kept once drawn. A bitmap with a 16 colour palette needs no compression,
 * so it takes these few lines and no library: 9 kB each.
 */
export const coverImage = (seed: string, scene?: CoverScene) => {
  const known = drawn.get(seed);
  if (known) return known;
  const dots = drawCover(seed, scene);
  const [head, stride] = [54 + INK_NAMES.length * 4, WIDTH / 2];
  const file = new DataView(new ArrayBuffer(head + stride * HEIGHT));
  file.setUint16(0, 0x424d); // "BM"
  for (const [at, value] of [[2, file.byteLength], [10, head], [14, 40], [18, WIDTH], [22, HEIGHT], [46, INK_NAMES.length]]) {
    file.setUint32(at, value, true);
  }
  file.setUint16(26, 1, true); // one plane,
  file.setUint16(28, 4, true); // four bits a dot
  INK_NAMES.forEach((name, i) => file.setUint32(54 + i * 4, parseInt(INKS[name].slice(1), 16), true));
  // Two dots a byte, the bottom row first.
  for (let i = 0; i < dots.length; i += 2) {
    file.setUint8(head + (HEIGHT - 1 - floor(i / WIDTH)) * stride + (i % WIDTH) / 2, (dots[i] << 4) | dots[i + 1]);
  }
  let bytes = "";
  for (let i = 0; i < file.byteLength; i++) bytes += String.fromCharCode(file.getUint8(i));
  const url = `data:image/bmp;base64,${btoa(bytes)}`;
  drawn.set(seed, url);
  return url;
};

const RGB = INK_NAMES.map((name) => [1, 3, 5].map((at) => parseInt(INKS[name].slice(at, at + 2), 16)));
/** The inks of the nearest hill, by day and by night. */
const NEAR = { day: ["meadow", "grass"], night: ["sky", "grass"] } satisfies Record<string, Ink[]>;
/** How many dots deep the picture thins out, by edge. */
const REACH = { right: 48, bottom: 8 };

export type LandscapeEdge = keyof typeof REACH;

/** The dots of a project's landscape; by night the same scene is drawn at that hour. */
export const landscapeDots = (seed: string, night: boolean) => {
  // Seen from above there is no sky, so the fields keep their own hour.
  const sheet = press(seed);
  const fields = sheet.pick(Object.keys(SCENES)) === "fields";
  return drawCover(seed, undefined, night && !fields ? "night" : undefined);
};

/**
 * The part of a cover that fills a box, one pixel a dot, thinning out at the edge where the work
 * begins. The grain is the press's own, so the edge looks printed too.
 */
export const printLandscape = (dots: Uint8Array, width: number, height: number, edge: LandscapeEdge, night = false) => {
  const right = edge === "right";
  const dot = right ? 1 : max(1, Math.ceil(max(width / WIDTH, height / HEIGHT)));
  const cols = min(WIDTH, right ? floor(width) : Math.ceil(width / dot));
  const rows = min(HEIGHT, right ? Math.ceil(height) : floor(height / dot));
  const x0 = Math.round((WIDTH - cols) * (right ? 0.22 : 0.4));
  const y0 = Math.round((HEIGHT - rows) * (right ? 0.2 : 0.35));
  // The nearest hill always stands on the lower edge, however much of the picture the box cuts away.
  const lift = HEIGHT - rows - y0;
  const near = NEAR[night ? "night" : "day"].map((name) => INK_NAMES.indexOf(name as Ink));
  const reach = min(REACH[edge], floor((right ? cols : rows) * 0.4));
  const pixels = new Uint8ClampedArray(cols * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const left = right ? cols - x : rows - y;
      const grain = (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1;
      if (left <= reach && (left - 0.5) / reach < grain) continue;
      const front = dots[(y + y0 + lift) * WIDTH + x + x0];
      const ink = !right && y + y0 + lift > 75 && near.includes(front) ? front : dots[(y + y0) * WIDTH + x + x0];
      pixels.set([...RGB[ink], 255], (y * cols + x) * 4);
    }
  }
  return { cols, rows, dot, pixels };
};
