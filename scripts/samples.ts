/**
 * Draws the sample board: `npm run samples`. The result is in app/samples and contains all pixels, compressed like the
 * server sends them, and a list of the drawings. The admin page can place it on a new board.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync, gzipSync, inflateSync } from "node:zlib";
import { MOST, placeAt, PLACES, SIZE } from "../shared/board.ts";
import { COLOR_NAMES, nearestColor } from "../shared/palette.ts";
import { write } from "../app/tools/letters.ts";

interface Art {
  title: string;
  link?: string;
  width: number;
  height: number;
  colors: Uint8Array;
}

type Paint = (x: number, y: number) => number;

const NONE = 0;
const c = (name: string) => {
  const color = COLOR_NAMES.indexOf(name);
  if (color < 1) throw new Error(`There is no color "${name}".`);
  return color;
};
const colorsOf = (...names: string[]) => names.map(c);

function art(title: string, width: number, height: number, paint: Paint, link?: string): Art {
  const colors = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) colors[y * width + x] = paint(x, y);
  return { title, link, width, height, colors };
}

/** Random numbers that are the same every time. */
function dice(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
/** Goes through a list of colors and mixes neighbors with a pattern of dots. */
function ramp(colors: number[], t: number, x: number, y: number) {
  const at = Math.max(0, Math.min(0.9999, t)) * (colors.length - 1);
  const isNext = at % 1 > (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
  return colors[Math.floor(at) + (isNext ? 1 : 0)];
}

const { hypot, sin, cos, atan2, PI, abs, floor, sqrt } = Math;

function sunset() {
  const horizon = 62;
  const sky = colorsOf("Deep violet", "Dark violet", "Dark pink", "Pink", "Orange", "Yellow");
  const sun = colorsOf("Light yellow", "Yellow", "Orange", "Red");
  const sea = colorsOf("Dark pink", "Dark violet", "Deep violet", "Deep blue");
  const far = (x: number) => horizon - 9 - 6 * sin(x / 9 + 1) - 3 * sin(x / 3.7);
  const close = (x: number) => horizon - 3 - 9 * abs(sin(x / 23 + 0.4)) - 2 * sin(x / 2.9);
  return art("Sunset", 100, 100, (x, y) => {
    if (y >= horizon) {
      const depth = y - horizon;
      const width = 19 - depth * 0.25 + 3 * sin(y * 2.4);
      if (abs(x - 50 + 2 * sin(y * 1.9)) < width && depth % 3 !== 2) return ramp(sun, depth / 44, x, y);
      return ramp(sea, depth / 38, x, y);
    }
    if (y > close(x)) return c("Deep violet");
    if (y > far(x)) return c("Dark violet");
    const distance = hypot(x - 50, y - 38);
    if (distance < 23 && !(y > 34 && (y - 34) % 6 < (y - 34) / 7)) return ramp(sun, (y - 15) / 46, x, y);
    return ramp(sky, y / horizon, x, y);
  });
}

function clouds() {
  const bands = colorsOf("White", "Light sky", "Sky", "Dark sky", "Deep sky", "Deep blue");
  // Ellipses: a flat bottom with thin ends, and round heads on top
  const shape = [[0, 2, 24, 7], [-27, 5, 13, 3.4], [27, 5, 13, 3.4], [-12, -3, 9, 8], [2, -7, 11, 10], [15, -3, 8, 8]];
  const centers = [[14, 15], [70, 39], [104, 17], [158, 38], [197, 14], [-14, 46]];
  const isInside = (x: number, y: number) => centers.some(([cx, cy]) => shape.some(([dx, dy, w, h]) => ((x - cx - dx) / w) ** 2 + ((y - cy - dy) / h) ** 2 < 1));
  return art("Mega mendung", 200, 50, (x, y) => {
    if (!isInside(x, y)) return c("Dark red");
    // How far it is to the edge of the cloud
    let edge = 14;
    for (let v = -14; v <= 14; v++) for (let u = -14; u <= 14; u++) if (hypot(u, v) < edge && !isInside(x + u, y + v)) edge = hypot(u, v);
    return bands[Math.min(bands.length - 1, floor((edge - 1) / 1.7))];
  });
}

function batik() {
  const tile = 24;
  return art("Batik kawung", 96, 96, (x, y) => {
    const u = ((x + tile / 2) % tile) - tile / 2 + 0.5;
    const v = ((y + tile / 2) % tile) - tile / 2 + 0.5;
    const along = (abs(u) + abs(v)) / sqrt(2);
    const across = (abs(u) - abs(v)) / sqrt(2);
    const petal = ((along - 8.6) / 7.6) ** 2 + (across / 4.7) ** 2;
    if (petal < 1) {
      if (abs(across) < 0.8 && along > 5 && along < 12) return c("Deep orange");
      return petal > 0.62 ? c("Tan") : c("Cream");
    }
    const w = (x % tile) - tile / 2 + 0.5;
    const z = (y % tile) - tile / 2 + 0.5;
    if (abs(w) + abs(z) < 3) return c("Dark yellow");
    if (abs(u) + abs(v) < 1.6) return c("Yellow");
    return petal < 1.35 ? c("Dark brown") : c("Deep orange");
  });
}

function planet() {
  const body = colorsOf("Light yellow", "Yellow", "Orange", "Dark orange", "Deep orange");
  const random = dice(5);
  const stars = new Set(Array.from({ length: 26 }, () => floor(random() * 96) + floor(random() * 66) * 96));
  return art("Planet with a ring", 96, 66, (x, y) => {
    const dx = x - 47.5;
    const dy = y - 32.5;
    const tilt = dy + dx * 0.32;
    const ring = sqrt((dx / 46) ** 2 + (tilt / 11) ** 2);
    const isRing = ring < 1 && ring > 0.66;
    const stripe = c(ring > 0.93 ? "Dark violet" : ring > 0.84 ? "Light violet" : ring > 0.79 ? "Violet" : "Light pink");
    if (isRing && tilt > 0) return stripe;
    const distance = hypot(dx, dy);
    if (distance < 25) {
      const light = (dx * 0.6 + dy * 0.8) / 25;
      return ramp(body, 0.42 + light * 0.45 + 0.13 * sin((dy + dx * 0.32) / 2.6), x, y);
    }
    if (isRing) return stripe;
    return stars.has(x + y * 96) ? c(x % 3 ? "White" : "Light yellow") : NONE;
  });
}

function donut() {
  const random = dice(11);
  const colors = colorsOf("White", "Yellow", "Sky", "Green", "Violet", "Red");
  const crumbs = Array.from({ length: 40 }, () => {
    const angle = random() * 2 * PI;
    const r = 16 + random() * 7.5;
    const turn = random() * PI;
    return { x: 30 + cos(angle) * r, y: 30 + sin(angle) * r, u: cos(turn), v: sin(turn), color: colors[floor(random() * 6)] };
  });
  return art("Donut", 60, 60, (x, y) => {
    const dx = x - 29.5;
    const dy = y - 29.5;
    const r = hypot(dx, dy);
    const angle = atan2(dy, dx);
    if (r > 29.5 || r < 9) return NONE;
    if (r > 28.3 || r < 10.2) return c("Dark brown");
    const outer = 25.2 + 1.6 * sin(angle * 7) + 0.8 * sin(angle * 3 + 1);
    const inner = 13 + 1.1 * sin(angle * 5 + 2);
    if (r < outer && r > inner) {
      for (const crumb of crumbs) {
        const a = (x - crumb.x) * crumb.u + (y - crumb.y) * crumb.v;
        const b = (x - crumb.x) * crumb.v - (y - crumb.y) * crumb.u;
        if (abs(a) < 2 && abs(b) < 0.75) return crumb.color;
      }
      if (r > outer - 1.4 && dy > 0) return c("Dark pink");
      return abs(r - 20) < 1 && angle < -1.9 && angle > -2.7 ? c("White") : ramp(colorsOf("Light pink", "Pink"), 0.5 + (dx + dy) / 50, x, y);
    }
    return ramp(colorsOf("Cream", "Tan", "Brown"), 0.55 + (dx + dy) / 70, x, y);
  });
}

function sunflower() {
  const seeds = Array.from({ length: 300 }, (_, i) => ({ x: cos(i * 2.399963) * 1.32 * sqrt(i), y: sin(i * 2.399963) * 1.32 * sqrt(i) }));
  return art("Sunflower", 88, 88, (x, y) => {
    const dx = x - 43.5;
    const dy = y - 43.5;
    const r = hypot(dx, dy);
    const angle = atan2(dy, dx);
    if (r < 22) {
      let best = 0;
      let least = Infinity;
      seeds.forEach((seed, i) => {
        const d = hypot(dx - seed.x, dy - seed.y);
        if (d < least) [least, best] = [d, i];
      });
      if (least > 0.95) return c("Near black");
      return r > 17 ? c(best % 2 ? "Dark orange" : "Brown") : r > 9 ? c(best % 2 ? "Brown" : "Dark brown") : c(best % 2 ? "Dark green" : "Dark brown");
    }
    const petal = (shift: number) => 25 + 18 * abs(cos(angle * 8 + shift)) ** 0.55;
    if (r < petal(0)) return abs(cos(angle * 8)) > 0.985 && r < 35 ? c("Dark yellow") : r < 27 ? c("Orange") : c("Yellow");
    return r < petal(PI / 2) ? ramp(colorsOf("Dark orange", "Dark yellow"), (r - 22) / 18, x, y) : NONE;
  });
}

function coin() {
  const text = write("10", 1, 7)!;
  const at = (x: number, y: number) => {
    const u = x - Math.round((90 - text.width) / 2);
    const v = y - Math.round((90 - text.height) / 2);
    return u >= 0 && v >= 0 && u < text.width && v < text.height && text.colors[v * text.width + u] === 1;
  };
  return art("One coin, ten pixels", 90, 90, (x, y) => {
    const dx = x - 44.5;
    const dy = y - 44.5;
    const r = hypot(dx, dy);
    const light = -(dx * 0.6 + dy * 0.8) / 45;
    if (r > 44.8) return NONE;
    if (r > 42.5) return floor((atan2(dy, dx) * 60) / PI) % 2 === 0 ? c("Gray") : c("Silver");
    if (r > 38.5) return ramp(colorsOf("Gray", "Silver", "Light silver", "White"), 0.5 + light * 0.8, x, y);
    if (r > 37.3) return light > 0 ? c("Gray") : c("White");
    if (at(x, y)) return c("Dark gray");
    if (at(x - 1, y - 1)) return c("White");
    // Little stars around the edge
    const angle = atan2(dy, dx) + PI / 2;
    const step = PI / 8;
    const near = Math.round(angle / step) * step - PI / 2;
    if (abs(dx - cos(near) * 32) + abs(dy - sin(near) * 32) < 2) return c("Gray");
    return ramp(colorsOf("Silver", "Light silver", "White"), 0.45 + light * 0.55, x, y);
  });
}

function rainbow() {
  const colors = colorsOf("Red", "Orange", "Yellow", "Green", "Sky", "Blue", "Violet");
  const puffs = [[12, 54, 9], [22, 51, 11], [33, 55, 8], [6, 58, 6], [40, 58, 5]];
  return art("Rainbow", 130, 64, (x, y) => {
    for (const side of [x, 129 - x]) {
      let inside = -Infinity;
      for (const [px, py, r] of puffs) inside = Math.max(inside, r - hypot(side - px, y - py));
      if (inside > 0) return y > 59 ? c("Light sky") : inside < 1.4 ? c("Light silver") : c("White");
    }
    const band = floor((62 - hypot(x - 64.5, y - 63)) / 4);
    return y < 58 && band >= 0 && band < 7 ? colors[band] : NONE;
  });
}

function mandelbrot() {
  const colors = colorsOf("Deep blue", "Dark blue", "Blue", "Sky", "Light sky", "White", "Light yellow", "Yellow", "Orange", "Red", "Dark red", "Deep violet");
  return art("Mandelbrot set", 120, 83, (x, y) => {
    const a = -2.15 + (x / 119) * 2.95;
    const b = ((y - 41) / 119) * 2.95;
    let [u, v] = [0, 0];
    for (let i = 0; i < 90; i++) {
      [u, v] = [u * u - v * v + a, 2 * u * v + b];
      if (u * u + v * v > 64) return ramp(colors, ((i + 1 - Math.log2(Math.log2(u * u + v * v) / 2)) * 0.42 - 0.3) / colors.length, x, y);
    }
    return c("Black");
  });
}

function maze() {
  const [wide, tall] = [45, 35];
  const random = dice(77);
  const cells = new Uint8Array((wide * 2 + 1) * (tall * 2 + 1));
  const at = (x: number, y: number) => (y * 2 + 1) * (wide * 2 + 1) + x * 2 + 1;
  const from = new Map<number, number>();
  const trail = [0];
  cells[at(0, 0)] = 1;
  while (trail.length) {
    const here = trail[trail.length - 1];
    const [x, y] = [here % wide, floor(here / wide)];
    const next = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => [x + dx, y + dy])
      .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < wide && ny < tall && !cells[at(nx, ny)]);
    if (!next.length) {
      trail.pop();
      continue;
    }
    const [nx, ny] = next[floor(random() * next.length)];
    cells[at(nx, ny)] = 1;
    cells[(at(nx, ny) + at(x, y)) / 2] = 1;
    from.set(ny * wide + nx, here);
    trail.push(ny * wide + nx);
  }
  let here: number | undefined = wide * tall - 1;
  while (here !== undefined) {
    const before = from.get(here);
    const mark = at(here % wide, floor(here / wide));
    cells[mark] = 2;
    if (before !== undefined) cells[(mark + at(before % wide, floor(before / wide))) / 2] = 2;
    here = before;
  }
  return art("Maze Race", wide * 2 + 1, tall * 2 + 1, (x, y) => [c("Charcoal"), c("White"), c("Red")][cells[y * (wide * 2 + 1) + x]], "https://www.yudiya.my.id/demos/maze-race");
}

