import { COVERED, FREE, MOST, placeAt, SIZE } from "../../shared/board";
import { COLOR_NAMES } from "../../shared/palette";
import { isStill } from "../state/camera";
import { line } from "../state/draft";
import type { Stage } from "./stage";

/** Below this, a finger could not hit a single pixel. */
const SMALLEST_TO_PAINT = 5;
const COMFORT = 18;

type Point = { x: number; y: number };
type Gesture =
  | { kind: "pan"; speed: Point; time: number }
  | { kind: "pinch"; distance: number; middle: Point }
  | { kind: "paint"; from: Point; since: number; begun: boolean; complained: boolean }
  | { kind: "move"; from: Point; stamp: Point | null };

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && target.closest("input:not([type=range]):not([type=radio]):not([type=checkbox]), textarea, select, dialog") !== null;

/** Everything that mouse, fingers and keys do to the board. */
export function listen(stage: Stage, canvas: HTMLCanvasElement): () => void {
  const { desk } = stage;
  const { camera, draft, board } = desk;
  const pointers = new Map<number, Point>();
  let gesture: Gesture | null = null;
  let down: Point = { x: 0, y: 0 };
  let downAt = 0;
  let moved = false;
  let lastTap = { x: 0, y: 0, time: -1000 };
  let hand = false;
  let handUsed = false;
  let gliding = 0;

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const cellAt = ({ x, y }: Point): Point => {
    const at = camera.toBoard(x, y);
    return { x: Math.floor(at.x), y: Math.floor(at.y) };
  };
  const isOnBoard = ({ x, y }: Point) => x >= 0 && y >= 0 && x < SIZE && y < SIZE;

  // Painting

  function dab(cell: Point): "done" | "taken" | "full" {
    const start = Math.floor((desk.size - 1) / 2);
    let result: "done" | "taken" | "full" = "done";
    for (let v = 0; v < desk.size; v++) {
      for (let u = 0; u < desk.size; u++) {
        const at = { x: cell.x - start + u, y: cell.y - start + v };
        if (!isOnBoard(at)) continue;
        const outcome = draft.set(placeAt(at.x, at.y), desk.tool === "eraser" ? FREE : desk.color);
        if (outcome !== "done") result = outcome;
      }
    }
    return result;
  }

  function complain(outcome: "done" | "taken" | "full") {
    if (outcome === "taken") desk.say("These pixels belong to somebody else.");
    if (outcome === "full") desk.say(`One order can have ${MOST.toLocaleString("en-US")} pixels at most.`);
  }

  function pick(cell: Point) {
    if (!isOnBoard(cell)) return;
    const place = placeAt(cell.x, cell.y);
    const color = draft.pixels.get(place) ?? board.colors[place];
    if (color === FREE || color === COVERED) return desk.say("There is no color here. Pick one from a pixel that is painted.");
    desk.set({ color, tool: "pen" });
    desk.speak(COLOR_NAMES[color]);
  }

  function paintTo(gesture: Extract<Gesture, { kind: "paint" }>, to: Point) {
    if (!gesture.begun) {
      gesture.begun = true;
      draft.begin();
    }
    for (const [x, y] of line(gesture.from.x, gesture.from.y, to.x, to.y)) {
      const outcome = dab({ x, y });
      if (outcome !== "done" && !gesture.complained) {
        gesture.complained = true;
        complain(outcome);
      }
    }
    gesture.from = to;
  }

  function begin(event: PointerEvent, point: Point): Gesture {
    const pan: Gesture = { kind: "pan", speed: { x: 0, y: 0 }, time: event.timeStamp };
    if (desk.mode === "look" || event.button === 1 || event.button === 2 || hand || desk.busy) return pan;
    if (desk.stamp) return { kind: "move", from: point, stamp: { x: desk.stamp.x, y: desk.stamp.y } };
    if (desk.tool === "move") {
      draft.begin();
      return { kind: "move", from: point, stamp: null };
    }
    if (camera.scale < SMALLEST_TO_PAINT || desk.tool === "pick" || event.altKey) return pan;
    const gesture: Gesture = { kind: "paint", from: cellAt(point), since: event.timeStamp, begun: false, complained: false };
    // A finger may be the first of two that want to zoom, so it has to show what it wants first
    if (event.pointerType !== "touch") paintTo(gesture, gesture.from);
    return gesture;
  }

  function end(event: PointerEvent, point: Point) {
    const isTap = !moved && event.timeStamp - downAt < 600;
    if (gesture?.kind === "paint") {
      if (!gesture.begun && isTap) paintTo(gesture, gesture.from);
      draft.finish();
    } else if (gesture?.kind === "move") {
      if (!gesture.stamp) draft.finish();
    } else if (gesture?.kind === "pan") {
      if (isTap) tap(event, point);
      else if (event.timeStamp - gesture.time < 60) glide(gesture.speed);
    }
    gesture = null;
  }

  function tap(event: PointerEvent, point: Point) {
    const cell = cellAt(point);
    const isSecond = event.timeStamp - lastTap.time < 320 && Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < 24;
    lastTap = { ...point, time: isSecond ? -1000 : event.timeStamp };
    if (event.button === 2) return;
    if (desk.mode === "draw" && !desk.busy) {
      if (desk.tool === "pick" || event.altKey) return pick(cell);
      if (camera.scale < SMALLEST_TO_PAINT) zoomTo(point, COMFORT / camera.scale);
      return;
    }
    if (isSecond) return zoomTo(point, 3);
    if (isOnBoard(cell) && board.colors[placeAt(cell.x, cell.y)] !== FREE) void desk.open(placeAt(cell.x, cell.y));
    else if (desk.selected) desk.select(null);
  }

  function zoomTo(point: Point, factor: number) {
    const at = camera.toBoard(point.x, point.y);
    const scale = Math.min(48, camera.scale * factor);
    // What was tapped stays under the finger
    const left = 1 - camera.scale / scale;
    camera.fly({ x: camera.x + (at.x - camera.x) * left, y: camera.y + (at.y - camera.y) * left, scale }, 450);
  }

  /** Lets go of the board like of a sheet of paper on a table. */
  function glide(speed: Point) {
    if (isStill() || Math.hypot(speed.x, speed.y) < 0.15) return;
    let before = performance.now();
    const step = (now: number) => {
      const passed = Math.min(40, now - before);
      before = now;
      const slower = Math.exp(-passed / 220);
      speed = { x: speed.x * slower, y: speed.y * slower };
      camera.pan(speed.x * passed, speed.y * passed);
      gliding = Math.hypot(speed.x, speed.y) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    gliding = requestAnimationFrame(step);
  }

  function stopGliding() {
    cancelAnimationFrame(gliding);
    gliding = 0;
  }

  // Pointers

  function pinchOf() {
    const [a, b] = [...pointers.values()];
    return { distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }

  function showCursor() {
    const isHand = hand || desk.mode === "look" || gesture?.kind === "pan";
    const over = stage.hover && desk.mode === "look" && !gesture && board.colors[placeAt(stage.hover.x, stage.hover.y)] !== FREE;
    canvas.style.cursor = over ? "pointer" : isHand ? (gesture ? "grabbing" : "grab") : desk.stamp || desk.tool === "move" ? "move" : "crosshair";
  }

  const onDown = (event: PointerEvent) => {
    if (event.button > 2) return;
    stopGliding();
    camera.stop();
    canvas.setPointerCapture(event.pointerId);
    // The frame around the focus is for people who come with the keyboard
    canvas.dataset.touched = "";
    canvas.focus({ preventScroll: true });
    const point = pointOf(event);
    pointers.set(event.pointerId, point);
    if (desk.cursor) desk.set({ cursor: null });
    if (pointers.size === 1) {
      down = point;
      downAt = event.timeStamp;
      moved = false;
      handUsed ||= hand;
      gesture = begin(event, point);
    } else if (pointers.size === 2) {
      if (gesture?.kind === "paint") {
        if (event.timeStamp - gesture.since < 250) draft.cancel();
        else draft.finish();
      }
      if (gesture?.kind === "move" && !gesture.stamp) draft.finish();
      moved = true;
      gesture = { kind: "pinch", ...pinchOf() };
    }
    showCursor();
  };

  const onMove = (event: PointerEvent) => {
    const point = pointOf(event);
    const before = pointers.get(event.pointerId);
    if (!before) {
      if (event.pointerType === "touch") return;
      const cell = cellAt(point);
      const next = isOnBoard(cell) ? cell : null;
      if (next?.x === stage.hover?.x && next?.y === stage.hover?.y) return;
      stage.hover = next;
      if (desk.cursor && next) desk.set({ cursor: null });
      showCursor();
      stage.invalidate();
      return;
    }
    pointers.set(event.pointerId, point);
    if (Math.hypot(point.x - down.x, point.y - down.y) > (event.pointerType === "touch" ? 8 : 4)) moved = true;

    if (gesture?.kind === "pinch" && pointers.size >= 2) {
      const now = pinchOf();
      camera.pan(now.middle.x - gesture.middle.x, now.middle.y - gesture.middle.y);
      camera.zoomAt(now.middle.x, now.middle.y, now.distance / gesture.distance);
      gesture = { kind: "pinch", ...now };
    } else if (gesture?.kind === "pan" && moved) {
      const passed = Math.max(1, event.timeStamp - gesture.time);
      const dx = point.x - before.x;
      const dy = point.y - before.y;
      camera.pan(dx, dy);
      gesture.speed = { x: gesture.speed.x * 0.4 + (dx / passed) * 0.6, y: gesture.speed.y * 0.4 + (dy / passed) * 0.6 };
      gesture.time = event.timeStamp;
    } else if (gesture?.kind === "paint") {
      if (event.pointerType === "touch" && !gesture.begun && !moved && event.timeStamp - gesture.since < 140) return;
      const steps = event.getCoalescedEvents?.() ?? [];
      for (const step of steps.length ? steps : [event]) paintTo(gesture, cellAt(pointOf(step)));
      stage.hover = event.pointerType === "touch" ? null : cellAt(point);
    } else if (gesture?.kind === "move") {
      const dx = Math.round((point.x - gesture.from.x) / camera.scale);
      const dy = Math.round((point.y - gesture.from.y) / camera.scale);
      if (gesture.stamp) desk.changeStamp({ x: gesture.stamp.x + dx, y: gesture.stamp.y + dy });
      else draft.moveBy(dx, dy);
    }
  };

  const onUp = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    if (gesture?.kind === "pinch") {
      // One finger that stays may go on moving the board, but it must not paint
      gesture = pointers.size === 1 ? { kind: "pan", speed: { x: 0, y: 0 }, time: event.timeStamp } : null;
    } else if (pointers.size === 0) end(event, pointOf(event));
    showCursor();
  };

  const onCancel = (event: PointerEvent) => {
    pointers.delete(event.pointerId);
    if (gesture?.kind === "paint" || (gesture?.kind === "move" && !gesture.stamp)) draft.cancel();
    gesture = null;
    showCursor();
  };

  const onLeave = () => {
    if (!stage.hover || pointers.size) return;
    stage.hover = null;
    stage.invalidate();
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    stopGliding();
    const point = pointOf(event);
    const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    // Browsers report pinching on a touchpad as a wheel with the control key
    const speed = event.ctrlKey ? 0.01 : 0.0016;
    camera.zoomAt(point.x, point.y, Math.exp(-Math.max(-240, Math.min(240, event.deltaY * lines)) * speed));
  };

  // Keys

  const STEPS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

  function describe({ x, y }: Point) {
    const place = placeAt(x, y);
    const draftColor = draft.pixels.get(place);
    const color = board.colors[place];
    const what = draftColor
      ? `${COLOR_NAMES[draftColor]}, not bought yet`
      : color === FREE
        ? "free"
        : color === COVERED
          ? "covered"
          : `${COLOR_NAMES[color]}, ${board.mine[place] ? "yours" : "sold"}`;
    return `${x}, ${y}: ${what}`;
  }

  function walk(dx: number, dy: number) {
    if (desk.stamp) {
      desk.changeStamp({ x: desk.stamp.x + dx, y: desk.stamp.y + dy });
      return desk.follow();
    }
    if (desk.mode === "draw" && desk.tool === "move" && draft.size) {
      draft.begin();
      draft.moveBy(dx, dy);
      draft.finish();
      return desk.follow();
    }
    const keep = (n: number) => Math.max(0, Math.min(SIZE - 1, n));
    const from = desk.cursor ?? { x: keep(Math.floor(camera.x)), y: keep(Math.floor(camera.y)) };
    const cursor = desk.cursor ? { x: keep(from.x + dx), y: keep(from.y + dy) } : from;
    desk.set({ cursor });
    desk.speak(describe(cursor));
    if (camera.scale < COMFORT / 2) return camera.fly({ x: cursor.x + 0.5, y: cursor.y + 0.5, scale: COMFORT });
    // The board follows when the cursor comes close to the edge
    const { inset, width, height } = camera;
    const at = camera.toScreen(cursor.x + 0.5, cursor.y + 0.5);
    const room = Math.max(40, camera.scale * 1.5);
    const push = (n: number, low: number, high: number) => (n < low + room ? low + room - n : n > high - room ? high - room - n : 0);
    camera.pan(push(at.x, inset.left, width - inset.right), push(at.y, inset.top, height - inset.bottom));
  }

  function act() {
    if (desk.stamp) return desk.placeStamp();
    const { cursor } = desk;
    if (!cursor) return walk(0, 0);
    if (desk.mode === "look") {
      const place = placeAt(cursor.x, cursor.y);
      if (board.colors[place] !== FREE) void desk.open(place);
      return;
    }
    if (desk.tool === "pick") return pick(cursor);
    if (desk.tool === "move" || desk.busy) return;
    draft.begin();
    const outcome = dab(cursor);
    draft.finish();
    if (outcome === "done") desk.speak(describe(cursor));
    else complain(outcome);
  }

  const middle = () => camera.toScreen(camera.x, camera.y);
  const zoomBy = (factor: number) => zoomTo(middle(), factor);

  const onKey = (event: KeyboardEvent) => {
    if (isTyping(event.target) || document.querySelector("dialog[open]")) return;
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const isDrawing = desk.mode === "draw" && !desk.busy;
    const onCanvas = event.target === canvas || event.target === document.body;

    if (isDrawing && !desk.stamp && command && !event.altKey && (key === "z" || key === "y")) {
      if (key === "y" || event.shiftKey) draft.redo();
      else draft.undo();
      return event.preventDefault();
    }
    if (command || event.altKey) return;

    if (onCanvas && STEPS[key]) {
      const [dx, dy] = STEPS[key];
      const far = event.shiftKey ? 10 : 1;
      walk(dx * far, dy * far);
    } else if (onCanvas && key === "Enter") act();
    else if (onCanvas && key === " ") {
      if (!event.repeat) {
        hand = true;
        handUsed = false;
        showCursor();
      }
    } else if (key === "+" || key === "=") zoomBy(1.6);
    else if (key === "-") zoomBy(1 / 1.6);
    else if (key === "0") camera.goHome();
    else if (key === "Escape") {
      if (desk.stamp) desk.dropStamp();
      else if (desk.mode === "draw") desk.stopDrawing();
      else if (desk.selected) desk.select(null);
      else if (desk.cursor) desk.set({ cursor: null });
      else return;
    } else if (isDrawing && !desk.stamp && key in TOOLS) desk.set({ tool: TOOLS[key] });
    else if (isDrawing && key === "[") desk.set({ size: Math.max(1, desk.size - 1) });
    else if (isDrawing && key === "]") desk.set({ size: Math.min(4, desk.size + 1) });
    else return;
    event.preventDefault();
  };

  const TOOLS = { p: "pen", e: "eraser", c: "pick", m: "move" } as Record<string, "pen" | "eraser" | "pick" | "move">;

  const onKeyUp = (event: KeyboardEvent) => {
    if (event.key !== " " || !hand) return;
    hand = false;
    showCursor();
    if (!handUsed) act();
  };

  const onMenu = (event: Event) => event.preventDefault();
  const onFocus = () => {
    if (canvas.dataset.touched === undefined && canvas.matches(":focus-visible") && !desk.cursor) walk(0, 0);
  };
  const onBlur = () => delete canvas.dataset.touched;

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", onMenu);
  canvas.addEventListener("focus", onFocus);
  canvas.addEventListener("blur", onBlur);
  addEventListener("keydown", onKey);
  addEventListener("keyup", onKeyUp);
  const stopWatching = desk.subscribe(showCursor);
  showCursor();
  return () => {
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onCancel);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("contextmenu", onMenu);
    canvas.removeEventListener("focus", onFocus);
    canvas.removeEventListener("blur", onBlur);
    removeEventListener("keydown", onKey);
    removeEventListener("keyup", onKeyUp);
    stopWatching();
    stopGliding();
  };
}
