// The land: one printed landscape, drawn once offline and kept as a lossless picture (public/landing).
// The poster IS the plate: every ink in it has its own exact colour, so this module reads the picture back,
// knows which ink each dot is, and can re-ink it for another hour, pass a cloud shadow over it or move the grass.
// So the live print always equals its poster to the dot, at every size, and nothing is drawn on the main thread.
// hero.tsx renders the pictures and loads this module after idle; the pictures stay correct if anything here fails.

/** @typedef {"dawn"|"day"|"dusk"|"night"} Hour */
/** @typedef {"Build"|"Plan"|"Swarm"} Mode */

// [name, dawn, day, dusk, night, the ink a passing cloud shadow turns it into]
const INKS = [
  ["sky0", "#9DC1EE", "#3F9AEE", "#C08FC2", "#0F1B3A", "sky0"],
  ["sky1", "#B9D2F3", "#66B2F4", "#D3A3C8", "#142348", "sky1"],
  ["sky2", "#D6E1F6", "#94CCF9", "#E6B5CB", "#1B2F5C", "sky2"],
  ["sky3", "#EEE3EF", "#C0E2FB", "#F3C6CF", "#243D72", "sky3"],
  ["sky4", "#FBE5E2", "#E4F3FD", "#FADAD6", "#2F4C88", "sky4"],
  ["sky5", "#FFF3DC", "#FFFAE6", "#FFEBD0", "#3A5A98", "sky5"],
  ["cld0", "#A2B0E0", "#6CA9EA", "#9C74B4", "#1C2F5E", "cld0"],
  ["cld1", "#C8CEEE", "#A3CEF6", "#C795C0", "#2A4478", "cld1"],
  ["cld2", "#EFE3EE", "#D8ECFC", "#EFC0CE", "#3C5B96", "cld2"],
  ["cld3", "#FFFFFF", "#FFFFFF", "#FDE4E4", "#6A8AC6", "cld3"],
  ["cld4", "#FFE6CB", "#FFF6D2", "#FFDFC4", "#A9C4F2", "cld4"],
  ["far0", "#B4BFE6", "#86BDF0", "#B787BD", "#213A6C", "far1"],
  ["far1", "#CFD3EE", "#ACD4F6", "#CFA0C8", "#2B477C", "far0"],
  ["mid0", "#6F92CE", "#3C86DA", "#6B5A9E", "#152A55", "mid0"],
  ["mid1", "#8FAADB", "#5FA3E8", "#8469AC", "#1B3463", "mid0"],
  ["mid2", "#B1C1E6", "#8ABFF1", "#A17DB6", "#24427A", "mid1"],
  ["fld0", "#93B85A", "#83B63C", "#A57AA8", "#1D5563", "med1"],
  ["fld1", "#BDCF66", "#AFCB40", "#C586A4", "#23606B", "fld0"],
  ["fld2", "#DEDF78", "#D0DB4A", "#E2A2B0", "#286872", "fld1"],
  ["fld3", "#F6EDA0", "#ECE96C", "#F3C0BC", "#2C6F79", "fld2"],
  ["med0", "#12444C", "#0B4A44", "#26264E", "#0A2230", "med0"],
  ["med1", "#1D6459", "#145F4A", "#343764", "#0F303E", "med0"],
  ["med2", "#2F7E5B", "#257A4A", "#464A7A", "#153F4C", "med1"],
  ["med3", "#66A45C", "#57A042", "#6F6A9C", "#1D5661", "med2"],
  ["med4", "#AECB66", "#9CC63E", "#B484AC", "#2F7A80", "med3"],
  ["med5", "#F2EB96", "#E2EB58", "#F6BFC0", "#7DB9C4", "med4"],
  ["std3", "#6BA95F", "#57A042", "#9A82B0", "#1D5661", "std3"],
  ["std4", "#AECB66", "#9CC63E", "#C08DB0", "#24636C", "std4"],
  ["std5", "#F2EB96", "#E2EB58", "#F6BFC0", "#2C707A", "std5"],
  ["flx0", "#4A66B8", "#3F5FCB", "#3E3A8E", "#1A2A5E", "flx0"],
  ["flx1", "#7690DA", "#6487E6", "#6256B0", "#26397A", "flx0"],
  ["flx2", "#ABBCF0", "#9DB8F6", "#9A84D0", "#3C549E", "flx1"],
  ["wat0", "#A3BDEC", "#78B8F2", "#C08FC2", "#28447E", "wat0"],
  ["wat1", "#DFE4F6", "#CBE7FC", "#F0C4CE", "#4869A8", "wat0"],
  ["wat2", "#FFF8EA", "#FBFDFF", "#FFEBD6", "#A9C4F2", "wat1"],
  ["nite", "#132248", "#0E2350", "#1D1A42", "#050A18", "nite"],
  ["popd", "#CF3B2E", "#C8382C", "#A62C58", "#8A6422", "popd"],
  ["popp", "#F2553D", "#F2553D", "#E0476A", "#C99A3A", "popp"],
  ["petl", "#FF8E72", "#FF8A6E", "#FF8C98", "#FFC93F", "popp"],
  ["sunn", "#FFD23F", "#FFCB24", "#FFD23F", "#F3EFCB", "sunn"],
  ["sunh", "#FEE392", "#FFE387", "#FFDF8A", "#97A5B2", "sunh"],
];
/** @type {Hour[]} */ const HOURS = ["dawn", "day", "dusk", "night"];
// Hidden inks: a dot can carry one second meaning that only shows at its own hour or to the shader.
const LONG = 1,
  STAR = 2,
  FEET = 4,
  WIND = 8; // long low-sun shadow, star or firefly, stands before the text, moves in the wind
