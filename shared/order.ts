import { LONGEST_LINK, LONGEST_TITLE, MOST, type Pixels, type Plot, pack, placeAt, SIZE } from "./board.ts";
import { COLORS, isColor } from "./palette.ts";

/** What somebody wants to paint. */
export interface Order {
  pixels: Pixels;
  title: string;
  link: string;
}

/** A request that cannot be done, with a sentence for the person who asked. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

const bad = (message: string) => new Refusal(400, "bad_order", message);

/** Reads `[[x, y, color], ...]`. */
export function readPixels(value: unknown): Pixels {
  if (!Array.isArray(value) || value.length === 0) throw bad("There are no pixels in this order.");
  if (value.length > MOST) throw bad(`One order can have ${MOST.toLocaleString("en-US")} pixels at most.`);
  const pixels = new Uint32Array(value.length);
  const seen = new Set<number>();
  value.forEach((entry: unknown, i) => {
    const [x, y, color] = Array.isArray(entry) ? (entry as unknown[]) : [];
    const inside = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < SIZE;
    if (!inside(x) || !inside(y)) throw bad(`Pixel ${i + 1} is not on the board. Write [x, y, color], from 0 to ${SIZE - 1}.`);
    if (!isColor(color)) throw bad(`Pixel ${i + 1} has no color of the palette. They are numbered from 1 to ${COLORS}.`);
    const place = placeAt(x, y);
    if (seen.has(place)) throw bad(`The pixel at ${x}, ${y} is in this order twice.`);
    seen.add(place);
    pixels[i] = pack(place, color);
  });
  return pixels;
}

/** Characters that are invisible, or that turn the direction of the text around them. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u2028\u2029]/gu;

export function readTitle(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw bad("The title is not a text.");
  // Emoji such as families are held together by an invisible joiner, which may stay
  const title = value.normalize("NFC").replace(HIDDEN, (c) => (c === "\u200d" ? c : " ")).replace(/\s+/g, " ").trim();
  if ([...title].length > LONGEST_TITLE) throw bad(`A title can have ${LONGEST_TITLE} characters at most.`);
  return title;
}

export function readLink(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw bad("The link is not a text.");
  const text = value.trim();
  if (!text) return "";
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) && !/^[\w.-]+:\d/.test(text) ? text : `https://${text}`);
  } catch {
    throw bad("This link does not work. It should look like https://example.com.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw bad("A link has to start with https://.");
  if (url.username || url.password) throw bad("A link cannot have a name or a password in it.");
  if (!url.hostname.includes(".") || url.hostname.endsWith(".")) throw bad("This link does not work. It should look like https://example.com.");
  if (url.href.length > LONGEST_LINK) throw bad(`A link can have ${LONGEST_LINK} characters at most.`);
  return url.href;
}

export function readOrder(value: unknown): Order {
  if (!value || typeof value !== "object") throw bad("This is not an order.");
  const { pixels, title, link } = value as Record<string, unknown>;
  return { pixels: readPixels(pixels), title: readTitle(title), link: readLink(link) };
}

/** A change to the board, as everybody who is looking at it gets it. */
export interface Change {
  /** Counts the changes, so that nobody misses one without noticing. */
  seq: number;
  /** The painted pixels, see `encodePixels`. */
  pixels: string;
  /** A drawing that is new or has a new title. */
  plot?: Plot;
  /** The number of a drawing that is not to be seen any more. */
  gone?: number;
}

export type Message = ({ type: "change" } & Change) | { type: "hello"; seq: number; people: number } | { type: "people"; people: number };

export function encodePixels(pixels: ArrayLike<number>): string {
  const bytes = new Uint8Array(Uint32Array.from(pixels).buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function decodePixels(text: string): Pixels {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return new Uint32Array(bytes.buffer);
}
