import { colorOf, count, dollars, FREE, frame, MOST, pack, type Pixels, PLACES, placeOf, PLAY_MONEY, type Plot, PRICE, sort } from "../../shared/board";
import { type Change, decodePixels, encodePixels, type Message, readLink, readTitle, Refusal } from "../../shared/order";
import { loadSamples } from "../samples";
import { type Api, type Bought, type Me, type Order, Problem } from "./api";
import { recall, remember } from "./storage";

interface Saved {
  play: number;
  /** What the visitor has bought, with the pixels. */
  plots: (Plot & { art: string })[];
}

/** The board without a server: the same rules, play money only, and everything stays in this browser. */
export class DemoApi implements Api {
  readonly isDemo = true;
  private readonly colors = new Uint8Array(PLACES);
  private readonly owner = new Uint32Array(PLACES);
  private readonly plots = new Map<number, Plot>();
  private readonly mine = new Set<number>();
  private play = PLAY_MONEY;
  private seq = 0;
  private listener: (message: Message) => void = () => {};
  private readonly ready = this.load();

  private async load() {
    const start = Date.now();
    const samples = await loadSamples().catch(() => []);
    // As if they had been put there one after another during the last weeks
    samples.forEach((order, i) => this.put(order, "house", start - (samples.length - i) * 9 * 3_600_000));
    try {
      const saved = JSON.parse(recall("demo") ?? "null") as Saved | null;
      if (!saved) return;
      for (const { art, ...plot } of saved.plots) {
        const id = Math.max(plot.id, this.plots.size + 1);
        for (const pixel of decodePixels(art)) {
          // The samples may have changed since then
          if (this.colors[placeOf(pixel)] !== FREE) continue;
          this.colors[placeOf(pixel)] = colorOf(pixel);
          this.owner[placeOf(pixel)] = id;
        }
        this.plots.set(id, { ...plot, id });
        this.mine.add(id);
      }
      this.play = saved.play;
    } catch {
      // Not readable, so the demo starts again
    }
  }

  private save() {
    const plots = [...this.mine].map((id) => ({
      ...this.plots.get(id)!,
      art: encodePixels(this.placesOf(id).map((place) => pack(place, this.colors[place]))),
    }));
    remember("demo", JSON.stringify({ play: this.play, plots } satisfies Saved));
  }

  private placesOf(id: number) {
    const places: number[] = [];
    this.owner.forEach((other, place) => other === id && places.push(place));
    return places;
  }

  private put({ pixels, title, link }: Order, paid: Plot["paid"], at: number): Plot {
    const fresh = [...pixels].filter((pixel) => this.colors[placeOf(pixel)] === FREE).map(placeOf);
    const plot: Plot = { id: this.plots.size + 1, title, link, ...frame(fresh), pixels: fresh.length, paid, tx: null, at };
    for (const place of fresh) this.owner[place] = plot.id;
    for (const pixel of pixels) this.colors[placeOf(pixel)] = colorOf(pixel);
    this.plots.set(plot.id, plot);
    return plot;
  }

  private announce(pixels: Pixels, more: Partial<Change> = {}) {
    this.listener({ type: "change", seq: ++this.seq, pixels: encodePixels(pixels), ...more });
  }

  async board() {
    await this.ready;
    return { colors: this.colors.slice(), seq: this.seq };
  }

  async newest() {
    await this.ready;
    return [...this.plots.values()].sort((a, b) => b.id - a.id).slice(0, 12);
  }

  plot = async (id: number) => {
    await this.ready;
    return this.plots.get(id) ?? null;
  };

  plotAt = (place: number) => this.plot(this.owner[place]);

  async me(): Promise<Me> {
    await this.ready;
    const plots = [...this.mine].map((id) => ({ ...this.plots.get(id)!, covered: false })).reverse();
    return { play: this.play, usdc: false, plots, wallets: [], places: encodePixels(plots.flatMap(({ id }) => this.placesOf(id))) };
  }

  async paint(order: Order): Promise<Bought> {
    await this.ready;
    const { fresh, mine, taken } = sort(order.pixels, this.colors, (place) => this.mine.has(this.owner[place]));
    if (taken.length) throw new Problem("taken", `${count(taken.length, "pixel")} already sold.`, taken);
    if (order.pixels.length > MOST) throw new Problem("bad_order", `One order can have ${MOST} pixels at most.`);
    const price = fresh * PRICE;
    if (price > this.play) throw new Problem("no_play_money", `This costs ${dollars(price)}, and you have ${dollars(this.play)} of play money left.`);
    const { title, link } = this.check(order.title, order.link);
    // The same moment of waiting as with a server
    await new Promise((done) => setTimeout(done, 350));
    if (!fresh) {
      for (const pixel of order.pixels) this.colors[placeOf(pixel)] = colorOf(pixel);
      this.save();
      this.announce(order.pixels);
      return { plot: null, bought: 0, repainted: mine };
    }
    this.play -= price;
    const plot = this.put({ ...order, title, link }, "play", Date.now());
    this.mine.add(plot.id);
    this.save();
    this.announce(order.pixels, { plot });
    return { plot, bought: fresh, repainted: mine, play: this.play };
  }

  private check(title: string, link: string) {
    try {
      return { title: readTitle(title), link: readLink(link) };
    } catch (error) {
      throw error instanceof Refusal ? new Problem(error.code, error.message) : error;
    }
  }

  async rename(id: number, newTitle: string, newLink: string) {
    const { title, link } = this.check(newTitle, newLink);
    const plot = { ...this.plots.get(id)!, title, link };
    this.plots.set(id, plot);
    this.save();
    this.announce(new Uint32Array(0), { plot });
    return plot;
  }

  addWallet(): Promise<Me> {
    return this.me();
  }

  live(onMessage: (message: Message) => void) {
    this.listener = onMessage;
    void this.ready.then(() => onMessage({ type: "hello", seq: this.seq, people: 1 }));
    return () => {
      this.listener = () => {};
    };
  }

  linkTo = () => location.href;
}
