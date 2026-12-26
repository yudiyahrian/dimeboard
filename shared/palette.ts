import { FREE } from "./board.ts";

/** Each family goes from light to dark. The colors are numbered from 1, family by family. */
const FAMILIES: [name: string, shades: [string, string, string, string]][] = [
  ["white", ["#ffffff", "#d8dde5", "#a1a9b6", "#6b7484"]],
  ["black", ["#4a515f", "#2e333d", "#1a1d24", "#000000"]],
  ["red", ["#ffa59d", "#f03e3a", "#b01f2c", "#6a1220"]],
  ["orange", ["#ffc48f", "#ff8120", "#c4540f", "#78300d"]],
  ["yellow", ["#fff2ac", "#ffd324", "#d89c00", "#7c5700"]],
  ["green", ["#c5f08e", "#5fc93c", "#2c8a35", "#15502c"]],
  ["teal", ["#9ff0da", "#19c4a7", "#0c8078", "#08484c"]],
  ["sky", ["#ade6ff", "#2db3f6", "#1274c4", "#0b3f78"]],
  ["blue", ["#b4c3ff", "#5169f3", "#3236b8", "#1c1c6c"]],
  ["violet", ["#dcbdff", "#9b56ee", "#6b29b5", "#3b1470"]],
  ["pink", ["#ffc4e4", "#ff60b2", "#c92c81", "#74164a"]],
  ["brown", ["#ffe2c8", "#e8b083", "#a96b42", "#5e371b"]],
];

const SPECIAL: Record<string, [string, string, string, string]> = {
  white: ["White", "Light silver", "Silver", "Gray"],
  black: ["Dark gray", "Charcoal", "Near black", "Black"],
  brown: ["Cream", "Tan", "Brown", "Dark brown"],
};

/** The colors as "#rrggbb". Number 0 is a free pixel and has no color. */
export const PALETTE: string[] = ["", ...FAMILIES.flatMap(([, shades]) => shades)];
export const COLORS = PALETTE.length - 1;
export const SHADES = 4;

export const COLOR_NAMES: string[] = [
  "Free",
  ...FAMILIES.flatMap(([name]) => {
    const plain = name[0].toUpperCase() + name.slice(1);
    return SPECIAL[name] ?? [`Light ${name}`, plain, `Dark ${name}`, `Deep ${name}`];
  }),
];

export const isColor = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) > FREE && (value as number) <= COLORS;

/** Red, green and blue of every color, three numbers each. */
export const RGB = new Uint8Array(PALETTE.length * 3);
PALETTE.forEach((hex, i) => {
  for (let c = 0; c < 3; c++) RGB[i * 3 + c] = hex ? parseInt(hex.slice(1 + c * 2, 3 + c * 2), 16) : 0;
});

const linear = Float32Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Oklab: distances in it are close to the differences that people see. */
export function oklab(r: number, g: number, b: number): [number, number, number] {
  const [lr, lg, lb] = [linear[r], linear[g], linear[b]];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const LAB = PALETTE.map((_, i) => oklab(RGB[i * 3], RGB[i * 3 + 1], RGB[i * 3 + 2]));

/** The number of the color that looks most like this one. */
export function nearestColor(r: number, g: number, b: number): number {
  const [l, a, bb] = oklab(r, g, b);
  let best = 1;
  let least = Infinity;
  for (let i = 1; i <= COLORS; i++) {
    const [pl, pa, pb] = LAB[i];
    const distance = (l - pl) ** 2 + (a - pa) ** 2 + (bb - pb) ** 2;
    if (distance < least) {
      least = distance;
      best = i;
    }
  }
  return best;
}