const PIECES: Record<string, string> = {
  p: "........ ...##... ..####.. ..####.. ...##... ..####.. .######. ........",
  r: ".#.##.#. .######. ..####.. ..####.. ..####.. ..####.. .######. ........",
  n: "...##... ..####.. .######. .##.###. ....###. ...####. ..#####. ........",
  b: "...##... ..####.. ..##.#.. ..####.. ...##... ..####.. .######. ........",
  q: ".#.##.#. .#.##.#. .######. ..####.. ..####.. ..####.. .######. ........",
  k: "...##... ..####.. ...##... .######. .######. ..####.. .######. ........",
};

function chess() {
  // The end of the shortest trap that beginners fall into
  const rows = ["r.bqkb.r", "pppp.Qpp", "..n..n..", "....p...", "..B.P...", "........", "PPPP.PPP", "RNB.K.NR"];
  return art("Scholar's mate", 86, 86, (x, y) => {
    if (x < 3 || y < 3 || x > 82 || y > 82) return c("Dark brown");
    const [col, row] = [floor((x - 3) / 10), floor((y - 3) / 10)];
    const piece = rows[row][col];
    const at = (dx: number, dy: number) => {
      const [u, v] = [((x - 3) % 10) - 1 + dx, ((y - 3) % 10) - 1 + dy];
      return piece !== "." && u >= 0 && v >= 0 && u < 8 && v < 8 && PIECES[piece.toLowerCase()].split(" ")[v][u] === "#";
    };
    const isWhite = piece !== piece.toLowerCase();
    if (at(0, 0)) return c(isWhite ? "White" : "Near black");
    if (isWhite && (at(1, 0) || at(-1, 0) || at(0, 1) || at(0, -1))) return c("Dark brown");
    return c((col + row) % 2 ? "Brown" : "Cream");
  });
}

