import { vi } from "vitest";
import { PLACES, type Pixels, type Plot, pack, placeAt } from "../../shared/board";
import type { Message } from "../../shared/order";
import type { Api, Bought, Me } from "../../app/state/api";

/** A browser that can only do what the code under test needs. */
export function fakeBrowser({ still = true } = {}) {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => void kept.set(name, value),
    removeItem: (name: string) => void kept.delete(name),
  });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: still }));
  vi.stubGlobal("document", { visibilityState: "visible" });
  // Frames run one after the other, 16 milliseconds apart
  let frames: ((now: number) => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (frame: (now: number) => void) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void (frames[id - 1] = () => {}));
  return {
    kept,
    runFrames(count: number, from = performance.now()) {
      for (let i = 1; i <= count; i++) {
        const due = frames;
        frames = [];
        for (const frame of due) frame(from + i * 16);
      }
    },
  };
}

export const painted = (...cells: [number, number, number][]): Pixels => Uint32Array.from(cells, ([x, y, color]) => pack(placeAt(x, y), color)) as Pixels;

export const plotOf = (change: Partial<Plot> = {}): Plot => ({
  id: 1,
  title: "",
  link: "",
  x: 0,
  y: 0,
  width: 1,
  height: 1,
  pixels: 1,
  paid: "coins",
  tx: null,
  at: 0,
  ...change,
});

/** A server that says what a test wants it to say. */
export class FakeApi implements Api {
  colors = new Uint8Array(PLACES);
  seq = 0;
  loads = 0;
  plots: Plot[] = [];
  answer: Me = { coins: 100, usdc: true, plots: [], wallets: [], places: "" };
  say: (message: Message) => void = () => {};
  connect: (isThere: boolean) => void = () => {};
  /** Holds the board back until a test lets it go. */
  gate: Promise<void> = Promise.resolve();

  async board() {
    this.loads++;
    const colors = this.colors.slice();
    const { seq } = this;
    await this.gate;
    return { colors, seq };
  }
  newest = async () => this.plots;
  plot = async () => null;
  plotAt = async () => null;
  me = async () => this.answer;
  paint = async (): Promise<Bought> => ({ plot: null, bought: 0, repainted: 0 });
  rename = async () => plotOf();
  addWallet = async () => this.answer;
  live(onMessage: (message: Message) => void, onState: (isThere: boolean) => void) {
    this.say = onMessage;
    this.connect = onState;
    return () => {};
  }
  linkTo = () => "";
}

export const settle = () => new Promise((done) => setTimeout(done, 5));
