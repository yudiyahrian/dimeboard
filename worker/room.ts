import { DurableObject } from "cloudflare:workers";
import { encodePaymentRequiredHeader, encodePaymentResponseHeader, HTTPFacilitatorClient } from "@x402/core/http";
import { type PaymentRequired, type PaymentRequirements, type SettleResponse, SettleError, VerifyError } from "@x402/core/types";
import {
  coinsFor, COINS_A_DAY, colorOf, count, COVERED, dollars, FREE, frame, HOME, MOST, pack, type Paid, type Pixels, placeAt, placeOf, type Plot, PRICE,
  SIZE, sort,
} from "../shared/board";
import { NETWORK, NETWORK_NAME } from "../shared/network";
import { type Change, encodePixels, type Message, type Order, readLink, readOrder, readTitle, Refusal } from "../shared/order";
import { PALETTE } from "../shared/palette";
import { lookUp } from "./chain";
import type { Env } from "./env";
import { Limits, networkOf } from "./limits";
import { checkFit, explain, isAddress, neverSent, type Payment, readPayment, requirement } from "./payment";
import { png } from "./png";
import { ANYWHERE } from "./sharing";
import { type PaidOrder, Store, type StoredPlot } from "./store";
import { hasSigned, isFresh, loginMessage } from "./wallet";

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
 * the same pixel. While it waits for a payment, others get their turn. That is why the pixels of a payment are
 * reserved before the first wait, and why nothing is awaited between checking pixels and changing them.
 */
export class BoardRoom extends DurableObject<Env> {
  private readonly store: Store;
  private readonly colors: Uint8Array;
  private readonly plots: Uint32Array;
  private readonly covered: Set<number>;
  private seq: number;
  /** Pixels that somebody is paying for right now, and the payment. */
  private readonly reserved = new Map<number, string>();
  /** Payments that a request is taking care of at this moment, and the fingerprint of what they buy. */
  private readonly inHand = new Map<string, string>();
  private readonly limits = new Limits();
  private readonly facilitator: HTTPFacilitatorClient;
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
    for (const order of this.store.openOrders()) this.reserve(order.pixels, order.id);
    this.facilitator = new HTTPFacilitatorClient({ url: env.FACILITATOR_URL, timeoutMs: 40_000 });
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
      case "GET /api":
        return this.about(request);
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
      case "GET /api/orders":
        return this.follow(request);
      case "GET /api/wallet":
        return this.askWallet(request);
      case "POST /api/wallet":
        return this.addWallet(request);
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