function city() {
  const random = dice(3);
  const houses: { from: number; to: number; top: number; color: number; lit: Set<number> }[] = [];
  for (const [color, low, high] of [["Deep blue", 20, 40], ["Charcoal", 10, 30]] as const) {
    for (let x = -4; x < 200; ) {
      const width = 9 + floor(random() * 11);
      const lit = new Set(Array.from({ length: 400 }, (_, i) => i).filter(() => random() < 0.45));
      houses.push({ from: x, to: x + width, top: 50 - low - floor(random() * (high - low)), color: c(color), lit });
      x += width + (random() < 0.4 ? 2 : 0);
    }
  }
  houses.reverse();
  const stars = new Set(Array.from({ length: 60 }, () => floor(random() * 200) + 200 * floor(random() * 30)));
  return art("City at night", 200, 50, (x, y) => {
    for (const { from, to, top, color, lit } of houses) {
      if (x < from || x >= to || y < top) continue;
      const [u, v] = [x - from, y - top];
      const isWindow = u > 0 && u < to - from - 1 && u % 3 !== 0 && v > 1 && v % 4 > 1 && y < 48;
      return isWindow && lit.has(floor(u / 3) * 20 + floor(v / 4)) ? c(color === c("Charcoal") ? "Yellow" : "Dark yellow") : y === top ? c("Dark gray") : color;
    }
    if (hypot(x - 158, y - 11) < 7.5) return hypot(x - 161, y - 9.5) < 6.5 ? c("Deep violet") : c("Light yellow");
    return stars.has(x + 200 * y) ? c("White") : ramp(colorsOf("Near black", "Deep violet", "Dark violet", "Dark pink"), y / 62, x, y);
  });
}

