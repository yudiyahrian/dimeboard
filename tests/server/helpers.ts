import * as testing from "cloudflare:test";
import { env, SELF } from "cloudflare:test";
import { vi } from "vitest";
import { HOME } from "../../shared/board";
import type { Message } from "../../shared/order";

export const ORIGIN = "https://dimeboard.test";
/** The website that shows the board as a part of itself, as in wrangler.jsonc. */
export const SITE = "https://www.yudiya.my.id";
export const url = (path: string) => ORIGIN + HOME + path;
export const ADMIN = "only for these tests, not a secret";

/** Every letter stands for one browser. */
export const key = (letter: string) => letter.repeat(43);
export const as = (letter: string) => ({ Authorization: `Bearer ${key(letter)}` });
export const admin = { "X-Admin-Key": ADMIN };

export const stub = () => env.BOARD.get(env.BOARD.idFromName("board"));

/** Changes something inside of the running server. */
export const inside = (change: (room: any) => void) =>
  // The type of this function is too much for the compiler
  ((testing as { runInDurableObject: unknown }).runInDurableObject as (stub: unknown, callback: typeof change) => Promise<void>)(stub(), change);

export async function get(path: string, headers: Record<string, string> = {}) {
  const response = await SELF.fetch(url(path), { headers });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}

export async function post(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  const response = await SELF.fetch(url(path), {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}

export const paint = (pixels: unknown, more: object = {}, headers: Record<string, string> = {}) => post("/api/paint", { pixels, ...more }, headers);
export const buy = (letter: string, pixels: unknown, more: object = {}, headers: Record<string, string> = {}) => paint(pixels, more, { ...as(letter), ...headers });

/** A row of pixels. */
export const row = (x: number, y: number, length: number, color = 6) => Array.from({ length }, (_, i) => [x + i, y, color]);

export async function board() {
  const response = await SELF.fetch(url("/api/board"));
  const colors = new Uint8Array(await new Response(response.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  return { colors, seq: Number(response.headers.get("X-Board-Seq")), at: (x: number, y: number) => colors[y * 1000 + x] };
}

/** Somebody who has the board open. */
export async function watch() {
  const response = await SELF.fetch(url("/api/live"), { headers: { Upgrade: "websocket" } });
  const socket = response.webSocket!;
  const messages: Message[] = [];
  socket.accept();
  socket.addEventListener("message", (event) => void messages.push(JSON.parse(event.data as string)));
  await vi.waitFor(() => messages.length || Promise.reject(new Error("nothing yet")));
  return { socket, messages, changes: () => messages.filter((message) => message.type === "change") };
}

/** The server counts by the minute, so a test that wants to be stopped should not run into the next one. */
export async function calm() {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 4_000) await scheduler.wait(left);
}
