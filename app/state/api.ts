import type { PaymentRequired } from "@x402/core/types";
import { colorOf, HOME, PLACES, type Pixels, type Plot, placeOf, SIZE } from "../../shared/board";
import type { Message } from "../../shared/order";
import { myKey } from "./storage";

export interface Order {
  pixels: Pixels;
  title: string;
  link: string;
}

export interface Me {
  /** How many coins this browser can still spend today. */
  coins: number;
  /** Whether test USDC is accepted. */
  usdc: boolean;
  plots: (Plot & { covered: boolean })[];
  wallets: string[];
  places: string;
}

export interface Bought {
  plot: Plot | null;
  bought: number;
  repainted: number;
}

/**
 * Signs a payment. Gets what has to be paid and the time in seconds, and gives back the header for the server. The time
 * is the one of the server, because many computers are a few minutes off and a payment is only valid for five.
 */
export type Sign = (required: PaymentRequired, now: number) => Promise<string>;

/** A request that did not work out, with a sentence for the visitor. */
export class Problem extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly places: number[] = [],
  ) {
    super(message);
  }
}

/** Everything the page wants from the server. */
export interface Api {
  board(): Promise<{ colors: Uint8Array; seq: number }>;
  newest(): Promise<Plot[]>;
  plot(id: number): Promise<Plot | null>;
  plotAt(place: number): Promise<Plot | null>;
  me(): Promise<Me>;
  paint(order: Order, pay: "coins" | Sign, onWait?: () => void): Promise<Bought>;
  rename(id: number, title: string, link: string): Promise<Plot>;
  /** Asks for the text that a wallet has to sign, so that this browser may repaint what it has paid for. */
  addWallet(address: string, sign: (message: string) => Promise<string>): Promise<Me>;
  /** Calls back for everything that happens on the board. */
  live(onMessage: (message: Message) => void, onState: (connected: boolean) => void): () => void;
  /** The address that leads straight to a drawing. */
  linkTo(plot: Plot): string;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export class ServerApi implements Api {
  /** Gets the address that everything is under. */
  constructor(private readonly server: string) {}

  private async ask(path: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetch(this.server + path, init);
    } catch {
      throw new Problem("offline", "There is no connection to the board. Check your internet and try again.");
    }
  }

  private async read<T>(response: Response): Promise<T> {
    const data = (await response.json().catch(() => ({}))) as { error?: string; message?: string; places?: number[] };
    if (!response.ok) throw new Problem(data.error ?? "broken", data.message ?? "The board does not answer. Try again in a moment.", data.places);
    return data as T;
  }

  private get = async <T>(path: string, headers?: HeadersInit) => this.read<T>(await this.ask(path, { headers }));

  /** Tells the server which browser this is. The browser then asks the server twice, so only what needs it does this. */
  private identify = () => ({ Authorization: `Bearer ${myKey()}` });

  private order = (method: string, body: object) => ({ method, body: JSON.stringify(body), headers: { ...this.identify(), "Content-Type": "application/json" } });

  private send = async <T>(method: string, path: string, body: object) => this.read<T>(await this.ask(path, this.order(method, body)));

  async board() {
    const response = await this.ask("/api/board");
    if (!response.ok || !response.body) throw new Problem("broken", "The board does not answer. Try again in a moment.");
    const colors = new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    if (colors.length !== PLACES) throw new Problem("broken", "The board did not arrive completely.");
    return { colors, seq: Number(response.headers.get("X-Board-Seq")) };
  }

  newest = async () => (await this.get<{ plots: Plot[] }>("/api/plots")).plots;
  plot = async (id: number) => (await this.get<{ plot: Plot | null }>(`/api/plots/${id}`)).plot;
  plotAt = async (place: number) => (await this.get<{ plot: Plot | null }>(`/api/at/${place}`)).plot;
  me = () => this.get<Me>("/api/me", this.identify());
  rename = async (id: number, title: string, link: string) =>
    (await this.send<{ plot: Plot }>("PATCH", `/api/plots/${id}`, { title, link })).plot;

  async paint({ pixels, title, link }: Order, pay: "coins" | Sign, onWait?: () => void): Promise<Bought> {
    const body = {
      pixels: Array.from(pixels, (pixel) => [placeOf(pixel) % SIZE, Math.floor(placeOf(pixel) / SIZE), colorOf(pixel)]),
      title,
      link,
      pay: pay === "coins" ? "coins" : "usdc",
    };
    if (pay === "coins") return this.send<Bought>("POST", "/api/paint", body);

    const init = this.order("POST", body);
    const first = await this.ask("/api/paint", init);
    const price = first.headers.get("PAYMENT-REQUIRED");
    if (first.status !== 402 || !price) return this.read<Bought>(first);
    const now = Date.parse(first.headers.get("Date") ?? "") || Date.now();
    const signature = await pay(JSON.parse(atob(price)) as PaymentRequired, Math.floor(now / 1000));
    onWait?.();
    return this.pay({ ...init, headers: { ...init.headers, "PAYMENT-SIGNATURE": signature } });
  }

  /** Sends a signed payment until it is clear what became of it. The server takes it only once. */
  private async pay(init: RequestInit): Promise<Bought> {
    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await this.ask("/api/paint", init);
      } catch (error) {
        if (attempt >= 8) throw new Problem("unclear", "The connection broke while you were paying. Reload the page in a few minutes to see whether the pixels are yours.");
        await pause(Math.min(1000 * 2 ** attempt, 15_000));
        continue;
      }
      if (response.status !== 202) return this.read<Bought>(response);
      return this.follow(((await response.json()) as { order: string }).order);
    }
  }

  private async follow(order: string): Promise<Bought> {
    // The network decides within the lifetime of a payment, so this always ends
    for (;;) {
      await pause(3_000);
      const response = await this.ask(`/api/orders?id=${encodeURIComponent(order)}`).catch(() => null);
      if (response && response.status !== 202) return this.read<Bought>(response);
    }
  }

  async addWallet(address: string, sign: (message: string) => Promise<string>): Promise<Me> {
    const { message, at } = await this.get<{ message: string; at: number }>(`/api/wallet?address=${address}`, this.identify());
    return this.send<Me>("POST", "/api/wallet", { address, at, signature: await sign(message) });
  }

  live(onMessage: (message: Message) => void, onState: (connected: boolean) => void) {
    let socket: WebSocket | null = null;
    let attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let quiet = 0;

    const connect = () => {
      clearTimeout(retry);
      socket?.close();
      const mine = (socket = new WebSocket(`${this.server.replace(/^http/, "ws")}/api/live`));
      quiet = 0;
      mine.onmessage = ({ data }) => {
        quiet = 0;
        if (data === "pong" || mine !== socket) return;
        attempts = 0;
        onState(true);
        onMessage(JSON.parse(data as string) as Message);
      };
      mine.onclose = () => {
        if (mine !== socket) return;
        socket = null;
        onState(false);
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 20_000));
      };
    };
    // Some connections die without saying so
    const pulse = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      if (quiet++ > 1) connect();
      else socket.send("ping");
    }, 20_000);
    const wake = () => {
      if (document.visibilityState === "visible" && !socket) connect();
    };
    connect();
    addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      clearInterval(pulse);
      clearTimeout(retry);
      removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      const last = socket;
      socket = null;
      last?.close();
    };
  }

  linkTo = (plot: Plot) => `${location.origin}${HOME}/p/${plot.id}`;
}