function heart() {
  return art("Love", 49, 45, (x, y) => {
    const u = (x - 24) / 21.3;
    const v = (24 - y) / 19;
    const f = (u * u + v * v - 1) ** 3 - u * u * v ** 3;
    if (f > 0) return NONE;
    if (f > -0.012) return c("Deep red");
    if (hypot(x - 12, y - 11) < 4.5 && x + y < 24) return c("White");
    return ramp(colorsOf("Light red", "Red", "Dark red"), 0.35 + (u - v) * 0.3, x, y);
  });
}

function smiley() {
  return art("Good morning", 64, 64, (x, y) => {
    const dx = x - 31.5;
    const dy = y - 31.5;
    const r = hypot(dx, dy);
    if (r > 31.6) return NONE;
    if (r > 29.4) return c("Black");
    if ((abs(dx) - 10) ** 2 / 9 + (dy + 9) ** 2 / 36 < 1) return c("Black");
    if (r < 21 && dy > 4 && hypot(dx, dy + 5) > 21) return c("Black");
    return hypot(dx + 4, dy + 5) > 28 ? c("Dark yellow") : c("Yellow");
  });
}

function piano() {
  const black = [1, 2, 4, 5, 6];
  return art("Fourteen keys", 113, 36, (x, y) => {
    if (x % 8 === 0 || y === 0 || y === 35) return c("Black");
    const right = Math.round(x / 8);
    if (y < 22 && black.includes(right % 7) && abs(x - right * 8) < 3) return y > 18 ? c("Dark gray") : c("Near black");
    return y > 31 ? c("Light silver") : c("White");
  });
}

