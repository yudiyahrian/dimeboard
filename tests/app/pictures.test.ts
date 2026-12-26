import { expect, test } from "vitest";
import { FREE } from "../../shared/board";
import { COLOR_NAMES, nearestColor, PALETTE } from "../../shared/palette";
import { missing, write } from "../../app/tools/letters";
import { type Source, toPixels } from "../../app/tools/picture";

const picture = (width: number, height: number, colorAt: (x: number, y: number) => [number, number, number, number]): Source => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(colorAt(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const plain = { blend: false, cutOut: false };
const show = ({ width, colors }: { width: number; colors: Uint8Array }) => (String.fromCharCode(...colors.map((c) => (c ? 35 : 46))).match(new RegExp(`.{${width}}`, "g")) ?? []).join("\n");

test("every color of the palette is its own closest color", () => {
  expect(PALETTE).toHaveLength(49);
  expect(new Set(COLOR_NAMES).size).toBe(COLOR_NAMES.length);
  PALETTE.forEach((hex, color) => {
    if (!color) return;
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    expect(nearestColor(r, g, b)).toBe(color);
  });
});

test("writes letters", () => {
  expect(show(write("Hi ¢", 9, 1)!)).toBe(["#..#.#.....#.", "#..#.#....###", "####.#....#..", "#..#.#....###", "#..#.#.....#."].join("\n"));
  const large = write("é", 9, 3)!;
  expect(large).toMatchObject({ width: 12, height: 15 });
  expect(large.colors.filter(Boolean)).toHaveLength(write("E", 9, 1)!.colors.filter(Boolean).length * 9);
});

test("all letters are complete", () => {
  const all = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcxyz0123456789 .,!?:'\"-+/()&@#$%*=<>_♥¢❤️’“”ÄÖÜñç";
  expect(missing(all)).toEqual([]);
  for (const letter of new Set(all.replace(/[ \ufe0f]/g, ""))) {
    const { width, height, colors } = write(letter, 1, 1)!;
    expect(height).toBe(5);
    expect(colors).toHaveLength(width * 5);
  }
  expect(missing("a 你好 b 🙂 你")).toEqual(["你", "好", "🙂"]);
  expect(write("", 1, 1)).toBeNull();
  expect(write("   ", 1, 1)).toBeNull();
  expect(write("你", 1, 1)).toBeNull();
});

test("a picture keeps its shape and its colors", () => {
  const source = picture(40, 20, (x) => (x < 20 ? [240, 62, 58, 255] : [255, 255, 255, 255]));
  const small = toPixels(source, { width: 10, ...plain });
  expect(small).toMatchObject({ width: 10, height: 5 });
  expect(PALETTE[small.colors[0]]).toBe("#f03e3a");
  expect(PALETTE[small.colors[9]]).toBe("#ffffff");
  expect(toPixels(picture(1000, 1, () => [0, 0, 0, 255]), { width: 10, ...plain })).toMatchObject({ width: 10, height: 1 });
});

test("see-through parts stay free and do not tint what is next to them", () => {
  const source = picture(8, 8, (x) => (x < 4 ? [255, 0, 255, 0] : [255, 255, 255, 255]));
  const { colors } = toPixels(source, { width: 4, ...plain });
  expect([...colors.slice(0, 4)]).toEqual([FREE, FREE, 1, 1]);
  const half = toPixels(picture(9, 1, (x) => (x < 4 ? [0, 0, 0, 0] : [255, 255, 255, 255])), { width: 3, ...plain });
  expect([...half.colors]).toEqual([FREE, 1, 1]);
});

test("cuts out the background but not the same color inside", () => {
  // A black ring on white: outside is background, inside is not
  const ring = picture(9, 9, (x, y) => {
    const distance = Math.max(Math.abs(x - 4), Math.abs(y - 4));
    return distance === 2 ? [0, 0, 0, 255] : [250, 250, 250, 255];
  });
  const { colors } = toPixels(ring, { width: 9, blend: false, cutOut: true });
  expect(colors[0]).toBe(FREE);
  expect(colors[4 * 9 + 4]).not.toBe(FREE);
  expect(colors.filter(Boolean)).toHaveLength(25);
});

test("blending comes closer to a color that the palette does not have", () => {
  const wanted = [150, 120, 90];
  const source = picture(40, 40, () => [wanted[0], wanted[1], wanted[2], 255]);
  const mean = (blend: boolean) => {
    const { colors } = toPixels(source, { width: 40, blend, cutOut: false });
    return [1, 3, 5].map((i) => colors.reduce((sum, c) => sum + parseInt(PALETTE[c].slice(i, i + 2), 16), 0) / colors.length);
  };
  const off = (color: number[]) => Math.hypot(...color.map((value, i) => value - wanted[i]));
  expect(off(mean(true))).toBeLessThan(off(mean(false)) / 2);
});
