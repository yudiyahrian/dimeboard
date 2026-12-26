import { FREE, type Plot, placeAt, SIZE } from "../../shared/board";
import { PALETTE } from "../../shared/palette";
import type { Camera } from "../state/camera";
import type { Desk } from "../state/desk";

const FONT = '"National Park Variable", system-ui, sans-serif';
const SILVER = "#dfe5ee";

/** A ring that spreads from a drawing that somebody has just bought. */
export interface Ripple {
  plot: Plot;
  start: number;
}

export const RIPPLE_MS = 2200;

interface Scene {
  camera: Camera;
  desk: Desk;
  hover: { x: number; y: number } | null;
  ripples: Ripple[];
  now: number;
}

/** Draws what is printed around the board and what lies on top of it: numbers, frames and the cursor. */
export function drawInk(canvas: HTMLCanvasElement, { camera, desk, hover, ripples, now }: Scene, ratio: number) {
  const context = canvas.getContext("2d")!;
  const wide = Math.round(camera.width * ratio);
  const tall = Math.round(camera.height * ratio);
  if (canvas.width !== wide || canvas.height !== tall) {
    canvas.width = wide;
    canvas.height = tall;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, camera.width, camera.height);
  drawEdge(context, camera);
  if (camera.scale >= 44) drawNumbers(context, camera, desk);

  const { selected } = desk;
  if (selected) drawFrame(context, camera, selected, SILVER);
  const frame = desk.mode === "draw" && camera.scale <= 2.5 ? desk.draft.frame() : null;
  if (frame) drawFrame(context, camera, frame, "#ffffff");
  drawCursor(context, camera, desk, hover);
  for (const ripple of ripples) drawRipple(context, camera, ripple, now);
}

/** The printed line around the holes, with a number every now and then. */
function drawEdge(context: CanvasRenderingContext2D, camera: Camera) {
  const from = camera.toScreen(0, 0);
  const to = camera.toScreen(SIZE, SIZE);
  if (to.x < -40 || to.y < -40 || from.x > camera.width + 40 || from.y > camera.height + 40) return;
  const gap = 5;
  context.strokeStyle = SILVER;
  context.globalAlpha = 0.55;
  context.lineWidth = 1.5;
  context.beginPath();
  context.roundRect(from.x - gap, from.y - gap, to.x - from.x + gap * 2, to.y - from.y + gap * 2, 4);
  context.stroke();

  const step = [1, 5, 10, 50, 100, 250].find((n) => n * camera.scale >= 46) ?? 500;
  context.globalAlpha = 0.8;
  context.fillStyle = SILVER;
  context.font = `500 11px ${FONT}`;
  const first = camera.toBoard(-20, -20);
  const last = camera.toBoard(camera.width + 20, camera.height + 20);
  context.textAlign = "center";
  context.textBaseline = "bottom";
  for (let n = Math.max(0, Math.ceil(first.x / step) * step); n < Math.min(SIZE, last.x); n += step)
    context.fillText(String(n), camera.toScreen(n + 0.5, 0).x + (n === 0 ? 1 : 0), from.y - gap - 4);
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let n = Math.max(0, Math.ceil(first.y / step) * step); n < Math.min(SIZE, last.y); n += step)
    if (n > 0) context.fillText(String(n), from.x - gap - 5, camera.toScreen(0, n + 0.5).y);
  context.globalAlpha = 1;
}

/** Every empty hole says where it is, like the years in a coin folder. */
function drawNumbers(context: CanvasRenderingContext2D, camera: Camera, { board, draft }: Desk) {
  const from = camera.toBoard(0, 0);
  const to = camera.toBoard(camera.width, camera.height);
  context.globalAlpha = Math.min(1, (camera.scale - 44) / 10) * 0.6;
  context.fillStyle = "#a9bde0";
  context.font = `500 ${Math.min(13, camera.scale * 0.2)}px ${FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (let y = Math.max(0, Math.floor(from.y)); y < Math.min(SIZE, to.y); y++) {
    for (let x = Math.max(0, Math.floor(from.x)); x < Math.min(SIZE, to.x); x++) {
      const place = placeAt(x, y);
      if (board.colors[place] !== FREE || draft.pixels.has(place)) continue;
      const at = camera.toScreen(x + 0.5, y + 0.5);
      context.fillText(String(x), at.x, at.y - camera.scale * 0.11);
      context.fillText(String(y), at.x, at.y + camera.scale * 0.13);
    }
  }
  context.globalAlpha = 1;
}

function drawFrame(context: CanvasRenderingContext2D, camera: Camera, rect: { x: number; y: number; width: number; height: number }, color: string) {
  const gap = 5;
  const { x, y } = camera.toScreen(rect.x, rect.y);
  const width = rect.width * camera.scale + gap * 2;
  const height = rect.height * camera.scale + gap * 2;
  for (const [style, line] of [["#14213d", 5], [color, 2.5]] as const) {
    context.strokeStyle = style;
    context.lineWidth = line;
    context.beginPath();
    context.roundRect(x - gap, y - gap, width, height, 5);
    context.stroke();
  }
}

function drawCursor(context: CanvasRenderingContext2D, camera: Camera, desk: Desk, hover: Scene["hover"]) {
  const cell = desk.cursor ?? hover;
  if (!cell || camera.scale < 4 || desk.stamp || (desk.mode === "draw" && desk.tool === "move" && !desk.cursor)) return;
  if (desk.mode === "look" && !desk.cursor && camera.scale < 8) return;
  const paints = desk.mode === "draw" && (desk.tool === "pen" || desk.tool === "eraser");
  const size = paints ? desk.size : 1;
  const start = Math.floor((size - 1) / 2);
  const { x, y } = camera.toScreen(cell.x - start, cell.y - start);
  const side = size * camera.scale;
  if (paints && desk.tool === "pen") {
    context.globalAlpha = 0.45;
    context.fillStyle = PALETTE[desk.color];
    context.fillRect(x, y, side, side);
    context.globalAlpha = 1;
  }
  context.strokeStyle = "#14213d";
  context.lineWidth = desk.cursor ? 6 : 4;
  context.strokeRect(x, y, side, side);
  context.strokeStyle = "#ffffff";
  context.lineWidth = desk.cursor ? 3 : 1.75;
  context.strokeRect(x, y, side, side);
}

function drawRipple(context: CanvasRenderingContext2D, camera: Camera, { plot, start }: Ripple, now: number) {
  const t = Math.min(1, Math.max(0, (now - start) / RIPPLE_MS));
  const at = camera.toScreen(plot.x + plot.width / 2, plot.y + plot.height / 2);
  const size = (Math.max(plot.width, plot.height) * camera.scale) / 2;
  context.strokeStyle = "#ffffff";
  for (const delay of [0, 0.18]) {
    const u = Math.min(1, Math.max(0, (t - delay) / (1 - delay)));
    if (u === 0 || u === 1) continue;
    context.globalAlpha = (1 - u) ** 1.5;
    context.lineWidth = 3 * (1 - u) + 0.5;
    context.beginPath();
    context.arc(at.x, at.y, size + 4 + 46 * (1 - (1 - u) ** 3), 0, Math.PI * 2);
    context.stroke();
  }
  context.globalAlpha = 1;
}