function name() {
  const text = write("YUDIYA.MY.ID", 1, 4)!;
  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < text.width && y < text.height && text.colors[y * text.width + x] === 1;
  return art("Yudiya", text.width + 2, text.height + 2, (x, y) => (has(x, y) ? ramp(colorsOf("Light yellow", "Yellow", "Orange"), y / 22, x, y) : has(x - 2, y - 2) ? c("Deep orange") : NONE), "https://www.yudiya.my.id");
}

function gliderGun() {
  const cells = "24,0 22,1 24,1 12,2 13,2 20,2 21,2 34,2 35,2 11,3 15,3 20,3 21,3 34,3 35,3 0,4 1,4 10,4 16,4 20,4 21,4 0,5 1,5 10,5 14,5 16,5 17,5 22,5 24,5 10,6 16,6 24,6 11,7 15,7 12,8 13,8".split(" ");
  return art("Glider gun", 36 * 3, 27, (x, y) => (cells.includes(`${floor(x / 3)},${floor(y / 3)}`) ? c((floor(x / 3) + floor(y / 3)) % 2 ? "Green" : "Light green") : NONE));
}

function triangle() {
  const colors = colorsOf("Light pink", "Pink", "Violet", "Blue", "Sky", "Teal");
  return art("Sierpinski triangle", 127, 64, (x, y) => {
    const k = x - (63 - y);
    return k >= 0 && k % 2 === 0 && k / 2 <= y && (y & (k / 2)) === k / 2 ? ramp(colors, y / 64, x, y) : NONE;
  });
}

