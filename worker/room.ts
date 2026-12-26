import { DurableObject } from "cloudflare:workers";
import {
  coinsFor, COINS_A_DAY, colorOf, count, COVERED, FREE, frame, HOME, pack, type Paid, type Pixels, placeAt, placeOf, type Plot, SIZE, sort,
} from "../shared/board";
import { type Change, encodePixels, type Message, type Order, readLink, readOrder, readTitle, Refusal } from "../shared/order";
import type { Env } from "./env";
import { Limits, networkOf } from "./limits";
import { png } from "./png";
import { ANYWHERE } from "./sharing";
import { Store, type StoredPlot } from "./store";

/**
 * Coins lie in the browser of a visitor, where a programmer can make up as many as they like. So one person can only spend
 * some of them on a day, and all people of one network together can spend this many.
 */
const COINS_PER_NETWORK = 300;
const LONGEST_BODY = 400_000;
/** A shorter admin key could be guessed. */
const SHORTEST_ADMIN_KEY = 16;

/** Who is asking: a browser with its own secret key, or nobody in particular. */
interface Visitor {
  /** The scrambled key. The key itself is never stored. */
  owner: string | null;
  isAdmin: boolean;
}

/**
 * The one room in which the whole board lives. All requests come here, one after another, so two people can never buy
 * the same pixel. Only while a request waits for something, others get their turn. That is why nothing is awaited between
 * checking pixels and changing them.
 */
