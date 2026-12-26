import { SIZE } from "../../shared/board";
import { Emitter } from "./emitter";

/** How many screen pixels one pixel of the board can be at most. */
const CLOSEST = 72;

export interface View {
  /** The place on the board in the middle of the free part of the screen. */
  x: number;
  y: number;
  /** Screen pixels for one pixel of the board. */
  scale: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Space at the edges of the window that is covered by something else. */
export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

interface Flight {
  to: View;
  start: number;
  ms: number;
  frame: number;
  arrived?: () => void;
}

export const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/** Which part of the board is to be seen. */
export class Camera extends Emitter implements View {
  x = SIZE / 2;
  y = SIZE / 2;
  scale = 1;
  width = 1;
  height = 1;
  inset: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
  /** The view in which the whole board can be seen. */
  home: View = { x: SIZE / 2, y: SIZE / 2, scale: 1 };
  private flight: Flight | null = null;

  get isHome() {
    return this.scale <= this.home.scale * 1.02;
  }

  /** The middle of the free part of the screen. */
  private get middle() {
    const { top, right, bottom, left } = this.inset;
    return { x: (left + this.width - right) / 2, y: (top + this.height - bottom) / 2 };
  }

  /** From the screen to the board. */
  toBoard(px: number, py: number) {
    const middle = this.middle;
    return { x: this.x + (px - middle.x) / this.scale, y: this.y + (py - middle.y) / this.scale };
  }

  toScreen(x: number, y: number) {
    const middle = this.middle;
    return { x: middle.x + (x - this.x) * this.scale, y: middle.y + (y - this.y) * this.scale };
  }

  /** Whether all of this rectangle can be seen. */
  shows(rect: Rect) {
    const { top, right, bottom, left } = this.inset;
    const from = this.toScreen(rect.x, rect.y);
    const to = this.toScreen(rect.x + rect.width, rect.y + rect.height);
    return from.x >= left && from.y >= top && to.x <= this.width - right && to.y <= this.height - bottom;
  }

  set(view: Partial<View>) {
    this.stop();
    this.put(this.allowed({ x: this.x, y: this.y, scale: this.scale, ...view }));
  }

  private put({ x, y, scale }: View) {
    this.x = x;
    this.y = y;
    this.scale = scale;
    this.emit();
  }

  /** The board cannot get lost: it never becomes smaller than the window, and its middle stays close when it is small. */
  private allowed({ x, y, scale }: View): View {
    const { home } = this;
    const near = Math.min(CLOSEST, Math.max(home.scale, scale));
    const freedom = Math.min(1, (near / home.scale - 1) * 2);
    const keep = (value: number, middle: number) => middle + (Math.min(SIZE, Math.max(0, value)) - middle) * freedom;
    return { x: keep(x, home.x), y: keep(y, home.y), scale: near };
  }

  /** Takes in a window of another size, or that something covers another part of it. */
  arrange(width: number, height: number, inset: Inset, home: View) {
    const { flight, isHome, middle } = this;
    const isFirst = this.width === 1;
    const isResized = width !== this.width || height !== this.height;
    const goesHome = flight ? flight.to === this.home : isHome;
    Object.assign(this, { width, height, inset, home });
    if (isFirst || (isResized && goesHome)) return this.set(home);
    if (isResized) return this.set({});
    // Nothing jumps on the screen when a receipt appears
    const now = this.middle;
    this.put({ x: this.x + (now.x - middle.x) / this.scale, y: this.y + (now.y - middle.y) / this.scale, scale: this.scale });
    if (flight) this.fly(goesHome ? home : flight.to, Math.max(200, flight.start + flight.ms - performance.now()), flight.arrived);
    else if (goesHome) this.fly(home, 320);
  }

  pan(dx: number, dy: number) {
    this.set({ x: this.x - dx / this.scale, y: this.y - dy / this.scale });
  }

  /** Zooms so that whatever is under this point of the screen stays there. */
  zoomAt(px: number, py: number, factor: number) {
    const before = this.toBoard(px, py);
    this.set({ scale: this.scale * factor });
    const after = this.toBoard(px, py);
    this.set({ x: this.x + before.x - after.x, y: this.y + before.y - after.y });
  }

  /** A view that shows this rectangle, with some space around it. */
  around(rect: Rect, closest = 24): View {
    const { top, right, bottom, left } = this.inset;
    const space = 1.5;
    const scale = Math.min(
      closest,
      (this.width - left - right) / (rect.width * space + 4),
      (this.height - top - bottom) / (rect.height * space + 4),
    );
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, scale };
  }

  stop() {
    if (this.flight) cancelAnimationFrame(this.flight.frame);
    this.flight = null;
  }

  /** Moves there smoothly. Calls back when it has arrived, but not if somebody interferes. */
  fly(target: View, ms = 700, arrived?: () => void) {
    this.stop();
    const from: View = { x: this.x, y: this.y, scale: this.scale };
    const to = target === this.home ? target : this.allowed(target);
    if (isStill() || document.visibilityState === "hidden") {
      this.put(to);
      arrived?.();
      return;
    }
    const flight: Flight = { to, start: performance.now(), ms, frame: 0, arrived };
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - flight.start) / ms));
      const e = ease(t);
      const scale = from.scale * (to.scale / from.scale) ** e;
      // While zooming, the way over the board has to follow the zoom. Otherwise the target runs away first.
      const zooms = Math.abs(Math.log(to.scale / from.scale)) > 0.01;
      const way = zooms ? (1 - from.scale / scale) / (1 - from.scale / to.scale) : e;
      if (t < 1) flight.frame = requestAnimationFrame(step);
      else this.flight = null;
      this.put(t < 1 ? { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way, scale } : to);
      if (t === 1) arrived?.();
    };
    flight.frame = requestAnimationFrame(step);
    this.flight = flight;
  }

  goHome(ms?: number) {
    this.fly(this.home, ms);
  }
}
