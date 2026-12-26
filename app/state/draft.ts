import { colorOf, FREE, frame, MOST, pack, type Pixels, placeOf, SIZE, sort } from "../../shared/board";
import { isColor } from "../../shared/palette";
import { decodePixels, encodePixels } from "../../shared/order";
import { Emitter } from "./emitter";
import type { BoardModel } from "./model";
import { recall, remember } from "./storage";

const STEPS = 100;

/** What somebody has drawn but not bought yet. It floats above the board. */
export class Draft extends Emitter {
  /** Colors by place. */
  pixels = new Map<number, number>();
  private past: Pixels[] = [];
  private future: Pixels[] = [];
  private before: Pixels | null = null;
  private saving: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly board: BoardModel) {
    super();
    try {
      const saved = decodePixels(recall("draft") ?? "");
      for (const pixel of saved) if (placeOf(pixel) < SIZE * SIZE && isColor(colorOf(pixel))) this.pixels.set(placeOf(pixel), colorOf(pixel));
    } catch {
      // Not readable, so there is no draft
    }
  }

  get size() {
    return this.pixels.size;
  }

  get canUndo() {
    return this.past.length > 0;
  }

  get canRedo() {
    return this.future.length > 0;
  }

  packed(): Pixels {
    return Uint32Array.from(this.pixels, ([place, color]) => pack(place, color));
  }

  /** What would be bought, what is repainted, and what is in the way. */
  sorted() {
    return sort(this.packed(), this.board.colors, this.board.isMine);
  }

  frame() {
    return this.size ? frame(this.pixels.keys()) : null;
  }

  // One step is everything between `begin` and `finish`

  begin() {
    this.before ??= this.packed();
  }

  finish() {
    const { before } = this;
    this.before = null;
    if (!before || same(before, this.packed())) return;
    this.past.push(before);
    if (this.past.length > STEPS) this.past.shift();
    this.future = [];
    this.changed();
  }

  /** Takes back what has happened since `begin`. */
  cancel() {
    if (this.before) this.replace(this.before);
    this.before = null;
    this.changed();
  }

  /** Paints one pixel, or removes it with color 0. Says no if it belongs to somebody else or the drawing is full. */
  set(place: number, color: number): "done" | "taken" | "full" {
    if (color === FREE) {
      if (this.pixels.delete(place)) this.changed();
      return "done";
    }
    if (this.board.colors[place] !== FREE && !this.board.isMine(place)) return "taken";
    if (this.pixels.get(place) === color) return "done";
    if (!this.pixels.has(place) && this.size >= MOST) return "full";
    this.pixels.set(place, color);
    this.changed();
    return "done";
  }

  /** Puts a whole picture on top of the drawing. Its left upper corner goes to `x`, `y`. */
  stamp(picture: { width: number; height: number; colors: Uint8Array }, x: number, y: number) {
    this.begin();
    this.lay(picture, x, y);
    this.finish();
  }

  /** The same, without a step to undo, so that a picture can follow its settings. */
  lay({ width, height, colors }: { width: number; height: number; colors: Uint8Array }, x: number, y: number) {
    if (this.before) this.replace(this.before);
    const left = Math.max(0, Math.min(SIZE - width, Math.round(x)));
    const top = Math.max(0, Math.min(SIZE - height, Math.round(y)));
    colors.forEach((color, i) => {
      const place = (top + Math.floor(i / width)) * SIZE + left + (i % width);
      if (color !== FREE && (this.pixels.has(place) || this.size < MOST)) this.pixels.set(place, color);
    });
    this.changed();
    return { left, top };
  }

  /** The closest free rectangle of this size. What is drawn already is not free either. */
  findRoom(width: number, height: number, near: { x: number; y: number }) {
    const colors = this.board.colors.slice();
    for (const pixel of this.before ?? this.packed()) colors[placeOf(pixel)] = colorOf(pixel);
    return findRoom(colors, width, height, near);
  }

  /** Moves the drawing, seen from where it was at `begin`. It stops at the edge of the board. */
  moveBy(dx: number, dy: number) {
    const { before } = this;
    if (!before?.length) return;
    const { x, y, width, height } = frame([...before].map(placeOf));
    const right = Math.max(-x, Math.min(SIZE - x - width, dx));
    const down = Math.max(-y, Math.min(SIZE - y - height, dy));
    this.pixels = new Map(Array.from(before, (pixel) => [placeOf(pixel) + right + down * SIZE, colorOf(pixel)]));
    this.changed();
  }

  /** Removes what lies on pixels of somebody else. */
  dropTaken() {
    this.begin();
    for (const place of this.sorted().taken) this.pixels.delete(place);
    this.finish();
  }

  clear() {
    this.begin();
    this.pixels.clear();
    this.finish();
    this.changed();
  }

  /** After buying: the pixels are on the board now, and there is nothing to undo. */
  bought() {
    this.pixels.clear();
    this.past = [];
    this.future = [];
    this.before = null;
    this.changed();
  }

  undo() {
    this.travel(this.past, this.future);
  }

  redo() {
    this.travel(this.future, this.past);
  }

  private travel(from: Pixels[], to: Pixels[]) {
    const step = from.pop();
    if (!step) return;
    to.push(this.packed());
    this.replace(step);
    this.changed();
  }

  private replace(pixels: Pixels) {
    this.pixels = new Map(Array.from(pixels, (pixel) => [placeOf(pixel), colorOf(pixel)]));
  }

  private changed() {
    this.emit();
    clearTimeout(this.saving);
    this.saving = setTimeout(this.flush, 400);
  }

  /** Does now what would be saved in a moment, because the page may be closed before that. */
  readonly flush = () => {
    if (this.saving === undefined) return;
    clearTimeout(this.saving);
    this.saving = undefined;
    remember("draft", this.size ? encodePixels(this.packed()) : null);
  };
}