export class BoardRoom extends DurableObject<Env> {
  private readonly store: Store;
  private readonly colors: Uint8Array;
  private readonly plots: Uint32Array;
  private readonly covered: Set<number>;
  private seq: number;
  private readonly limits = new Limits();
  /** The board as data and as a picture, until it changes. */
  private snapshot: Promise<ArrayBuffer> | null = null;
  private poster: Promise<ArrayBuffer> | null = null;
  private counting: ReturnType<typeof setTimeout> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
    ({ colors: this.colors, plots: this.plots } = this.store.loadBoard());
    this.covered = new Set(this.store.coveredPlots());
    this.seq = Number(this.store.fact("seq") ?? 0);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    try {
      this.limits.take("request", networkOf(request), 1_200);
      return await this.route(request);
    } catch (error) {
      if (!(error instanceof Refusal)) {
        console.error(error);
        return answer({ error: "broken", message: "Something went wrong on the server. Try again in a moment." }, 500);
      }
      return answer({ error: error.code, message: error.message, ...error.extra }, error.status);
    }
  }

  private route(request: Request): Response | Promise<Response> {
    const pathname = new URL(request.url).pathname.slice(HOME.length);
    const [, id] = /\/(\d{1,9})(?:\.png)?$/.exec(pathname) ?? [];
    switch (`${request.method} ${pathname.replace(/\/\d{1,9}(?=\.png$|$)/, "/:id")}`) {
      case "GET /api/live":
        return this.join(request);
      case "GET /api/board":
        return this.sendBoard();
      case "GET /api/me":
        return this.me(request);
      case "GET /api/plots":
        return answer({ plots: this.store.newestPlots(12).map(open) });
      case "GET /api/plots/:id":
        return answer({ plot: this.plot(Number(id)) });
      case "PATCH /api/plots/:id":
        return this.rename(request, Number(id));
      case "GET /api/at/:id":
        return answer({ plot: this.plotAt(Number(id)) });
      case "POST /api/paint":
        return this.paint(request);
      case "GET /api/admin":
        return this.adminList(request);
      case "POST /api/admin/:id":
        return this.adminChange(request, Number(id));
      case "GET /board.png":
        return picture((this.poster ??= png(SIZE, SIZE, this.view())));
      case "GET /p/:id.png":
        this.limits.take("picture", networkOf(request), 60);
        return picture(this.preview(Number(id)));
      default:
        throw new Refusal(404, "unknown", "There is nothing here.");
    }
  }

  // Looking

  private sold() {
    let sold = 0;
    for (const color of this.colors) if (color !== FREE) sold++;
    return sold;
  }

  /** The colors as everybody may see them. */
  private view(): Uint8Array {
    if (!this.covered.size) return this.colors;
    return this.colors.map((color, place) => (this.covered.has(this.plots[place]) ? COVERED : color));
  }

  private async sendBoard(): Promise<Response> {
    const seq = this.seq;
    this.snapshot ??= new Response(new Blob([this.view()]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
    return new Response(await this.snapshot, {
      headers: { ...ANYWHERE, "Content-Type": "application/octet-stream", "Cache-Control": "no-store", "X-Board-Seq": String(seq) },
    });
  }

  /** For the page of a drawing, see index.ts. */
  look(id: number): Plot | null {
    return this.plot(id);
  }

  private plot(id: number): Plot | null {
    const plot = this.store.plot(id);
    return plot && !plot.covered ? open(plot) : null;
  }

  private plotAt(place: number): Plot | null {
    return this.plots[place] ? this.plot(this.plots[place]) : null;
  }

  /** The drawing in the middle of a picture that is the right size for a link preview. */
  private preview(id: number): Promise<ArrayBuffer> {
    const plot = this.plot(id);
    if (!plot) throw new Refusal(404, "unknown", "This drawing is not on the board.");
    const [width, height] = [1200, 630];
    const zoom = Math.max(1, Math.floor(Math.min(width / (plot.width + 6), height / (plot.height + 6))));
    const left = plot.x + plot.width / 2 - width / zoom / 2;
    const top = plot.y + plot.height / 2 - height / zoom / 2;
    const view = this.view();
    const colors = new Uint8Array(width * height);
    for (let v = 0; v < height; v++) {
      const y = Math.floor(top + v / zoom);
      if (y < 0 || y >= SIZE) continue;
      for (let u = 0; u < width; u++) {
        const x = Math.floor(left + u / zoom);
        if (x >= 0 && x < SIZE) colors[v * width + u] = view[placeAt(x, y)];
      }
    }
    return png(width, height, colors);
  }

  // Everybody who is looking right now

  private join(request: Request): Response {
    if (request.headers.get("Upgrade") !== "websocket") throw new Refusal(426, "websocket", "This address is for WebSockets.");
    this.limits.take("join", networkOf(request), 60);
    const { 0: theirs, 1: ours } = new WebSocketPair();
    this.ctx.acceptWebSocket(ours);
    ours.send(JSON.stringify({ type: "hello", seq: this.seq, people: this.ctx.getWebSockets().length } satisfies Message));
    this.recount();
    return new Response(null, { status: 101, webSocket: theirs });
  }

  /** Visitors only listen. */
  webSocketMessage() {}

  webSocketClose(socket: WebSocket, code: number) {
    try {
      socket.close(code);
    } catch {
      // The other side has not said goodbye properly
    }
    this.recount();
  }

  webSocketError() {
    this.recount();
  }

  /** Tells everybody how many people there are. If many come and go at once, that is still only one message. */
  private recount() {
    this.counting ??= setTimeout(() => {
      this.counting = undefined;
      this.tell({ type: "people", people: this.ctx.getWebSockets().length });
    }, 400);
  }

  private tell(message: Message) {
    const text = JSON.stringify(message);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(text);
      } catch {
        // This one has just left
      }
    }
  }

  // Who is asking

  private async who(request: Request): Promise<Visitor> {
    const key = /^Bearer ([\w-]{43})$/.exec(request.headers.get("Authorization") ?? "")?.[1];
    return { owner: key ? await scramble(key) : null, isAdmin: await this.isAdmin(request) };
  }

  private async isAdmin(request: Request): Promise<boolean> {
    const key = request.headers.get("X-Admin-Key");
    if (!key || !this.adminKey) return false;
    const network = networkOf(request);
    this.limits.check("wrong admin key", network, 10);
    // Comparing scrambled keys tells nothing about how much of a guess was right
    if ((await scramble(key)) === (await scramble(this.adminKey))) return true;
    this.limits.add("wrong admin key", network);
    return false;
  }

  private get adminKey(): string | null {
    const { ADMIN_KEY } = this.env;
    if (!ADMIN_KEY || ADMIN_KEY.length >= SHORTEST_ADMIN_KEY) return ADMIN_KEY || null;
    console.error(`ADMIN_KEY needs ${SHORTEST_ADMIN_KEY} characters or more, so there is no admin page.`);
    return null;
  }

  private async me(request: Request): Promise<Response> {
    const { owner } = await this.who(request);
    const plots = owner ? this.store.plotsOf(owner) : [];
    return answer({
      coins: this.coinsLeft(owner),
      plots: plots.map((plot) => ({ ...open(plot), covered: plot.covered })),
      places: encodePixels(this.placesOf(plots)),
    });
  }

  /** How many coins somebody can still spend today. */
  private coinsLeft(owner: string | null): number {
    return COINS_A_DAY - (owner ? this.store.coinsSpent(owner, today()) : 0);
  }

  /** The places of some drawings. This walks over the board once, however many there are and however far they reach. */
  private placesOf(plots: StoredPlot[]): number[] {
    const places: number[] = [];
    const ids = new Set(plots.map(({ id }) => id));
    const top = plots.reduce((top, { y }) => Math.min(top, y), SIZE);
    const bottom = plots.reduce((bottom, { y, height }) => Math.max(bottom, y + height), 0);
    for (let place = top * SIZE; place < bottom * SIZE; place++) if (this.plots[place] && ids.has(this.plots[place])) places.push(place);
    return places;
  }

  /** Whether a visitor may repaint a place. */
  private ownership({ owner }: Visitor): (place: number) => boolean {
    if (!owner) return () => false;
    const known = new Map<number, boolean>();
    return (place) => {
      const id = this.plots[place];
      let mine = known.get(id);
      if (mine === undefined) {
        mine = this.store.plot(id)?.owner === owner;
        if (mine && this.covered.has(id))
          throw new Refusal(403, "covered", "The owner of this site has covered one of these drawings, so it cannot be repainted.");
        known.set(id, mine);
      }
      return mine;
    };
  }

  // Painting and buying

  private async paint(request: Request): Promise<Response> {
    const visitor = await this.who(request);
    if (!visitor.isAdmin) this.limits.take("paint", networkOf(request), 40);
    const body = (await readBody(request)) as { house?: unknown };
    const order = readOrder(body);
    const network = await this.hideNetwork(request);
    // From here on nothing is awaited until the pixels are sold

    const { fresh, mine, taken } = sort(order.pixels, this.colors, this.ownership(visitor));
    if (taken.length)
      throw new Refusal(409, "taken", `${count(taken.length, "pixel")} of this drawing already ${taken.length === 1 ? "belongs" : "belong"} to somebody else.`, {
        places: taken,
      });

    if (fresh === 0) {
      this.apply(order.pixels, () => ({}));
      return answer({ plot: null, bought: 0, repainted: mine });
    }

    const { owner, isAdmin } = visitor;
    if (body.house === true) {
      if (!isAdmin) throw new Refusal(403, "not_admin", "Only the owner of this site can do this.");
      return answer({ plot: this.sell(order, "house", owner), bought: fresh, repainted: mine });
    }

    if (!owner) throw new Refusal(401, "no_key", "Buying needs a key: send a secret of 43 letters as Authorization: Bearer.");
    const coins = coinsFor(fresh);
    const left = this.coinsLeft(owner);
    if (coins > left)
      throw new Refusal(429, "enough_today", `One person can spend ${COINS_A_DAY} coins a day, and you have ${left} left for today.`, { coins: left });
    if (coins > COINS_PER_NETWORK - this.store.coinsSpent(network, today()))
      throw new Refusal(429, "enough_today", "Many coins have been spent from your network today. Come back tomorrow.");
    const plot = this.sell(order, "coins", owner, () => {
      for (const who of [owner, network]) this.store.spendCoins(who, today(), coins);
    });
    return answer({ plot, bought: fresh, repainted: mine, coins: left - coins });
  }

  /** Paints everything, and makes a drawing out of the pixels that were free. */
  private sell({ pixels, title, link }: Order, paid: Paid, owner: string | null, also?: () => void): Plot {
    const fresh = [...pixels].map(placeOf).filter((place) => this.colors[place] === FREE);
    const plot = { owner, title, link, ...frame(fresh), pixels: fresh.length, paid, at: Date.now() };
    let id = 0;
    this.apply(pixels, () => {
      id = this.store.addPlot(plot);
      for (const place of fresh) this.plots[place] = id;
      also?.();
      return { plot: open({ ...plot, id }) };
    });
    return open({ ...plot, id });
  }

  /** Changes the board in memory and on disk. If the disk refuses, nothing has happened. */
  private apply(pixels: Pixels, more: () => Pick<Change, "plot" | "gone">) {
    const places = [...pixels].map(placeOf);
    const before = places.map((place) => [this.colors[place], this.plots[place]]);
    let change: Pick<Change, "plot" | "gone"> = {};
    try {
      this.store.together(() => {
        for (const pixel of pixels) this.colors[placeOf(pixel)] = colorOf(pixel);
        change = more();
        this.store.saveTiles(places, this.colors, this.plots);
        this.store.setFact("seq", this.seq + 1);
      });
    } catch (error) {
      places.forEach((place, i) => ([this.colors[place], this.plots[place]] = before[i]));
      throw error;
    }
    this.announce(pixels, change);
  }

  private announce(pixels: Pixels, change: Pick<Change, "plot" | "gone">) {
    this.seq++;
    this.snapshot = this.poster = null;
    const seen = pixels.map((pixel) => (this.covered.has(this.plots[placeOf(pixel)]) ? pack(placeOf(pixel), COVERED) : pixel));
    this.tell({ type: "change", seq: this.seq, pixels: encodePixels(seen), ...change });
  }

  /** Nobody can find out from the stored text which network it stands for. */
  private async hideNetwork(request: Request): Promise<string> {
    let salt = this.store.fact("salt") as string | undefined;
    if (!salt) this.store.setFact("salt", (salt = crypto.randomUUID()));
    return scramble(`${salt} ${networkOf(request)}`);
  }

  // Titles and links

  private async rename(request: Request, id: number): Promise<Response> {
    this.limits.take("rename", networkOf(request), 20);
    const body = (await readBody(request)) as Record<string, unknown>;
    const title = readTitle(body.title);
    const link = readLink(body.link);
    const { owner } = await this.who(request);
    const plot = this.store.plot(id);
    if (!owner || plot?.owner !== owner) throw new Refusal(403, "not_yours", "This drawing belongs to somebody else.");
    this.apply(new Uint32Array(), () => {
      this.store.rename(id, title, link);
      return plot.covered ? {} : { plot: open({ ...plot, title, link }) };
    });
    return answer({ plot: open({ ...plot, title, link }) });
  }

  // The owner of the site

  private async admin(request: Request) {
    if (!this.adminKey) throw new Refusal(404, "no_admin", `There is no admin page yet. Set ADMIN_KEY to a secret of ${SHORTEST_ADMIN_KEY} characters or more.`);
    if (!(await this.isAdmin(request))) throw new Refusal(403, "not_admin", "This is not the admin key.");
  }

  private async adminList(request: Request): Promise<Response> {
    await this.admin(request);
    const before = Number(new URL(request.url).searchParams.get("before") ?? Number.MAX_SAFE_INTEGER);
    const plots = this.store.plotsBefore(before, 30).map((plot) => ({ ...open(plot), covered: plot.covered, art: this.art(plot) }));
    return answer({ plots, sold: this.sold() });
  }

  /** The pixels of one drawing, also when it is covered. */
  private art(plot: StoredPlot): string {
    return encodePixels(this.placesOf([plot]).map((place) => pack(place, this.colors[place])));
  }

  private async adminChange(request: Request, id: number): Promise<Response> {
    const { action } = (await readBody(request)) as Record<string, unknown>;
    await this.admin(request);
    const plot = this.store.plot(id);
    if (!plot) throw new Refusal(404, "unknown", "This drawing is not on the board.");
    const places = this.placesOf([plot]);
    if (action === "remove") {
      this.apply(Uint32Array.from(places, (place) => pack(place, FREE)), () => {
        for (const place of places) this.plots[place] = 0;
        this.store.removePlot(id);
        return { gone: id };
      });
      this.covered.delete(id);
    } else if (action === "cover" || action === "show") {
      const cover = action === "cover";
      this.store.together(() => {
        this.store.cover(id, cover);
        this.store.setFact("seq", this.seq + 1);
      });
      this.covered[cover ? "add" : "delete"](id);
      this.announce(Uint32Array.from(places, (place) => pack(place, this.colors[place])), cover ? { gone: id } : { plot: open(plot) });
    } else throw new Refusal(400, "bad_action", 'An action is "cover", "show" or "remove".');
    return answer({ done: true });
  }
}

