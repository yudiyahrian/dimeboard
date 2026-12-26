import { beforeEach, expect, test, vi } from "vitest";
import { coinsFor } from "../../shared/board";
import { Purse } from "../../app/state/purse";
import { fakeBrowser } from "./helpers";

const KEY = "yudiya-arcade";
let kept: Map<string, string>;
let tell: Record<string, () => void>;

beforeEach(() => {
  ({ kept } = fakeBrowser());
  tell = {};
  vi.stubGlobal("addEventListener", (name: string, listener: () => void) => (tell[name] = listener));
});

test("ten pixels cost a coin, and there is no change", () => {
  expect([0, 1, 10, 11, 100, 10_000].map(coinsFor)).toEqual([0, 1, 1, 2, 10, 1_000]);
});

test("spends the coins that the arcade has stored, and leaves the prizes alone", () => {
  kept.set(KEY, JSON.stringify({ coins: 12, plushies: ["quilla"], snacks: [], sound: true }));
  const purse = new Purse();
  expect(purse.coins).toBe(12);
  purse.take(5);
  expect(purse.coins).toBe(7);
  expect(JSON.parse(kept.get(KEY)!)).toEqual({ coins: 7, plushies: ["quilla"], snacks: [], sound: true });
});

test("starts with three coins, like the arcade", () => {
  const purse = new Purse();
  expect(purse.coins).toBe(3);
  expect(kept.has(KEY)).toBe(false);
  purse.take(2);
  expect(JSON.parse(kept.get(KEY)!)).toEqual({ coins: 1 });
});

test("notices coins that are won in another tab, or before somebody comes back", () => {
  const purse = new Purse();
  const heard = vi.fn();
  purse.subscribe(heard);
  for (const [event, coins] of [["storage", 6], ["pageshow", 9]] as const) {
    kept.set(KEY, JSON.stringify({ coins }));
    tell[event]();
    expect(purse.coins).toBe(coins);
  }
  expect(heard).toHaveBeenCalledTimes(2);
  // Spent in the other tab in the meantime, before this one has heard about it
  kept.set(KEY, JSON.stringify({ coins: 4 }));
  purse.take(3);
  expect(purse.coins).toBe(1);
});

test("works with damaged or forbidden storage", () => {
  for (const damaged of ["", "{", "null", "5", '{"coins":-1}', '{"coins":2.5}', '{"coins":"9"}']) {
    kept.set(KEY, damaged);
    expect(new Purse().coins, damaged).toBe(3);
  }
  const no = () => {
    throw new Error("The operation is insecure.");
  };
  vi.stubGlobal("localStorage", { getItem: no, setItem: no });
  const purse = new Purse();
  purse.take(1);
  expect(purse.coins).toBe(2);
});