function dragon() {
  let turns: number[] = [];
  for (let i = 0; i < 12; i++) turns = [...turns, 1, ...turns.map((turn) => -turn).reverse()];
  const colors = colorsOf("Dark teal", "Teal", "Light teal", "Light yellow", "Yellow", "Orange", "Red");
  const points = [[0, 0]];
  let direction = 0;
  for (const turn of [0, ...turns]) {
    direction = (direction + turn + 4) % 4;
    const [x, y] = points[points.length - 1];
    points.push([x + [1, 0, -1, 0][direction], y + [0, 1, 0, -1][direction]]);
  }
  const left = Math.min(...points.map(([x]) => x));
  const top = Math.min(...points.map(([, y]) => y));
  const wide = Math.max(...points.map(([x]) => x)) - left + 1;
  const tall = Math.max(...points.map(([, y]) => y)) - top + 1;
  const picture = art("Dragon curve", wide, tall, () => NONE);
  points.forEach(([x, y], i) => (picture.colors[(y - top) * wide + x - left] = ramp(colors, i / points.length, x, y)));
  return picture;
}

function computer() {
  const title = write("Hello", c("White"), 1)!;
  const body = write("Hello, world", c("Near black"), 1)!;
  const button = write("OK", c("Near black"), 1)!;
  const letter = ({ width, height, colors }: { width: number; height: number; colors: Uint8Array }, x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height ? colors[y * width + x] : 0;
  return art("Hello, world", 84, 56, (x, y) => {
    if (x === 0 || y === 0) return c("White");
    if (x === 83 || y === 55) return c("Near black");
    if (y > 1 && y < 12 && x > 1 && x < 82) {
      if (x > 72 && x < 81 && y > 2 && y < 11) return x === y + 70 || x === 83 - y ? c("Near black") : c("Light silver");
      return letter(title, x - 5, y - 4) || c("Dark blue");
    }
    if (x > 27 && x < 56 && y > 36 && y < 49) {
      if (x === 28 || y === 37) return c("White");
      if (x === 55 || y === 48) return c("Near black");
      return letter(button, x - 38, y - 40) || c("Light silver");
    }
    return letter(body, x - 18, y - 22) || c("Light silver");
  });
}

function aliens() {
  const random = dice(2024);
  const colors = colorsOf("Green", "Pink", "Sky", "Yellow", "Violet", "Orange", "Teal", "Red");
  const picture = art("Random aliens", 7 * 18 - 4, 3 * 18 - 4, () => NONE);
  for (let i = 0; i < 21; i++) {
    const color = colors[floor(random() * colors.length)];
    const body = Array.from({ length: 7 }, (_, y) => Array.from({ length: 4 }, (_, x) => random() < 0.42 + (x === 3 ? 0.25 : 0) + (y > 1 && y < 5 ? 0.15 : 0)));
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 14; x++) {
        const [u, v] = [floor(x / 2), floor(y / 2)];
        const isEye = v === 2 && (u === 2 || u === 4);
        if (isEye || body[v][Math.min(u, 6 - u)]) picture.colors[(floor(i / 7) * 18 + y) * picture.width + (i % 7) * 18 + x] = isEye ? c("White") : color;
      }
    }
  }
  return picture;
}

function plasma() {
  const colors = colorsOf("Deep violet", "Dark violet", "Violet", "Pink", "Light pink", "Light yellow", "Yellow", "Orange", "Red", "Dark red", "Deep violet");
  return art("Plasma", 80, 80, (x, y) => {
    const wave = sin(x / 9) + sin(y / 7 + 1) + sin((x + y) / 11) + sin(hypot(x - 52, y - 18) / 6);
    return ramp(colors, wave / 8 + 0.5, x, y);
  });
}