  private about(request: Request): Response {
    return answer({
      name: "Dimeboard",
      size: SIZE,
      cents_per_pixel: PRICE,
      most_pixels_per_order: MOST,
      sold: this.sold(),
      palette: PALETTE.slice(1),
      buy: {
        request: `POST ${addressOf(request, "/api/paint")}`,
        body: { pixels: [[412, 87, 6]], title: "optional", link: "optional" },
        note: "A pixel is [x, y, color], and colors count from 1. Pay with x402. To repaint your pixels later, send a secret of 43 letters as Authorization: Bearer with every request.",
        test_usdc: this.payTo() ? { network: NETWORK, name: NETWORK_NAME, pay_to: this.payTo() } : null,
      },
    });
  }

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
      usdc: this.payTo() !== null,
      plots: plots.map((plot) => ({ ...open(plot), covered: plot.covered })),
      wallets: owner ? this.store.walletsOf(owner) : [],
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
    const wallets = new Set(this.store.walletsOf(owner));
    const known = new Map<number, boolean>();
    return (place) => {
      const id = this.plots[place];
      let mine = known.get(id);
      if (mine === undefined) {
        const plot = this.store.plot(id);
        mine = !!plot && (plot.owner === owner || (plot.payer !== null && wallets.has(plot.payer)));
        if (mine && this.covered.has(id))
          throw new Refusal(403, "covered", "The owner of this site has covered one of these drawings, so it cannot be repainted.");
        known.set(id, mine);
      }
      return mine;
    };
  }

  // Painting and paying

  private async paint(request: Request): Promise<Response> {
    const visitor = await this.who(request);
    if (!visitor.isAdmin) this.limits.take("paint", networkOf(request), 40);
    const body = (await readBody(request)) as { pay?: unknown };
    const order = readOrder(body);
    const header = request.headers.get("PAYMENT-SIGNATURE");
    const payment = header ? readPayment(header) : null;
    const network = body.pay === "coins" ? await this.hideNetwork(request) : "";
    const drawing = payment ? await scramble(encodePixels(order.pixels.slice().sort())) : "";
    // From here on nothing is awaited until the pixels are sold or reserved

    // The same payment again, for example because the answer got lost. It buys nothing a second time.
    if (payment) {
      const known = this.store.order(payment.id);
      const before = this.inHand.get(payment.id) ?? known?.drawing;
      if (before && before !== drawing) throw new Refusal(409, "used", "This payment belongs to another drawing. Sign a new one.");
      if (this.inHand.has(payment.id)) return this.stillOpen(payment.id);
      if (known) return this.outcome(known);
    }

    const { fresh, mine, taken } = sort(order.pixels, this.colors, this.ownership(visitor));
    if (taken.length)
      throw new Refusal(409, "taken", `${count(taken.length, "pixel")} of this drawing already ${taken.length === 1 ? "belongs" : "belong"} to somebody else.`, {
        places: taken,
      });
    const waiting = [...order.pixels].map(placeOf).filter((place) => this.reserved.has(place));
    if (waiting.length)
      throw new Refusal(409, "busy", "Somebody is paying for one of these pixels right now. Try again in a minute, or pick another place.", {
        places: waiting,
      });

    if (fresh === 0) {
      this.apply(order.pixels, () => ({}));
      return answer({ plot: null, bought: 0, repainted: mine });
    }

    if (body.pay === "house") {
      if (!visitor.isAdmin) throw new Refusal(403, "not_admin", "Only the owner of this site can do this.");
      return this.receipt(this.sell(order, "house", visitor.owner), fresh, mine);
    }

    if (body.pay === "coins") {
      const { owner } = visitor;
      if (!owner) throw new Refusal(401, "no_key", "Paying with coins needs a key: send a secret of 43 letters as Authorization: Bearer.");
      const coins = coinsFor(fresh);
      const left = this.coinsLeft(owner);
      if (coins > left)
        throw new Refusal(429, "enough_today", `One person can spend ${COINS_A_DAY} coins a day, and you have ${left} left for today.`, { coins: left });
      if (coins > COINS_PER_NETWORK - this.store.coinsSpent(network, today()))
        throw new Refusal(429, "enough_today", "Many coins have been spent from your network today. Come back tomorrow.");
      const also = () => [owner, network].forEach((who) => this.store.spendCoins(who, today(), coins));
      return this.receipt(this.sell(order, "coins", owner, { also }), fresh, mine, { coins: left - coins });
    }

    if (body.pay !== undefined && body.pay !== "usdc") throw new Refusal(400, "bad_order", 'Pay with "coins" or "usdc".');
    const payTo = this.payTo();
    if (!payTo) throw new Refusal(400, "no_usdc", "This board only takes coins at the moment.");
    const need = requirement(fresh, payTo);
    if (!payment) return this.askForPayment(request, need, fresh);
    checkFit(payment, need);
    return this.takePayment(request, order, drawing, visitor, payment, need, fresh, mine);
  }

  private askForPayment(request: Request, need: PaymentRequirements, pixels: number, problem?: string): Response {
    const required: PaymentRequired = {
      x402Version: 2,
      error: problem ?? "Payment required",
      resource: {
        url: addressOf(request, "/api/paint"),
        description: `${count(pixels, "pixel")} on Dimeboard`,
        mimeType: "application/json",
      },
      accepts: [need],
    };
    const message = problem ?? `This costs ${dollars(pixels * PRICE)} in test USDC on ${NETWORK_NAME}.`;
    return answer({ error: problem ? "payment_failed" : "payment_required", message, cents: pixels * PRICE }, 402, {
      "PAYMENT-REQUIRED": encodePaymentRequiredHeader(required),
    });
  }

  private async takePayment(
    request: Request, { pixels, title, link }: Order, drawing: string, visitor: Visitor, payment: Payment, need: PaymentRequirements, fresh: number, mine: number,
  ): Promise<Response> {
    const { id, payer, nonce, amount, validBefore, payload } = payment;
    this.reserve(pixels, id);
    this.inHand.set(id, drawing);
    let keep = false;
    try {
      // First only a check: does the signature belong to the wallet, and does it have the money?
      const check = await this.facilitator.verify(payload, need).catch((error: unknown) => {
        if (error instanceof VerifyError) return { isValid: false, invalidReason: error.invalidReason };
        console.error(error);
        throw new Refusal(503, "no_service", "The payment service does not answer. You have not paid. Try again in a moment.");
      });
      if (!check.isValid) return this.askForPayment(request, need, fresh, explain(check.invalidReason));

      // From now on money may move, so the order has to survive everything
      const order: PaidOrder = {
        id, payer, nonce, owner: visitor.owner, amount, payTo: need.payTo, validBefore, pixels, drawing, title, link, at: Date.now(),
        state: "open", reason: null, plot: null, tx: null,
      };
      this.store.addOrder(order);
      keep = true;
      await this.ctx.storage.setAlarm(Date.now() + 60_000);

      let result: SettleResponse | null = null;
      try {
        result = await this.facilitator.settle(payload, need);
      } catch (error) {
        if (error instanceof SettleError)
          result = { success: false, transaction: error.transaction ?? "", errorReason: error.errorReason, network: NETWORK };
        else console.error(error);
      }

      if (result?.success) {
        const plot = this.finish(order, result.transaction);
        return this.receipt(plot, fresh, mine, {}, { "PAYMENT-RESPONSE": encodePaymentResponseHeader(result) });
      }
      if (result && neverSent(result)) {
        this.giveUp(order, explain(result.errorReason));
        return this.askForPayment(request, need, fresh, explain(result.errorReason));
      }
      // The answer is missing or unclear, but the money may have moved. Only the network knows.
      const now = await this.investigate(order);
      return now.state === "failed" ? this.askForPayment(request, need, fresh, now.reason ?? undefined) : this.outcome(now);
    } finally {
      this.inHand.delete(id);
      if (!keep) this.release(id);
    }
  }

  /** Looks up an unclear payment. Afterwards the order is paid, failed, or still open. */
  private async investigate(order: PaidOrder): Promise<PaidOrder> {
    try {
      const outcome = await lookUp(this.env.RPC_URL, order);
      if (outcome.state === "paid") this.finish(order, outcome.tx);
      if (outcome.state === "never") this.giveUp(order, "The payment did not go through. You have not paid.");
    } catch (error) {
      console.error(error);
    }
    const now = this.store.order(order.id) ?? order;
    if (now.state === "open") await this.lookAgain(now);
    return now;
  }

  private async lookAgain(order: PaidOrder) {
    const age = Date.now() - order.at;
    const pause = age < 60_000 ? 5_000 : age < 900_000 ? 20_000 : 600_000;
    const next = Date.now() + pause;
    const planned = await this.ctx.storage.getAlarm();
    if (planned === null || planned > next) await this.ctx.storage.setAlarm(next);
  }

  /** Takes care of payments whose request is gone, also after a crash. */
  async alarm() {
    for (const order of this.store.openOrders()) {
      if (this.inHand.has(order.id)) await this.lookAgain(order);
      else await this.investigate(order);
    }
  }

  private finish(order: PaidOrder, tx: string): Plot | null {
    if (this.store.order(order.id)?.state !== "open") return null;
    this.release(order.id);
    return this.sell(order, "usdc", order.owner, {
      payer: order.payer,
      tx,
      also: (plot) => this.store.closeOrder(order.id, "paid", { plot, tx }),
    });
  }

  private giveUp(order: PaidOrder, reason: string) {
    if (this.store.order(order.id)?.state !== "open") return;
    this.store.closeOrder(order.id, "failed", { reason });
    this.release(order.id);
  }

  private outcome(order: PaidOrder): Response {
    if (order.state === "open") return this.stillOpen(order.id);
    if (order.state === "failed") throw new Refusal(402, "payment_failed", order.reason ?? "The payment did not go through.");
    return answer({ plot: order.plot && this.plot(order.plot), bought: Number(order.amount) / (PRICE * 10_000), repainted: 0 }, 200, {
      "PAYMENT-RESPONSE": encodePaymentResponseHeader({ success: true, transaction: order.tx ?? "", network: NETWORK, payer: order.payer }),
    });
  }

  private stillOpen(id: string): Response {
    return answer(
      { error: "checking", order: id, message: "Your payment is on its way, but the network has not confirmed it yet. The pixels are kept for you." },
      202,
    );
  }

  /** What became of an unclear payment. */
  private follow(request: Request): Response {
    const id = new URL(request.url).searchParams.get("id") ?? "";
    const order = this.store.order(id);
    if (order) return this.outcome(order);
    if (this.inHand.has(id)) return this.stillOpen(id);
    // Orders are stored before any money moves
    throw new Refusal(404, "payment_failed", "The payment did not go through. You have not paid.");
  }

  private reserve(pixels: Pixels, id: string) {
    for (const pixel of pixels) this.reserved.set(placeOf(pixel), id);
  }

  private release(id: string) {
    for (const [place, holder] of this.reserved) if (holder === id) this.reserved.delete(place);
  }

  /** Paints everything, and makes a drawing out of the pixels that were free. */
  private sell(
    { pixels, title, link }: Order, paid: Paid, owner: string | null,
    { payer = null, tx = null, also }: { payer?: string | null; tx?: string | null; also?: (plot: number) => void } = {},
  ): Plot {
    const fresh = [...pixels].map(placeOf).filter((place) => this.colors[place] === FREE);
    const plot = { owner, payer, title, link, ...frame(fresh), pixels: fresh.length, paid, tx, at: Date.now() };
    let id = 0;
    this.apply(pixels, () => {
      id = this.store.addPlot(plot);
      for (const place of fresh) this.plots[place] = id;
      also?.(id);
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

  private receipt(plot: Plot | null, bought: number, repainted: number, more: object = {}, headers: Record<string, string> = {}): Response {
    return answer({ plot, bought, repainted, ...more }, 200, headers);
  }

  /** The wallet that gets the money, if there is one. */
  private payTo(): string | null {
    const { PAY_TO } = this.env;
    if (PAY_TO && !isAddress(PAY_TO.trim())) console.error("PAY_TO is not the address of a wallet, so the board only takes coins.");
    return PAY_TO && isAddress(PAY_TO.trim()) ? PAY_TO.trim() : null;
  }

  /** Nobody can find out from the stored text which network it stands for. */
  private async hideNetwork(request: Request): Promise<string> {
    let salt = this.store.fact("salt") as string | undefined;
    if (!salt) this.store.setFact("salt", (salt = crypto.randomUUID()));
    return scramble(`${salt} ${networkOf(request)}`);
  }

  // Changing titles, and adding a wallet to a browser

  private async rename(request: Request, id: number): Promise<Response> {
    this.limits.take("rename", networkOf(request), 20);
    const body = (await readBody(request)) as Record<string, unknown>;
    const title = readTitle(body.title);
    const link = readLink(body.link);
    const { owner } = await this.who(request);
    const plot = this.store.plot(id);
    const mine = !!owner && !!plot && (plot.owner === owner || (!!plot.payer && this.store.walletsOf(owner).includes(plot.payer)));
    if (!mine) throw new Refusal(403, "not_yours", "This drawing belongs to somebody else.");
    this.apply(new Uint32Array(), () => {
      this.store.rename(id, title, link);
      return plot.covered ? {} : { plot: open({ ...plot, title, link }) };
    });
    return answer({ plot: open({ ...plot, title, link }) });
  }

  private async askWallet(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const address = url.searchParams.get("address");
    const { owner } = await this.who(request);
    if (!owner || !isAddress(address)) throw new Refusal(400, "bad_wallet", "This needs a key and the address of a wallet.");
    const at = Date.now();
    return answer({ message: loginMessage(this.siteOf(request), address, owner, at), at });
  }

  /** The website that somebody sees while they sign. Wallets compare it with the message, and only two are right. */
  private siteOf(request: Request): string {
    const { SITE } = this.env;
    return request.headers.get("Origin") === SITE ? SITE : new URL(request.url).origin;
  }

  private async addWallet(request: Request): Promise<Response> {
    this.limits.take("wallet", networkOf(request), 10);
    const { address, at, signature } = (await readBody(request)) as Record<string, unknown>;
    const { owner } = await this.who(request);
    if (!owner || !isAddress(address) || typeof at !== "number") throw new Refusal(400, "bad_wallet", "This needs a key and the address of a wallet.");
    if (!isFresh(at)) throw new Refusal(403, "bad_wallet", "Confirming took too long. Try again.");
    const message = loginMessage(this.siteOf(request), address, owner, at);
    if (!(await hasSigned(this.env.RPC_URL, address, message, signature)))
      throw new Refusal(403, "bad_wallet", "The signature does not belong to this wallet.");
    this.store.addWallet(owner, address.toLowerCase());
    return this.me(request);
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
    return answer({ plots, sold: this.sold(), open: this.store.openOrders().length });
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
      if (places.some((place) => this.reserved.has(place))) throw new Refusal(409, "busy", "Somebody is repainting this drawing right now. Try again.");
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

const addressOf = (request: Request, path: string) => new URL(HOME + path, request.url).href;

/** What everybody may know about a drawing. Who owns it is not part of that. */
function open({ id, title, link, x, y, width, height, pixels, paid, tx, at }: Omit<StoredPlot, "covered" | "owner" | "payer">): Plot {
  return { id, title, link, x, y, width, height, pixels, paid, tx, at };
}

function answer(data: object, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { ...ANYWHERE, "Cache-Control": "no-store", ...headers } });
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