function same(a: Pixels, b: Pixels) {
  if (a.length !== b.length) return false;
  const colors = new Map(Array.from(a, (pixel) => [placeOf(pixel), colorOf(pixel)]));
  return b.every((pixel) => colors.get(placeOf(pixel)) === colorOf(pixel));
}

/** All pixels on the way from one to the other, so that a fast stroke has no gaps. */
export function line(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const points: [number, number][] = [];
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const stepX = x0 < x1 ? 1 : -1;
  const stepY = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    points.push([x0, y0]);
    if (x0 === x1 && y0 === y1) return points;
    const twice = 2 * error;
    if (twice >= dy) {
      error += dy;
      x0 += stepX;
    }
    if (twice <= dx) {
      error += dx;
      y0 += stepY;
    }
  }
}

/** The free rectangle of this size that is closest to a place. */
export function findRoom(colors: Uint8Array, width: number, height: number, near: { x: number; y: number }): { x: number; y: number } | null {
  // How many pixels are sold above and to the left of each corner. With that, any rectangle can be checked at once.
  const side = SIZE + 1;
  const sold = new Uint32Array(side * side);
  for (let y = 0; y < SIZE; y++) {
    let row = 0;
    for (let x = 0; x < SIZE; x++) {
      if (colors[y * SIZE + x] !== FREE) row++;
      sold[(y + 1) * side + x + 1] = sold[y * side + x + 1] + row;
    }
  }
  let best: { x: number; y: number } | null = null;
  let least = Infinity;
  for (let y = 0; y + height <= SIZE; y++) {
    const dy = y + height / 2 - near.y;
    if (dy * dy >= least) continue;
    for (let x = 0; x + width <= SIZE; x++) {
      const dx = x + width / 2 - near.x;
      const distance = dx * dx + dy * dy;
      if (distance >= least) continue;
      const count =
        sold[(y + height) * side + x + width] - sold[y * side + x + width] - sold[(y + height) * side + x] + sold[y * side + x];
      if (count === 0) {
        least = distance;
        best = { x, y };
      }
    }
  }
  return best;
}
