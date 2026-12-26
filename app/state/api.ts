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
  plots: (Plot & { covered: boolean })[];
  places: string;
}

export interface Bought {
  plot: Plot | null;
  bought: number;
  repainted: number;
}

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
  paint(order: Order): Promise<Bought>;
  rename(id: number, title: string, link: string): Promise<Plot>;
  /** Calls back for everything that happens on the board. */
  live(onMessage: (message: Message) => void, onState: (connected: boolean) => void): () => void;
  /** The address that leads straight to a drawing. */
  linkTo(plot: Plot): string;
}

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

  private send = async <T>(method: string, path: string, body: object) =>
    this.read<T>(await this.ask(path, { method, body: JSON.stringify(body), headers: { ...this.identify(), "Content-Type": "application/json" } }));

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

  paint = ({ pixels, title, link }: Order) =>
    this.send<Bought>("POST", "/api/paint", {
      pixels: Array.from(pixels, (pixel) => [placeOf(pixel) % SIZE, Math.floor(placeOf(pixel) / SIZE), colorOf(pixel)]),
      title,
      link,
    });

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