function flag() {
  return art("Merah putih", 66, 46, (x, y) => {
    const wave = 2.4 * sin(x / 9);
    const v = y - 3 - wave;
    if (v < 0 || v >= 40) return NONE;
    const isDark = cos(x / 9) < -0.45;
    return v < 20 ? c(isDark ? "Dark red" : "Red") : c(isDark ? "Light silver" : "White");
  });
}

function code() {
  // Made with segno. It leads to https://www.yudiya.my.id.
  const rows = readFileSync(new URL("sprites/code.txt", import.meta.url), "utf8").trim().split("\n");
  const side = rows.length + 4;
  return art("Scan me", side * 2, side * 2, (x, y) => (rows[floor(y / 2) - 2]?.[floor(x / 2) - 2] === "1" ? c("Black") : c("White")), "https://www.yudiya.my.id");
}

/** Reads a picture, just enough of the format for the files in this folder. */
function readPng(name: string) {
  const file = readFileSync(new URL(`sprites/${name}.png`, import.meta.url));
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const channels = file[25] === 6 ? 4 : 3;
  if (file[24] !== 8 || (file[25] !== 6 && file[25] !== 2) || file[28]) throw new Error(`${name} has to be a PNG with 8 bits per color and without a palette.`);
  const parts: Buffer[] = [];
  for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12)
    if (file.toString("latin1", at + 4, at + 8) === "IDAT") parts.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  const data = inflateSync(Buffer.concat(parts));
  const row = width * channels;
  const pixels = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = data[y * (row + 1)];
    for (let i = 0; i < row; i++) {
      const left = i >= channels ? pixels[y * row + i - channels] : 0;
      const up = y ? pixels[(y - 1) * row + i] : 0;
      const corner = y && i >= channels ? pixels[(y - 1) * row + i - channels] : 0;
      const guess = left + up - corner;
      const [a, b, d] = [abs(guess - left), abs(guess - up), abs(guess - corner)];
      const paeth = a <= b && a <= d ? left : b <= d ? up : corner;
      pixels[y * row + i] = data[y * (row + 1) + 1 + i] + [0, left, up, (left + up) >> 1, paeth][filter];
    }
  }
  return { width, height, channels, pixels };
}

/** Cuts a sprite out of a strip and makes its pixels larger. */
function sprite(file: string, index: number, wide: number, title: string, zoom = 1, link?: string): Art {
  const { width, height, channels, pixels } = readPng(file);
  const at = (x: number, y: number) => {
    const i = (y * width + index * wide + x) * channels;
    return channels === 4 && pixels[i + 3] < 128 ? NONE : nearestColor(pixels[i], pixels[i + 1], pixels[i + 2]);
  };
  // Without the empty edges
  let [left, right, top, bottom] = [wide, 0, height, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < wide; x++) if (at(x, y)) [left, right, top, bottom] = [Math.min(left, x), Math.max(right, x), Math.min(top, y), Math.max(bottom, y)];
  return art(title, (right - left + 1) * zoom, (bottom - top + 1) * zoom, (x, y) => at(left + floor(x / zoom), top + floor(y / zoom)), link);
}

const ARCADE = "https://www.yudiya.my.id/arcade";
const PLUSHIES = ["Hedgehog", "Little TV", "All done", "Mailbox", "Toast", "Piggy", "Lucky star", "Clever owl", "Cloudy", "Chat", "Little fighter", "Bright idea", "Purple car", "Zipper", "Spool of thread", "Music fan", "Volcano", "Snail"];
const SNACKS = ["Soda", "Bullseye chips", "Hot fries", "Next coffee", "Fizzy bottle", "TypeScript juice", "JavaScript juice", "Popsicle", "Chocolate", "Cookies", "Energy", "Lollipop"];

