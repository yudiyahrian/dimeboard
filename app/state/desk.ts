import { COIN, coinsFor, FREE, MOST, type Plot, placeAt, PRICE, SIZE } from "../../shared/board";
import { write } from "../tools/letters";
import { type Picture, type Source, toPixels } from "../tools/picture";
import { connect, findWallets, payWith, signText, type Wallet } from "../tools/wallet";
import { Problem } from "./api";
import type { Camera, Rect, View } from "./camera";
import { type Draft, findRoom } from "./draft";
import { Emitter } from "./emitter";
import type { BoardModel } from "./model";
import type { Purse } from "./purse";
import { recall, remember } from "./storage";

export type Tool = "pen" | "eraser" | "pick" | "move";

/** Text or a picture that still follows its settings and can be moved around before it becomes part of the drawing. */
export type Stamp = { x: number; y: number; picture: Picture | null; isMoved: boolean } & (
  | { kind: "text"; text: string; size: number }
  | { kind: "picture"; source: Source; width: number; blend: boolean; cutOut: boolean }
);

/** How large one pixel has to be to draw comfortably. */
const COMFORT = 18;

/** Everything about the page that is not the board itself: what the visitor is doing right now. */
export class Desk extends Emitter {
  mode: "look" | "draw" = "look";
  tool: Tool = "pen";
  color = 10;
  size = 1;
  stamp: Stamp | null = null;
  /** The drawing whose receipt is open. */
  selected: Plot | null = null;
  /** The drawing that has just been bought, so that its receipt gets stamped. */
  fresh: number | null = null;
  dialog: "how" | "mine" | null = null;
  /** On phones, the receipt covers the board, so it only opens when it is asked for. */
  isReceiptOpen = false;
  /** What could be seen before it opened, if the drawing had to move for it. */
  private viewBefore: View | null = null;
  /** The pixel that the keyboard is on. */
  cursor: { x: number; y: number } | null = null;

  title = recall("title") ?? "";
  link = recall("link") ?? "";
  pay: "coins" | "usdc" = "coins";
  wallets: Wallet[] | null = null;
  wallet: Wallet | null = null;
  busy: "wallet" | "paying" | null = null;
  problem: Problem | null = null;

