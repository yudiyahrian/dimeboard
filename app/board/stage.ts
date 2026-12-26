import { FREE, type Pixels, PLACES, placeOf, SIZE } from "../../shared/board";
import { type Inset, isStill, type View } from "../state/camera";
import type { Desk } from "../state/desk";
import { drawInk, type Ripple, RIPPLE_MS } from "./ink";
import { listen } from "./input";
import { CLASH, createRenderer, DRAFT, MINE, type Renderer } from "./renderer";

/** What a part of the page covers: the top, the bottom, or the left side. On phones, a "side" is at the bottom, and a "left" does not count. */
export type Covers = "top" | "bottom" | "side" | "left";

/** Puts the board on the screen and keeps it up to date. */
export class Stage {
  hover: { x: number; y: number } | null = null;
  private readonly renderer: Renderer;
  private readonly stops: (() => void)[] = [];
  private queued = 0;
  private focus = 0;
  private ripples: Ripple[] = [];
  /** The places where the drawing was when it was last shown. */
  private shown: number[] = [];
  private draftVersion = "";
  private meShown: string | null = null;
  private last = 0;

  constructor(
    private readonly root: HTMLElement,
    canvas: HTMLCanvasElement,
    private readonly inkCanvas: HTMLCanvasElement,
    /** The title of the page. It is printed on the board and moves with it. */
    private readonly print: HTMLElement,
    readonly desk: Desk,
  ) {
    const { board, draft, camera } = desk;
    this.renderer = createRenderer(canvas, this.invalidate);
    board.onPaint = (pixels, plot) => this.show(pixels, plot);
    this.show(null);

    const observer = new ResizeObserver(() => this.arrange());
    observer.observe(root);
    observer.observe(print);
    this.stops.push(
      () => observer.disconnect(),
      ...[board, draft, camera, desk].map((emitter) => emitter.subscribe(this.invalidate)),
      listen(this, inkCanvas),
      () => cancelAnimationFrame(this.queued),
      () => this.renderer.destroy(),
      () => (board.onPaint = () => {}),
    );
    void document.fonts?.ready.then(() => {
      this.arrange();
      this.invalidate();
    });
    this.arrange();
  }

  destroy() {
    for (const stop of this.stops) stop();
  }

  readonly invalidate = () => {
    this.queued ||= requestAnimationFrame(this.draw);
  };

  /** Finds out how much room there is, and gives the board and the print their place in it. */
  arrange() {
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    if (!width || !height) return;
    // On a phone held sideways, the title can be next to the board, but there is no room for the receipt next to the tools
    const isFlat = width > height * 1.12 && height < 480;
    const isWide = isFlat ? this.desk.mode === "look" : width >= 900 && width > height * 1.12;
    const { classList, style } = document.documentElement;
    classList.toggle("wide", isWide);
    classList.toggle("flat", isFlat);
    if (isWide) {
      const edge = Math.min(56, Math.max(36, height * 0.055));
      const column = Math.min(400, Math.max(250, width * 0.42));
      const side = Math.min(height - edge * 2, width - edge - 76 - column);
      this.base = { left: width - 76 - side, top: (height - side) / 2, side };
      this.printAt = { x: edge, y: this.base.top - 6 };
      style.setProperty("--column", `${this.base.left - edge}px`);
      this.trimPrint(height - Math.max(20, Math.min(56, height * 0.055)) - 50 - 16);
    } else {
      const top = 20 + this.print.offsetHeight + 34;
      const side = Math.max(160, Math.min(width - 56, height - top - 88));
      this.base = { left: (width - side) / 2 + 8, top, side };
      this.printAt = { x: 20, y: 20 };
    }
    const inset = this.covered(isWide, height);
    const place = [width, height, ...Object.values(inset), ...Object.values(this.base)].join();
    if (place === this.arranged) return;
    this.arranged = place;
    this.desk.camera.arrange(width, height, inset, this.wholeBoard(width, height, inset));
    this.invalidate();
  }

  /** Leaves out those of the newest drawings that would be behind the buttons. */
  private trimPrint(bottom: number) {
    for (const part of this.print.querySelectorAll<HTMLElement>(".newest h2, .newest li")) {
      const isHeading = part.tagName === "H2";
      part.classList.toggle("no-room", this.printAt.y + part.offsetTop + part.offsetHeight + (isHeading ? 56 : 0) > bottom);
    }
  }

