import { expect, test } from "vitest";
import { colorOf, placeOf } from "../../shared/board";
import { readOrder } from "../../shared/order";
import { loadSamples } from "../../app/samples";

test("the samples follow the rules of the board and do not cover each other", async () => {
  const samples = await loadSamples();
  expect(samples.length).toBeGreaterThan(40);
  const seen = new Set<number>();
  for (const { pixels, title, link } of samples) {
    const cells = Array.from(pixels, (pixel) => [placeOf(pixel) % 1000, Math.floor(placeOf(pixel) / 1000), colorOf(pixel)]);
    expect(() => readOrder({ pixels: cells, title, link })).not.toThrow();
    expect(title).not.toBe("");
    for (const pixel of pixels) {
      expect(seen.has(placeOf(pixel))).toBe(false);
      seen.add(placeOf(pixel));
    }
  }
});