  /** A short message that disappears by itself. */
  note: { text: string; id: number } | null = null;
  /** For screen readers only. */
  spoken = "";
  private noteTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly board: BoardModel,
    readonly draft: Draft,
    readonly camera: Camera,
    readonly purse: Purse,
  ) {
    super();
  }

  /** How many coins can be spent now: what somebody has, but not more than is allowed on one day. */
  get coins() {
    return Math.min(this.purse.coins, this.board.me.coins);
  }

  set(change: Partial<Pick<Desk, "tool" | "color" | "size" | "dialog" | "isReceiptOpen" | "cursor" | "title" | "link" | "pay" | "wallet">>) {
    Object.assign(this, change);
    if (change.color && this.stamp?.kind === "text") this.changeStamp({});
    // Like the drawing itself, both are still there after a visit to the arcade
    if (change.title !== undefined) remember("title", change.title || null);
    if (change.link !== undefined) remember("link", change.link || null);
    this.emit();
  }

  say(text: string) {
    clearTimeout(this.noteTimer);
    this.note = { text, id: (this.note?.id ?? 0) + 1 };
    this.noteTimer = setTimeout(() => {
      this.note = null;
      this.emit();
    }, 5000);
    this.emit();
  }

  speak(text: string) {
    this.spoken = text;
    this.emit();
  }

  // Looking at a drawing

  async open(place: number) {
    try {
      const plot = await this.board.api.plotAt(place);
      if (plot) this.select(plot);
      else this.say("This drawing was covered by the owner of the site.");
    } catch (error) {
      this.say((error as Error).message);
    }
  }

  /** Brings a part of the board into view. The cursor of the keyboard does not stay behind somewhere else. */
  private show(rect: Rect, closest?: number) {
    const { camera, cursor } = this;
    const isInside = cursor && cursor.x >= rect.x && cursor.y >= rect.y && cursor.x < rect.x + rect.width && cursor.y < rect.y + rect.height;
    if (cursor && !isInside) this.set({ cursor: null });
    camera.fly(camera.around(rect, closest));
  }

  select(plot: Plot | null, fly = true) {
    this.selected = plot;
    if (plot?.id !== this.fresh) this.fresh = null;
    this.dialog = null;
    this.emit();
    // The page makes room for the receipt first
    if (plot && fly) requestAnimationFrame(() => this.show(plot, 20));
  }

  // Drawing

  startDrawing(near?: Plot) {
    if (this.mode === "draw") return;
    this.mode = "draw";
    this.selected = null;
    this.dialog = null;
    this.problem = null;
    this.isReceiptOpen = false;
    this.tool = "pen";
    this.emit();
    void this.board.refreshMe();
    // Which places are free is only known when the board is there
    void this.board.arrival.then(() => requestAnimationFrame(() => this.mode === "draw" && this.goToWork(near)));
  }

  private goToWork(near?: Plot) {
    const { camera, draft, board } = this;
    const target = draft.frame() ?? near;
    if (target) return this.show(target);
    const x = Math.floor(camera.x);
    const y = Math.floor(camera.y);
    const inside = x >= 0 && y >= 0 && x < SIZE && y < SIZE;
    if (camera.scale >= COMFORT / 2 && inside && board.colors[placeAt(x, y)] === FREE) {
      if (camera.scale < COMFORT) camera.fly({ x: camera.x, y: camera.y, scale: COMFORT });
      return;
    }
    // Somewhere with neighbors but with enough room
    const room = findRoom(board.colors, 32, 32, { x: camera.x, y: camera.y }) ?? { x: 484, y: 484 };
    camera.fly({ x: room.x + 16, y: room.y + 16, scale: COMFORT }, 1100);
  }

  stopDrawing() {
    if (this.busy) return;
    this.dropStamp();
    this.mode = "look";
    this.isReceiptOpen = false;
    this.cursor = null;
    this.emit();
  }

  /** On a phone, the receipt lies on top of the tools and is higher than them. The drawing stays in sight above it. */
  openReceipt() {
    const { camera, draft } = this;
    const { x, y, scale } = camera;
    this.viewBefore = null;
    this.set({ isReceiptOpen: true });
    // The page makes room for the receipt first
    requestAnimationFrame(() => {
      const frame = draft.frame();
      if (!frame || camera.shows(frame) || camera.height - camera.inset.top - camera.inset.bottom < 100) return;
      this.viewBefore = { x, y, scale };
      this.show(frame, scale);
    });
  }

  closeReceipt() {
    const { viewBefore } = this;
    this.set({ isReceiptOpen: false });
    if (viewBefore) requestAnimationFrame(() => this.camera.fly(viewBefore, 400));
  }

  findSpot() {
    const frame = this.draft.frame();
    if (!frame) return;
    const spot = findRoom(this.board.colors, frame.width, frame.height, { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
    if (!spot) return this.say("There is no free spot of this size left. Make your drawing smaller.");
    this.draft.begin();
    this.draft.moveBy(spot.x - frame.x, spot.y - frame.y);
    this.draft.finish();
    this.show({ ...frame, ...spot });
  }

  // Text and pictures

  addText() {
    this.dropStamp();
    const { x, y } = this.camera;
    this.beginStamp({ kind: "text", text: "Hi", size: 1, x, y, picture: null, isMoved: false });
  }

  addPicture(source: Source) {
    this.startDrawing();
    this.dropStamp();
    const { x, y } = this.camera;
    // A size that the visitor can pay for, but not so small that nobody knows what it is
    const affordable = this.pay === "coins" ? Math.min(MOST, (this.coins * COIN) / PRICE) : MOST;
    const width = Math.min(source.width, 64, Math.max(16, this.widest(source, affordable)));
    this.beginStamp({ kind: "picture", source, width, blend: false, cutOut: false, x, y, picture: null, isMoved: false });
  }

  /** The widest this picture can be without having too many pixels. */
  widest(source: Source, most = MOST) {
    return Math.min(SIZE, Math.max(1, Math.floor(Math.sqrt((most * source.width) / source.height))));
  }

  private beginStamp(stamp: Stamp) {
    this.stamp = stamp;
    this.draft.begin();
    this.changeStamp({});
  }

  /** Changes text, size or place. The middle of it stays where it is, unless something is in the way there. */
  changeStamp(change: Partial<{ text: string; size: number; width: number; blend: boolean; cutOut: boolean; x: number; y: number }>) {
    const { stamp } = this;
    if (!stamp) return;
    Object.assign(stamp, change);
    if ("x" in change) stamp.isMoved = true;
    else {
      stamp.picture = stamp.kind === "text" ? write(stamp.text, this.color, stamp.size) : toPixels(stamp.source, stamp);
      if (stamp.picture) {
        const { width, height } = stamp.picture;
        const room = stamp.isMoved ? null : this.draft.findRoom(width, height, stamp);
        if (room) Object.assign(stamp, { x: room.x + width / 2, y: room.y + height / 2 });
        this.follow();
      }
    }
    this.layStamp();
    this.emit();
  }

  /** Keeps what is being moved or resized in sight. */
  follow() {
    requestAnimationFrame(() => {
      const { stamp, draft, camera } = this;
      const { width, height } = stamp?.picture ?? {};
      const frame = stamp && width && height ? { x: stamp.x - width / 2, y: stamp.y - height / 2, width, height } : draft.frame();
      if (frame && (camera.scale < 5 || !camera.shows(frame))) camera.fly(camera.around(frame, Math.max(12, camera.scale)), 450);
    });
  }

  private layStamp() {
    const { stamp, draft } = this;
    const picture = stamp?.picture ?? { width: 1, height: 1, colors: new Uint8Array(1) };
    if (stamp) draft.lay(picture, stamp.x - picture.width / 2, stamp.y - picture.height / 2);
  }

  placeStamp() {
    if (!this.stamp) return;
    this.stamp = null;
    this.draft.finish();
    this.tool = "move";
    this.emit();
  }

  dropStamp() {
    if (!this.stamp) return;
    this.stamp = null;
    this.draft.cancel();
    this.emit();
  }

  // Buying

  async lookForWallets() {
    this.wallets = await findWallets();
    this.wallet = this.wallets.find(({ id }) => id === this.wallet?.id) ?? (this.wallets.length === 1 ? this.wallets[0] : null);
    this.emit();
  }

  async buy() {
    if (this.busy || !this.draft.size) return;
    this.placeStamp();
    this.problem = null;
    const { draft, board, pay, wallet, purse } = this;
    const { fresh, taken } = draft.sorted();
    if (taken.length) return;
    const pixels = draft.packed();
    this.busy = pay === "usdc" && fresh ? "wallet" : "paying";
    this.emit();
    try {
      let money: Parameters<typeof board.api.paint>[1] = "coins";
      if (pay === "usdc" && fresh) {
        if (!wallet) throw new Problem("wallet", "Choose the wallet that you want to pay with.");
        money = payWith(wallet, await connect(wallet), fresh);
      }
      const { plot, bought } = await board.api.paint({ pixels, title: this.title, link: this.link }, money, () => {
        this.busy = "paying";
        this.emit();
      });
      if (pay === "coins") purse.take(coinsFor(bought));
      board.paintNow(pixels, plot);
      draft.bought();
      this.busy = null;
      this.set({ title: "", link: "" });
      this.mode = "look";
      this.isReceiptOpen = false;
      this.fresh = plot?.id ?? null;
      this.select(plot);
      if (!plot) this.say("Repainted.");
      void board.refreshMe();
    } catch (error) {
      this.busy = null;
      this.problem = error instanceof Problem ? error : new Problem("broken", "Something went wrong. Try again in a moment.");
      if (error !== this.problem) console.error(error);
      this.isReceiptOpen = true;
      this.emit();
      void board.refreshMe();
    }
  }

  /** Lets this browser repaint what a wallet has paid for. */
  async addWallet(wallet: Wallet) {
    const { api } = this.board;
    const address = await connect(wallet);
    this.board.setMe(await api.addWallet(address, (message) => signText(wallet, address, message)));
  }
}
