import { beforeEach, expect, test } from "vitest";
import { colorOf, FREE, MOST, pack, placeAt, placeOf, type Pixels } from "../../shared/board";
import { decodePixels, type Message, readOrder } from "../../shared/order";
import { DemoApi } from "../../app/state/demo";
import { loadSamples } from "../../app/samples";
import { fakeBrowser, painted } from "./helpers";

let demo: DemoApi;
let heard: Message[];

beforeEach(() => {
  fakeBrowser();
  demo = new DemoApi();
  heard = [];
  demo.live((message) => heard.push(message));
});

const order = (pixels: Pixels, title = "", link = "") => ({ pixels, title, link });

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

test("buys, repaints and remembers, with the same rules as the server", async () => {
  const { plot, play } = await demo.paint(order(painted([3, 3, 5], [4, 3, 6]), "  My   corner ", "yudiya.my.id"));
  expect(plot).toMatchObject({ title: "My corner", link: "https://yudiya.my.id/", x: 3, y: 3, width: 2, height: 1, pixels: 2, paid: "play" });
  expect(play).toBe(4_980);
  expect(heard.at(-1)).toMatchObject({ type: "change", plot: { id: plot!.id } });

  // One new pixel and one that is repainted
  expect(await demo.paint(order(painted([4, 3, 9], [5, 3, 9])))).toMatchObject({ bought: 1, repainted: 1, play: 4_970 });
  expect(await demo.paint(order(painted([3, 3, 1])))).toEqual({ plot: null, bought: 0, repainted: 1 });
  await demo.rename(plot!.id, "Renamed", "");

  const later = new DemoApi();
  const me = await later.me();
  expect(me).toMatchObject({ play: 4_970, usdc: false });
  expect(me.plots.map(({ title, pixels }) => [title, pixels])).toEqual([["", 1], ["Renamed", 2]]);
  expect([...decodePixels(me.places)].sort()).toEqual([placeAt(3, 3), placeAt(4, 3), placeAt(5, 3)]);
  const { colors } = await later.board();
  expect([3, 4, 5].map((x) => colors[placeAt(x, 3)])).toEqual([1, 9, 9]);
  expect((await later.plotAt(placeAt(5, 3)))?.id).toBe(me.plots[0].id);
});

test("refuses what the server would refuse", async () => {
  const { colors } = await demo.board();
  const sold = colors.findIndex((color) => color !== FREE);
  await expect(demo.paint(order(Uint32Array.from([pack(sold, 2)]) as Pixels))).rejects.toMatchObject({ code: "taken", places: [sold] });
  const free = [...colors.keys()].filter((place) => colors[place] === FREE);
  const many = (n: number) => Uint32Array.from(free.slice(0, n), (place) => pack(place, 2)) as Pixels;
  await expect(demo.paint(order(many(501)))).rejects.toMatchObject({ code: "no_play_money", message: "This costs $50.10, and you have $50.00 of play money left." });
  await expect(demo.paint(order(many(MOST + 1)))).rejects.toMatchObject({ code: "bad_order" });
  await expect(demo.paint(order(many(1), "", "javascript:alert(1)"))).rejects.toThrow("A link has to start with https://.");
  expect(await demo.paint(order(many(500)))).toMatchObject({ bought: 500, play: 0 });
});
