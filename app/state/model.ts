import { COINS_A_DAY, colorOf, FREE, PLACES, type Pixels, type Plot, placeOf } from "../../shared/board";
import { type Change, decodePixels, type Message } from "../../shared/order";
import type { Api, Me } from "./api";
import { Emitter } from "./emitter";

/** What the page knows about the board. It follows the server and notices if it has missed something. */
export class BoardModel extends Emitter {
  readonly colors = new Uint8Array(PLACES);
  /** 1 for every pixel that this browser may repaint. */
  readonly mine = new Uint8Array(PLACES);
  free = PLACES;
  people = 1;
  state: "loading" | "live" | "away" = "loading";
  newest: Plot[] = [];
  /** Drawings that were taken down while this page was open. */
  readonly gone = new Set<number>();
  me: Me = { coins: COINS_A_DAY, usdc: false, plots: [], wallets: [], places: "" };
  isLoaded = false;
  /** Fulfilled as soon as the board is there. */
  readonly arrival: Promise<void>;
  private arrive!: () => void;

  /** For whoever draws the board: these pixels are different now, or all of them. */
  onPaint: (pixels: Pixels | null, plot?: Plot) => void = () => {};

  private seq = -1;
  private loading = false;
  private waiting: Change[] = [];

  constructor(readonly api: Api) {
    super();
    this.arrival = new Promise((done) => (this.arrive = done));
  }

  start() {
    void this.refreshMe();
    return this.api.live(
      (message) => this.hear(message),
      (connected) => {
        if (!connected) this.setState("away");
      },
    );
  }

  private setState(state: typeof this.state) {
    if (this.state === state) return;
    this.state = state;
    this.emit();
  }

  private hear(message: Message) {
    if (message.type === "people" || message.type === "hello") {
      this.people = message.people;
      this.emit();
    }
    if (message.type === "hello") {
      if (this.isLoaded && message.seq === this.seq) this.setState("live");
      else void this.load();
    }
    if (message.type === "change") {
      if (this.loading) this.waiting.push(message);
      else if (message.seq === this.seq + 1) this.apply(message);
      else if (message.seq > this.seq) void this.load(); // Something got lost
    }
  }

  private async load() {
    if (this.loading) return;
    this.loading = true;
    for (let attempt = 0; this.loading; attempt++) {
      try {
        const [{ colors, seq }, newest] = await Promise.all([this.api.board(), this.api.newest()]);
        this.colors.set(colors);
        this.seq = seq;
        this.newest = newest;
        this.isLoaded = true;
        this.count();
        this.onPaint(null);
        this.loading = false;
      } catch {
        await new Promise((done) => setTimeout(done, Math.min(1000 * 2 ** attempt, 15_000)));
      }
    }
    // What happened while the board was on its way
    const waiting = this.waiting.filter((change) => change.seq > this.seq);
    this.waiting = [];
    for (const change of waiting) this.apply(change);
    this.state = "live";
    this.emit();
    this.arrive();
  }

  /** Shows what this browser has just bought, without waiting for the news about it. */
  paintNow(pixels: Pixels, plot: Plot | null) {
    for (const pixel of pixels) {
      const place = placeOf(pixel);
      if (this.colors[place] === FREE) this.free--;
      this.colors[place] = colorOf(pixel);
      this.mine[place] = 1;
    }
    if (plot) this.addNewest(plot);
    this.onPaint(pixels);
    this.emit();
  }

  private addNewest(plot: Plot) {
    this.newest = [plot, ...this.newest.filter(({ id }) => id !== plot.id)].sort((a, b) => b.id - a.id).slice(0, 12);
  }

  private count() {
    let free = 0;
    for (const color of this.colors) if (color === FREE) free++;
    this.free = free;
  }

  private apply({ seq, pixels: text, plot, gone }: Change) {
    const pixels = decodePixels(text);
    this.seq = seq;
    for (const pixel of pixels) {
      const place = placeOf(pixel);
      this.free += Number(colorOf(pixel) === FREE) - Number(this.colors[place] === FREE);
      this.colors[place] = colorOf(pixel);
      if (colorOf(pixel) === FREE) this.mine[place] = 0;
    }
    if (gone !== undefined) {
      this.gone.add(gone);
      this.newest = this.newest.filter(({ id }) => id !== gone);
    }
    if (plot) {
      this.gone.delete(plot.id);
      this.addNewest(plot);
    }
    this.onPaint(pixels, plot);
    this.emit();
    // Something has happened to a drawing of this browser
    if (this.me.plots.some(({ id }) => id === (gone ?? plot?.id))) void this.refreshMe();
  }

  async refreshMe() {
    try {
      this.setMe(await this.api.me());
    } catch {
      // The page works without it, and the next purchase brings it again
    }
  }

  setMe(me: Me) {
    this.me = me;
    this.mine.fill(0);
    for (const place of decodePixels(me.places)) this.mine[place] = 1;
    this.emit();
  }

  isMine = (place: number) => this.mine[place] === 1;
}