const today = () => Math.floor(Date.now() / 86_400_000);

/** What everybody may know about a drawing. Who owns it is not part of that. */
function open({ id, title, link, x, y, width, height, pixels, paid, at }: Plot): Plot {
  return { id, title, link, x, y, width, height, pixels, paid, at };
}

function answer(data: object, status = 200): Response {
  return Response.json(data, { status, headers: { ...ANYWHERE, "Cache-Control": "no-store" } });
}

async function picture(data: Promise<ArrayBuffer>): Promise<Response> {
  return new Response(await data, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=60" } });
}

async function scramble(text: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Reads the JSON of a request, but stops early if somebody sends too much. */
async function readBody(request: Request): Promise<unknown> {
  const tooLong = new Refusal(413, "too_long", "This request is too long.");
  if (Number(request.headers.get("Content-Length") ?? 0) > LONGEST_BODY) throw tooLong;
  const decoder = new TextDecoder();
  let text = "";
  let length = 0;
  for await (const part of request.body ?? []) {
    length += (part as Uint8Array).length;
    if (length > LONGEST_BODY) throw tooLong;
    text += decoder.decode(part as Uint8Array, { stream: true });
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") return value;
  } catch {
    // Refused below
  }
  throw new Refusal(400, "bad_json", "This request is not JSON.");
}