/** The large ones have their place. The others look for one nearby. */
const placed: [art: Art, x: number, y: number][] = [
  [sunset(), 330, 300],
  [clouds(), 436, 300],
  [sprite("claw-machine", 0, 72, "Claw machine", 1, `${ARCADE}/claw-machine`), 658, 300],
  [coin(), 436, 356],
  [mandelbrot(), 532, 356],
  [batik(), 330, 406],
  [city(), 434, 452],
  [sprite("vending-machine", 0, 72, "Vending machine", 1, `${ARCADE}/vending-machine`), 658, 408],
  [name(), 468, 508],
  [sunflower(), 236, 330],
  [rainbow(), 332, 508],
  [chess(), 736, 330],
  [maze(), 656, 520],
  [plasma(), 468, 536],
  [planet(), 554, 536],
  [sprite("tic-tac-toe", 0, 72, "Ultimate tic-tac-toe", 1, `${ARCADE}/ultimate-tic-tac-toe`), 254, 424],
  [donut(), 372, 578],
  [smiley(), 736, 424],
  [triangle(), 470, 230],
  [aliens(), 338, 244],
  [piano(), 602, 258],
  [computer(), 282, 578],
  [heart(), 740, 276],
  [code(), 808, 424],
  [dragon(), 520, 622],
  [gliderGun(), 212, 292],
  [flag(), 436, 622],
];

const colors = new Uint8Array(PLACES);
const drawings: { title: string; link?: string; x: number; y: number; width: number; height: number }[] = [];

function isFree(x: number, y: number, { width, height }: Art, gap: number) {
  if (x < gap || y < gap || x + width + gap > SIZE || y + height + gap > SIZE) return false;
  return drawings.every((other) => x >= other.x + other.width + gap || other.x >= x + width + gap || y >= other.y + other.height + gap || other.y >= y + height + gap);
}

function place(picture: Art, x: number, y: number) {
  const { title, link, width, height } = picture;
  const count = picture.colors.reduce((sum, color) => sum + (color ? 1 : 0), 0);
  if (count > MOST) throw new Error(`${title} has ${count} pixels.`);
  if (!isFree(x, y, picture, 0)) throw new Error(`${title} lies on top of something else.`);
  picture.colors.forEach((color, i) => {
    if (color) colors[placeAt(x + (i % width), y + floor(i / width))] = color;
  });
  drawings.push({ title, ...(link && { link }), x, y, width, height });
}

if (process.argv.includes("--sizes")) for (const [{ title, width, height }, x, y] of placed) console.log(`${title}: ${width} × ${height} at ${x}, ${y} to ${x + width}, ${y + height}`);
for (const [picture, x, y] of placed) place(picture, x, y);

const random = dice(42);
const small = [
  ...PLUSHIES.map((title, i) => sprite("plushies", i, 20, title, [2, 1, 1, 3, 1, 2, 1, 2][i % 8])),
  ...SNACKS.map((title, i) => sprite("snacks", i, 16, title, [1, 2, 1, 3, 1, 1, 2, 1][i % 8])),
];
for (const picture of small) {
  // Most are close to the others, and some are out on their own
  const isLoner = random() < 0.22;
  const spread = isLoner ? 460 : 250;
  const near = { x: 510 + (random() - 0.5) * 2 * spread, y: 450 + (random() - 0.5) * 2 * spread };
  let best: { x: number; y: number } | null = null;
  let least = Infinity;
  for (let y = 0; y < SIZE; y += 2) {
    for (let x = 0; x < SIZE; x += 2) {
      const distance = hypot(x + picture.width / 2 - near.x, y + picture.height / 2 - near.y);
      if (distance < least && isFree(x, y, picture, 4)) [least, best] = [distance, { x, y }];
    }
  }
  if (best) place(picture, best.x, best.y);
}

const folder = new URL("../app/samples/", import.meta.url);
mkdirSync(folder, { recursive: true });
const packed = gzipSync(colors, { level: 9 });
if (gunzipSync(packed).length !== PLACES) throw new Error("The file is broken.");
writeFileSync(new URL("pixels.bin", folder), packed);
writeFileSync(new URL("drawings.json", folder), `${JSON.stringify(drawings, null, 1)}\n`);
console.log(`${drawings.length} drawings, ${colors.reduce((sum, color) => sum + (color ? 1 : 0), 0).toLocaleString("en-US")} pixels, ${packed.length.toLocaleString("en-US")} bytes`);