const KINDS = [0, LONG, STAR, FEET, WIND],
  N = INKS.length * KINDS.length,
  SKY = 6;
const at = Object.fromEntries(INKS.map((r, i) => [r[0], i]));
/** @param {number} ink @param {number} kind */ const code = (ink, kind) => ink * KINDS.length + KINDS.indexOf(kind);

/** The exact colour of every code at an hour. No two codes share a colour: twins differ by a unit or two, which no eye can see. @param {Hour} hour */
function table(hour) {
  const h = HOURS.indexOf(hour),
    used = new Set(),
    out = new Uint8Array(256 * 4),
    low = hour === "dawn" || hour === "dusk";
  for (let c = 0; c < N; c++) {
    const kind = KINDS[c % KINDS.length],
      ink = (c / KINDS.length) | 0;
    let hex = INKS[kind === LONG && low ? at[INKS[ink][5]] : ink][h + 1];
    if (kind === STAR && hour === "night") hex = ink < SKY ? "#DCE8FF" : "#FFE27A";
    const n = parseInt(hex.slice(1), 16),
      base = [n >> 16, (n >> 8) & 255, n & 255];
    for (let k = 0; ; k++) {
      // walk outwards until the colour is free
      const p = [k % 3, ((k / 3) | 0) % 3, ((k / 9) | 0) % 5].map((d, i) =>
          base[i] > 127 ? base[i] - d : base[i] + d,
        ),
        key = (p[0] << 16) | (p[1] << 8) | p[2];
      if (!used.has(key)) {
        used.add(key);
        out.set([...p, 255], c * 4);
        break;
      }
    }
  }
  return out;
}

