/** The rules of the board. The server and the page both use them. */

/** Everything is under this path, on the server and on the website that shows the board as a part of itself. */
export const HOME = "/dimeboard";

/** The board is a square with this many pixels on each side. */
export const SIZE = 1000;
export const PLACES = SIZE * SIZE;
/** What one pixel costs, in cents. */
export const PRICE = 10;
/** The most pixels that can be painted in one go. */
export const MOST = 10_000;
/** What a coin from the arcade is worth, in cents. */
export const COIN = 100;
/** How many coins one person can spend on a day. */
export const COINS_A_DAY = 100;
export const LONGEST_TITLE = 50;
export const LONGEST_LINK = 200;

/** The color number of a pixel that nobody has bought. */
export const FREE = 0;
/** The color number of a pixel that the owner of the site has covered. */
export const COVERED = 255;

/** Coins from the arcade, test USDC, or put there by the owner of the site. */
export type Paid = "coins" | "usdc" | "house";

/** What everybody may know about a drawing. */
export interface Plot {
  id: number;
  title: string;
  link: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** How many pixels were bought with it. */
  pixels: number;
  paid: Paid;
  /** The transaction on the test network, if test USDC paid for it. */
  tx: string | null;
  /** When it was bought, in milliseconds. */
  at: number;
}

/**
 * Pixels travel and are stored as one number each: the place in the lower 24 bits, the color in the upper 8.
 * A place counts from the left to the right and then downwards.
 */
export type Pixels = Uint32Array<ArrayBuffer>;

export const pack = (place: number, color: number) => ((color << 24) | place) >>> 0;
export const placeOf = (pixel: number) => pixel & 0xffffff;
export const colorOf = (pixel: number) => pixel >>> 24;
export const placeAt = (x: number, y: number) => y * SIZE + x;

/** Splits pixels by what may happen to them: buy them, repaint them, or leave them alone. */
export function sort(pixels: Pixels, colors: Uint8Array, isMine: (place: number) => boolean) {
  let fresh = 0;
  let mine = 0;
  const taken: number[] = [];
  for (const pixel of pixels) {
    const place = placeOf(pixel);
    if (colors[place] === FREE) fresh++;
    else if (isMine(place)) mine++;
    else taken.push(place);
  }
  return { fresh, mine, taken };
}

/** The smallest rectangle around some places. */
export function frame(places: Iterable<number>) {
  let left = SIZE;
  let top = SIZE;
  let right = -1;
  let bottom = -1;
  for (const place of places) {
    const x = place % SIZE;
    const y = (place / SIZE) | 0;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** What some pixels cost in coins. There is no change. */
export const coinsFor = (pixels: number) => Math.ceil((pixels * PRICE) / COIN);

export const dollars = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const count = (n: number, thing: string) => `${n.toLocaleString("en-US")} ${thing}${n === 1 ? "" : "s"}`;
