import { beforeEach, expect, test } from "vitest";
import { Camera } from "../../app/state/camera";
import { fakeBrowser } from "./helpers";

const none = { top: 0, right: 0, bottom: 0, left: 0 };
const home = { x: 500, y: 500, scale: 0.8 };
let camera: Camera;

beforeEach(() => {
  fakeBrowser();
  camera = new Camera();
  camera.arrange(1000, 900, none, home);
});

test("starts with the whole board", () => {
  expect(camera.isHome).toBe(true);
  expect(camera.toScreen(500, 500)).toEqual({ x: 500, y: 450 });
  expect(camera.toBoard(500, 450)).toEqual({ x: 500, y: 500 });
});

test("zooming keeps what is under the mouse where it is", () => {
  camera.set({ x: 400, y: 300, scale: 6 });
  const before = camera.toBoard(740, 120);
  camera.zoomAt(740, 120, 1.7);
  expect(camera.scale).toBeCloseTo(10.2);
  expect(camera.toBoard(740, 120).x).toBeCloseTo(before.x);
  expect(camera.toBoard(740, 120).y).toBeCloseTo(before.y);
});

test("the board cannot get lost", () => {
  camera.set({ scale: 0.001 });
  expect(camera).toMatchObject(home);
  camera.set({ scale: 1e9 });
  expect(camera.scale).toBe(72);
  camera.pan(-1e6, 1e6);
  expect(camera).toMatchObject({ x: 1000, y: 0 });
});

test("nothing jumps when a receipt covers a part of the window", () => {
  camera.set({ x: 420, y: 610, scale: 12 });
  const before = camera.toScreen(430, 600);
  camera.arrange(1000, 900, { ...none, left: 390, bottom: 160 }, { x: 600, y: 500, scale: 0.6 });
  expect(camera.toScreen(430, 600).x).toBeCloseTo(before.x);
  expect(camera.toScreen(430, 600).y).toBeCloseTo(before.y);
  // What is looked at next comes to the middle of the free part
  const rect = { x: 100, y: 200, width: 40, height: 10 };
  camera.fly(camera.around(rect));
  expect(camera.toScreen(120, 205)).toEqual({ x: 695, y: 370 });
  expect(camera.shows(rect)).toBe(true);
  expect(camera.shows({ ...rect, width: 200 })).toBe(false);
});

test("whoever sees the whole board still does so when the window changes", () => {
  const next = { x: 480, y: 510, scale: 0.4 };
  camera.arrange(600, 400, none, next);
  expect(camera).toMatchObject(next);
  camera.arrange(600, 400, { ...none, bottom: 200 }, { ...next, scale: 0.2 });
  expect(camera.scale).toBe(0.2);
  camera.set({ x: 100, y: 100, scale: 9 });
  camera.arrange(900, 700, none, home);
  expect(camera).toMatchObject({ x: 100, y: 100, scale: 9 });
});

test("flies there, says when it has arrived, and stops when somebody interferes", () => {
  const { runFrames } = fakeBrowser({ still: false });
  let arrived = 0;
  camera.fly({ x: 100, y: 900, scale: 20 }, 400, () => arrived++);
  let last = camera.scale;
  for (let i = 0; i < 12; i++) {
    runFrames(1, performance.now() + i * 16);
    expect(camera.scale).toBeGreaterThanOrEqual(last);
    last = camera.scale;
  }
  expect(arrived).toBe(0);
  runFrames(30, performance.now() + 300);
  expect(camera).toMatchObject({ x: 100, y: 900, scale: 20 });
  expect(arrived).toBe(1);

  camera.fly(home, 400, () => arrived++);
  runFrames(5);
  camera.pan(3, 0);
  const { x, y, scale } = camera;
  runFrames(60);
  expect(camera).toMatchObject({ x, y, scale });
  expect(arrived).toBe(1);
});

test("a receipt that appears during a flight does not change where it goes", () => {
  const { runFrames } = fakeBrowser({ still: false });
  camera.fly({ x: 300, y: 300, scale: 16 }, 300);
  runFrames(4);
  camera.arrange(1000, 900, { ...none, left: 300 }, home);
  runFrames(60);
  expect(camera).toMatchObject({ x: 300, y: 300, scale: 16 });
  expect(camera.toScreen(300, 300)).toEqual({ x: 650, y: 450 });
});