// Where trees may stand, in dots of each drawing: [x of the foot, y of the foot, height].
const SHAPES = {
  "1920x1080": {
    one: [
      [564, 736, 236],
      [448, 834, 196],
    ],
    many: [
      [386, 840, 100],
      [454, 794, 110],
      [522, 740, 106],
      [588, 680, 114],
      [658, 614, 106],
    ],
  },
  "1440x900": {
    one: [
      [470, 613, 197],
      [374, 696, 164],
    ],
    many: [
      [322, 700, 84],
      [378, 662, 92],
      [434, 616, 88],
      [490, 566, 96],
      [548, 512, 88],
    ],
  },
  "1024x768": {
    one: [
      [330, 520, 166],
      [262, 590, 132],
    ],
    many: [
      [196, 622, 74],
      [240, 588, 80],
      [284, 546, 78],
      [328, 496, 84],
      [374, 444, 78],
    ],
  },
  "780x1688": {
    one: [
      [300, 866, 272],
      [190, 870, 190],
    ],
    many: [
      [74, 850, 112],
      [158, 806, 122],
      [242, 744, 122],
      [326, 690, 124],
      [410, 672, 102],
    ],
  },
};
const VS = "#version 300 es\nin vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }";
const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D plate, keys, inks; uniform ivec3 mul; uniform vec2 size; uniform float t, ease, cell; uniform int hour, front; out vec4 o;
int read(ivec2 q){ ivec3 c = ivec3(texelFetch(plate, clamp(q, ivec2(0), ivec2(size) - 1), 0).rgb * 255. + .5); int k = (c.r * mul.x + c.g * mul.y + c.b * mul.z) & 16383; return int(texelFetch(keys, ivec2(k & 127, k >> 7), 0).r * 255. + .5); }
float grain(vec2 q){ return fract(52.9829189 * fract(dot(q, vec2(.06711056, .00583715)))); }
float puff(vec2 a, vec2 c, vec2 r){ return 1. - smoothstep(.35, 1., length((a - c) / r)); }
void main(){
  ivec2 at = ivec2(gl_FragCoord.x, size.y - gl_FragCoord.y); vec2 u = vec2(at) / size; int c = read(at), kind = c % 5;
  float g = grain(floor(vec2(at) / cell));
  if (front == 1) { o = kind == 3 ? vec4(texelFetch(inks, ivec2(c, hour), 0).rgb, 1.) : vec4(0.); return; }
  int ink = c / 5;
  if (kind == 4) { // wind: a gust crosses the front meadow and bends whole tufts by a dot or two
    float gust = smoothstep(.25, 1., sin(u.x * 7. - t * .9 + sin(u.y * 9. + t * .23) * 1.3)), sway = sin(u.x * 60. + u.y * 34. - t * 2.6);
    int q = read(at - ivec2(int(round(ease * cell * (gust * 1.7 + sway * .8 * (.35 + gust)))), 0)); if (q % 5 == 4) c = q; }
  else if (ink >= ${at.wat0} && ink <= ${at.wat2}) { int q = read(at + ivec2(int(round(ease * 5. * cell * sin(float(at.y) / cell * .8 + t * 1.1))), 0)); if (q / 5 >= ${at.wat0} && q / 5 <= ${at.wat2}) c = q; }
  // two cloud shadows cross the land; their edge is grain, like everything else
  vec2 a = vec2(u.x * size.x / size.y, u.y); float w = size.x / size.y + 1.6, x1 = mod(t * .018 + w * .72, w) - .8, x2 = mod(t * .013 + w * .2, w) - .8;
  float s = max(puff(a, vec2(x1, .56 + u.x * .05), vec2(.42, .1)), puff(a, vec2(x2, .7), vec2(.55, .09))) * ease;
  float row = s * .9 > g ? 4. : 0.;
  if (kind == 2 && hour == 3 && ease > 0.) { float b = fract(float((at.x / 2) * 131 + (at.y / 2) * 71) * .1373); if (sin(t * (.5 + b) + b * 40.) < -.72) { o = vec4(texelFetch(inks, ivec2(c - 2, 3), 0).rgb, 1.); return; } }
  o = vec4(texelFetch(inks, ivec2(c, hour + int(row)), 0).rgb, 1.);
}`;

/** Gives the main thread back between two short pieces of work. */
const rest = (ms = 0) => new Promise((f) => setTimeout(f, ms));

/** A small press: textures in, one triangle out. Returns null where WebGL2 is missing, and the poster simply stays. */
async function press(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
  const pr = gl.createProgram();
  for (const [kind, src] of [
    [gl.VERTEX_SHADER, VS],
    [gl.FRAGMENT_SHADER, FS],
  ]) {
    const s = gl.createShader(kind);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(pr, s);
  }
  gl.bindAttribLocation(pr, 0, "p");
  gl.linkProgram(pr);
  const par = gl.getExtension("KHR_parallel_shader_compile");
  for (let i = 0; par && i < 200 && !gl.getProgramParameter(pr, par.COMPLETION_STATUS_KHR); i++) await rest(10); // let the driver compile beside us
  if (gl.isContextLost() || !gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = Object.fromEntries(
    ["plate", "keys", "inks", "mul", "size", "t", "ease", "cell", "hour", "front"].map((n) => [
      n,
      gl.getUniformLocation(pr, n),
    ]),
  );
  ["plate", "keys", "inks"].forEach((n, i) => {
    gl.uniform1i(u[n], i);
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  });
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  // rows 0-3: the hours; rows 4-7: the same hours under a cloud shadow
  const inks = new Uint8Array(256 * 8 * 4);
  HOURS.forEach((h, i) => {
    const t = table(h);
    inks.set(t, i * 1024);
    for (let c = 0; c < N; c++) {
      const d = code(at[INKS[(c / 5) | 0][5]], 0) * 4;
      inks.set(t.subarray(d, d + 4), (i + 4) * 1024 + c * 4);
    }
  });
  gl.activeTexture(gl.TEXTURE2);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, inks);
  return {
    /** @param {ImageBitmap} plate @param {Hour} hour the hour the poster was printed for */
    load(plate, hour) {
      const t = table(hour),
        keys = new Uint8Array(16384);
      let mul = [1, 1, 1],
        ok = false;
      for (let k = 1; !ok; k++) {
        mul = [((k * 7919) % 16381) | 1, ((k * 104729) % 16369) | 1, ((k * 1299709) % 16363) | 1];
        keys.fill(0);
        const seen = new Set();
        ok = true;
        for (let c = 0; c < N && ok; c++) {
          const i = c * 4,
            h = (t[i] * mul[0] + t[i + 1] * mul[1] + t[i + 2] * mul[2]) & 16383;
          if (seen.has(h)) ok = false;
          seen.add(h);
          keys[h] = c;
        }
      }
      canvas.width = plate.width;
      canvas.height = plate.height;
      gl.viewport(0, 0, plate.width, plate.height);
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 128, 0, gl.RED, gl.UNSIGNED_BYTE, keys);
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, plate);
      gl.uniform3i(u.mul, mul[0], mul[1], mul[2]);
      gl.uniform2f(u.size, plate.width, plate.height);
      gl.uniform1f(u.cell, plate.height > plate.width ? 2 : 1);
    },
    pull(t, ease, hour, front) {
      gl.uniform1f(u.t, t);
      gl.uniform1f(u.ease, ease);
      gl.uniform1i(u.hour, hour);
      gl.uniform1i(u.front, front ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    lost: () => gl.isContextLost(),
    free() {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/* What a prompt grows: a tree in the same grain as the land, whose leaves are the visitor's own words, set in rows so they can be read. */
const RIPE = 32,
  FACE = (font) => `700 24px ${font}`,
  clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const wide = (tag) => document.createElement(tag);
let ruler = null;
const width = (ch, font) => {
  ruler ??= wide("canvas").getContext("2d");
  ruler.font = FACE(font);
  return ruler.measureText(ch).width / 24;
};
function seedTree(text, mode, [x, y, h], salt, wait, font) {
  let s = salt + 1;
  for (const q of text) s = (s * 31 + q.codePointAt(0)) % 2147483647;
  const r = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646,
    plan = mode === "Plan",
    words = text.trim().split(/\s+/).slice(0, 60),
    z = mode === "Swarm" ? 0.145 : h < 180 ? 0.1 : 0.088;
  const crown = [
    [0, -0.73, 0.24],
    [-0.22, -0.58, 0.19],
    [0.23, -0.6, 0.18],
    [-0.14, -0.8, 0.17],
    [0.14, -0.82, 0.16],
    [0.02, -0.5, 0.2],
  ].map(([a, b, q]) => [a + (r() - 0.5) * 0.06, b + (r() - 0.5) * 0.04, q * (0.94 + r() * 0.14)]);
  const inside = (a, b) => Math.max(...crown.map(([p, q, w]) => 1 - Math.hypot(a - p, b - q) / w)),
    leaves = [];
  // small clumps along the rim, so the outline is foliage and not a balloon
  const puffs = [...crown];
  for (const [p, q, w] of crown)
    for (let i = 0; i < 9; i++) {
      const e = r() * 6.283,
        a = p + Math.cos(e) * w * 0.84,
        b = q + Math.sin(e) * w * 0.84;
      if (inside(a, b) < 0.16) puffs.push([a, b, w * (0.2 + r() * 0.16)]);
    }
  if (plan) {
    // a drawing of the tree: the words walk once round the crown
    const cy = -0.67,
      ring = (e) => {
        let d = 0.5;
        while (inside(Math.cos(e) * d, cy + Math.sin(e) * d) < 0 && d > 0.05) d -= 0.006;
        return d;
      },
      line = [...(words.join(" ") + "  ")],
      ends = (n) => {
        let v = n % words.join("").length;
        for (const w of words) {
          v -= [...w].length;
          if (v === 0) return true;
          if (v < 0) return false;
        }
        return false;
      };
    let e = -Math.PI * 1.02,
      d = ring(e);
    for (let i = 0; e < Math.PI * 0.96 && i < 220; i++) {
      const ch = line[i % line.length],
        w = width(ch, font) * z * 1.04,
        a = Math.cos(e) * d,
        b = cy + Math.sin(e) * d;
      const n = e + w / d,
        dn = d * 0.5 + ring(n) * 0.5;
      if (ch !== " ")
        leaves.push({ a, b, z, turn: Math.atan2(cy + Math.sin(n) * dn - b, Math.cos(n) * dn - a), ch, up: 9 });
      e = n;
      d = dn;
    }
    while (leaves.length > words.join("").length && leaves.length % words.join("").length && !ends(leaves.length))
      leaves.pop(); // never stop inside a word
  } else {
    let k = 0;
    for (let b = -0.9; b < -0.36; b += z * 0.9) {
      let l = 9,
        m = -9;
      for (let a = -0.5; a < 0.5; a += 0.01)
        if (inside(a, b) > 0.1) {
          l = Math.min(l, a);
          m = Math.max(m, a);
        }
      const room = m - l,
        row = [];
      let used = 0;
      for (let tries = 0; tries < 12; tries++) {
        const w = words[k % words.length],
          n = [...w].reduce((v, ch) => v + width(ch, font) * z, 0);
        if (used + n > room) {
          if (row.length) break;
          k++;
          continue;
        }
        row.push(w);
        used += n + z * 0.3;
        k++;
      }
      let a = l + (room - used + z * 0.3) / 2;
      for (const w of row) {
        for (const ch of w) {
          leaves.push({ a, b, z, turn: 0, ch, up: 1.5 + (r() < 0.3 ? 1 : 0) });
          a += width(ch, font) * z;
        }
        a += z * 0.3;
      }
    }
  }
  leaves.forEach((l, i) => {
    l.born = 13 + (i / leaves.length) * 14;
  }); // they arrive in reading order, as if typed
  return { x, y, h, puffs: plan ? [] : puffs, leaves, plan, age: -wait };
}
const LEAF = ["med0", "med1", "med2", "med3", "med4", "med5"],
  light = (a, b) => 0.42 + a * 0.74 - (b + 0.66) * 0.6; // the sun stands to its right
function drawTree(g, t, ink, font) {
  const up = clamp(t.age / 8),
    { h } = t;
  if (!up) return;
  const top = -0.6 * up,
    dark = ink(t.plan ? "sky4" : "nite");
  g.save();
  g.translate(t.x, t.y);
  g.scale(h, h);
  g.fillStyle = g.strokeStyle = dark;
  g.lineCap = "round";
  g.beginPath();
  if (t.plan) {
    g.lineWidth = 0.012;
    g.moveTo(-0.04, 0);
    g.quadraticCurveTo(-0.016, -0.16, -0.016, top * 0.62);
    g.moveTo(0.045, 0);
    g.quadraticCurveTo(0.018, -0.16, 0.016, top * 0.62);
    if (up === 1)
      for (const a of [-0.17, 0.18]) {
        g.moveTo(a * 0.09, -0.37);
        g.quadraticCurveTo(a * 0.4, -0.46, a, -0.6);
      }
    g.stroke();
  } else {
    g.moveTo(-0.075, 0.012);
    g.quadraticCurveTo(-0.026, -0.06, -0.022, top);
    g.lineTo(0.02, top);
    g.quadraticCurveTo(0.028, -0.06, 0.085, 0.012);
    g.fill();
  }
  g.restore();
  if (t.puffs.length && t.age > 5) {
    // the crown, dot by dot
    const c = wide("canvas"),
      w = Math.ceil(h * 1.1),
      n = Math.ceil(h * 1.1),
      k = c.getContext("2d");
    c.width = w;
    c.height = n;
    const im = k.createImageData(w, n),
      rgb = LEAF.map((q) => {
        const v = parseInt(ink(q).slice(1), 16);
        return [v >> 16, (v >> 8) & 255, v & 255];
      });
    t.puffs.forEach(([pa, pb, q], i) => {
      const grow = 1 - (1 - clamp((t.age - 5 - (i % 6) * 0.9) / 9)) ** 3,
        R = q * h * grow,
        X = pa * h + w / 2,
        Y = pb * h + n - 1;
      if (R < 1) return;
      for (let y = Math.max(0, Math.ceil(Y - R)); y < Math.min(n, Y + R); y++)
        for (let x = Math.max(0, Math.ceil(X - R)); x < Math.min(w, X + R); x++) {
          const dx = (x - X) / R,
            dy = (y - Y) / R;
          if (dx * dx + dy * dy > 1) continue;
          const a = (x - w / 2) / h,
            b = (y - n + 1) / h,
            v = clamp(light(a, b) + (dx * 0.5 - dy * 0.6) * (i < 6 ? 0.22 : 0.26) - 0.1) * 4,
            f = v % 1,
            gr = (52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1,
            o = (y * w + x) * 4,
            p = rgb[Math.min(5, Math.floor(v) + (clamp((f - 0.5) * 1.8 + 0.5) > gr ? 1 : 0))];
          im.data[o] = p[0];
          im.data[o + 1] = p[1];
          im.data[o + 2] = p[2];
          im.data[o + 3] = 255;
        }
    });
    k.putImageData(im, 0, 0);
    g.imageSmoothingEnabled = false;
    g.drawImage(c, Math.round(t.x - w / 2), Math.round(t.y - n + 1));
  }
  g.save();
  g.translate(t.x, t.y);
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.font = FACE(font);
  for (const l of t.leaves) {
    const k = clamp((t.age - l.born) / 2);
    if (!k) continue;
    const z = (l.z * h * (0.6 + 0.4 * k)) / 24;
    g.save();
    g.translate(l.a * h, l.b * h);
    g.rotate(l.turn);
    g.scale(z, z);
    g.fillStyle = l.up === 9 ? ink("cld3") : ink(LEAF[Math.min(5, Math.round(clamp(light(l.a, l.b)) * 3.6 + l.up))]);
    g.fillText(l.ch, 0, 0);
    g.restore();
  }
  if (!t.plan) {
    g.lineCap = "round";
    g.lineWidth = Math.max(1, h * 0.011);
    for (let i = 0; i < 12; i++) {
      const a = (-0.12 + i * 0.022) * h;
      g.strokeStyle = ink(i % 3 ? "med3" : "med4");
      g.beginPath();
      g.moveTo(a, 0.03 * h);
      g.lineTo(a + (((i * 7) % 5) - 2) * 0.008 * h, (-0.02 - ((i * 3) % 4) * 0.011) * h);
      g.stroke();
    }
  }
  g.restore();
}

/**
 * Brings the printed land inside `container` to life at `hour`. The live print fades in over the still one.
 * @param {HTMLElement} container positioned element that holds the pictures
 * @param {{ printed: Hour, hour: Hour }} options `printed` names the pictures to read: the hour the shown poster was printed for
 * @returns {{ plant(text: string, mode?: Mode): void, destroy(): void }}
 */
export function mountLand(container, { printed, hour }) {
  const pick = (layer) =>
    /** @type {HTMLImageElement} */ (container.querySelector(`img[data-land="${layer}"][data-hour="${printed}"]`));
  const back = pick("back"),
    front = pick("front"),
    now = HOURS.indexOf(hour),
    dead = new AbortController();
  const sheet = (after, css) => {
    const c = document.createElement("canvas");
    c.setAttribute("aria-hidden", "true");
    c.style.cssText =
      "position:absolute;left:0;top:0;width:100%;height:auto;pointer-events:none;opacity:0;transition:opacity .9s ease-out;" +
      css;
    after.insertAdjacentElement("afterend", c);
    return c;
  };
  const cFront = sheet(front.closest("picture"), `z-index:${getComputedStyle(front).zIndex}`),
    cTree = sheet(back.closest("picture"), ""),
    cBack = sheet(back.closest("picture"), "");
  let pr = null,
    src = "",
    shape = null,
    W = 0,
    H = 0;
  let raf = 0,
    last = 0,
    t = 0,
    seen = true,
    slow = false,
    frames = 0,
    spent = 0,
    tGrow = 0,
    gone = false;
  /** @type {{ mode: Mode, slot: number, trees: ReturnType<typeof seedTree>[] }[]} */ let plants = [];
  const ink = (n) => INKS[at[n]][now + 1];

  const print = () => {
    if (!pr.lost()) pr.pull(t, slow ? 0 : Math.min(1, t / 5), now, false);
  };
  const printFront = () => {
    pr.pull(0, 0, now, true);
    cFront.getContext("2d").drawImage(cBack, 0, 0);
  };
  function drawTrees() {
    const g = cTree.getContext("2d"),
      s = cTree.width / W;
    g.setTransform(s, 0, 0, s, 0, 0);
    g.clearRect(0, 0, W, H);
    const font = getComputedStyle(container).fontFamily;
    for (const p of plants) for (const q of p.trees) drawTree(g, q, ink, font);
  }

  function frame(at_) {
    raf = 0;
    if (gone || !seen || document.hidden || slow) return;
    if (!last) {
      last = at_;
      raf = requestAnimationFrame(frame);
      return;
    } // the first beat after a pause only sets the clock
    const dt = at_ - last;
    if (frames < 30) {
      frames++;
      spent += dt;
      if (frames === 30 && spent / 30 > 24) {
        slow = true;
        t = 0;
        print();
        container.dataset.land = "still";
        return;
      }
    } // too slow here: leave one still print
    else if (dt < 80) {
      raf = requestAnimationFrame(frame);
      return;
    } // then about twelve pulls a second, like a hand press
    last = at_;
    t += Math.min(0.1, dt / 1000);
    print();
    raf = requestAnimationFrame(frame);
  }
  const start = () => {
    if (src && !raf && !gone && seen && !document.hidden && !slow) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  };

  async function load() {
    const url = back.currentSrc;
    if (!url || url === src) return;
    try {
      await back.decode();
      const bmp = await createImageBitmap(back, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      if (gone || url !== back.currentSrc) return;
      pr ??= await press(cBack);
      if (!pr || gone) return bmp.close();
      await rest();
      pr.load(bmp, printed);
      W = bmp.width;
      H = bmp.height;
      bmp.close();
      await rest();
      if (gone) return;
    } catch {
      return;
    } // unreadable picture: it is still a good poster
    src = url;
    shape = SHAPES[`${W}x${H}`] ?? SHAPES["1440x900"];
    cFront.width = W;
    cFront.height = H;
    const s = Math.min(2, Math.max(1, (container.clientWidth * devicePixelRatio) / W));
    cTree.width = Math.round(W * s);
    cTree.height = Math.round(H * s);
    plants = [];
    printFront();
    print();
    await rest();
    if (gone) return;
    for (const c of [cBack, cTree, cFront]) c.style.opacity = "1";
    container.dataset.hour = hour;
    container.dataset.land = slow ? "still" : "live";
    start();
    await rest(1000);
    if (!gone) front.style.visibility = "hidden"; // the wind moves only under the text, so two copies of these blades must not both show
  }
  const roots = (text, mode, slot) => {
    const words = text.trim().split(/\s+/),
      spots = mode === "Swarm" ? shape.many : [shape.one[slot % shape.one.length]],
      font = getComputedStyle(container).fontFamily;
    return spots.map((p, i) => {
      const n = words.length,
        from = Math.round((i * n) / 5);
      let to = Math.round(((i + 1) * n) / 5);
      while (to < n && words.slice(from, to).join("").length < 4) to++;
      const own = mode === "Swarm" && n >= 5 ? words.slice(from, to).join(" ") : text;
      return seedTree(own, mode, p, i, i * 3, font);
    });
  };
  function grow() {
    clearInterval(tGrow);
    tGrow = setInterval(() => {
      let busy = false;
      for (const p of plants)
        for (const q of p.trees)
          if (q.age < RIPE) {
            q.age++;
            busy = true;
          }
      if (busy) drawTrees();
      else clearInterval(tGrow);
    }, 80);
  }

  load();
  back.addEventListener("load", load, { signal: dead.signal }); // another screen shape swaps the picture
  document.addEventListener("visibilitychange", start, { signal: dead.signal });
  const watch = new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    start();
  });
  watch.observe(container);
  return {
    plant(text, mode = "Build") {
      if (!text.trim() || !shape || slow) return;
      const slot = plants.length ? plants.at(-1).slot + 1 : 0;
      plants =
        mode === "Swarm"
          ? []
          : plants.filter((p) => p.mode !== "Swarm" && p.slot % shape.one.length !== slot % shape.one.length);
      plants.push({ mode, slot, trees: roots(text, mode, slot) });
      grow();
    },
    destroy() {
      gone = true;
      cancelAnimationFrame(raf);
      clearInterval(tGrow);
      watch.disconnect();
      dead.abort();
      pr?.free();
      for (const c of [cBack, cTree, cFront]) c.remove();
      front.style.visibility = "";
      delete container.dataset.land;
      delete container.dataset.hour;
    },
  };
}