  /** How much of the window the receipt and the tools cover. */
  private covered(isWide: boolean, height: number): Inset {
    const inset = { top: 0, right: 0, bottom: 0, left: 0 };
    for (const element of this.root.querySelectorAll<HTMLElement>("[data-covers]")) {
      // Not where it is at this moment, but where it will be once it has slid in
      const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = element;
      const { covers } = element.dataset as { covers: Covers };
      if (!offsetWidth) continue;
      if (covers === "top") inset.top = Math.max(inset.top, offsetTop + offsetHeight);
      else if (isWide && covers !== "bottom") inset.left = Math.max(inset.left, offsetLeft + offsetWidth);
      else if (covers !== "left") inset.bottom = Math.max(inset.bottom, height - offsetTop);
    }
    return inset;
  }

  /** The whole board, next to the title if it can be there, and otherwise in the part of the window that is free. */
  private wholeBoard(width: number, height: number, inset: Inset): View {
    let { left, top, side } = this.base;
    const right = width - inset.right;
    const bottom = height - inset.bottom;
    if (left < inset.left || top < inset.top || left + side > right || top + side > bottom) {
      side = Math.max(80, Math.min(side, right - inset.left - 60, bottom - inset.top - 60));
      left = (inset.left + right - side) / 2;
      top = (inset.top + bottom - side) / 2;
    }
    const scale = side / SIZE;
    return { x: ((inset.left + right) / 2 - left) / scale, y: ((inset.top + bottom) / 2 - top) / scale, scale };
  }

  /** Where the board is when nothing covers it. */
  private base = { left: 0, top: 0, side: SIZE };
  private printAt = { x: 0, y: 0 };
  private arranged = "";

  private show(pixels: Pixels | null, plot?: Parameters<Desk["select"]>[0]) {
    if (pixels) for (const pixel of pixels) this.touch(placeOf(pixel));
    else for (let place = 0; place < PLACES; place++) this.touch(place);
    if (plot && plot.paid !== "house" && !isStill()) this.ripples.push({ plot, start: performance.now() });
    this.invalidate();
  }

  private touch(place: number) {
    const { board, draft, busy } = this.desk;
    const color = draft.pixels.get(place);
    const under = board.colors[place];
    const mine = board.mine[place];
    // While paying, the news about it may arrive before the answer
    const isTaken = color && under !== FREE && !mine && !busy;
    const marks = (color ? DRAFT : 0) | (isTaken ? CLASH : 0) | (mine ? MINE : 0);
    this.renderer.set(place, color ?? under, marks);
  }

  private syncDraft() {
    const { board, draft, busy } = this.desk;
    if (board.me.places !== this.meShown) {
      this.meShown = board.me.places;
      for (let place = 0; place < PLACES; place++) if (board.colors[place] !== FREE) this.touch(place);
    }
    const version = `${draft.getVersion()} ${busy}`;
    if (version === this.draftVersion) return;
    this.draftVersion = version;
    for (const place of this.shown) this.touch(place);
    this.shown = [...draft.pixels.keys()];
    for (const place of this.shown) this.touch(place);
  }

  private readonly draw = (now: number) => {
    this.queued = 0;
    const { camera, mode } = this.desk;
    const passed = Math.min(64, now - this.last);
    this.last = now;
    this.syncDraft();

    const target = mode === "draw" ? 1 : 0;
    if (this.focus !== target) {
      const step = isStill() ? 1 : passed / 260;
      this.focus = target > this.focus ? Math.min(target, this.focus + step) : Math.max(target, this.focus - step);
      this.invalidate();
    }
    this.ripples = this.ripples.filter(({ start }) => now - start < RIPPLE_MS);
    if (this.ripples.length) this.invalidate();

    const ratio = Math.min(3, devicePixelRatio || 1);
    const { x, y, scale, width, height } = camera;
    this.renderer.draw({ x, y, scale, width, height, ratio, focus: this.focus, middle: camera.toScreen(x, y) });
    drawInk(this.inkCanvas, { camera, desk: this.desk, hover: this.hover, ripples: this.ripples, now }, ratio);
    this.movePrint();
  };

  private movePrint() {
    const { camera } = this.desk;
    const { left, top, side } = this.base;
    const scale = side / SIZE;
    const zoom = camera.scale / scale;
    // Where the title is on the board, counted in pixels of the board
    const at = camera.toScreen((this.printAt.x - left) / scale, (this.printAt.y - top) / scale);
    this.print.style.transform = `translate(${at.x}px, ${at.y}px) scale(${zoom})`;
    // Otherwise its links could be reached with the keyboard although nobody sees them
    this.print.style.visibility = zoom > 1.9 ? "hidden" : "";
  }
}
