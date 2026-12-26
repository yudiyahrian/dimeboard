import { beforeEach, expect, test, vi } from "vitest";
import { FREE, MOST, PLACES, placeAt, SIZE } from "../../shared/board";
import { Draft, findRoom, line } from "../../app/state/draft";
import { BoardModel } from "../../app/state/model";
import { FakeApi, fakeBrowser } from "./helpers";

let board: BoardModel;
let draft: Draft;
let browser: ReturnType<typeof fakeBrowser>;

beforeEach(() => {
  browser = fakeBrowser();
  board = new BoardModel(new FakeApi());
  draft = new Draft(board);
});

const at = (x: number, y: number) => draft.pixels.get(placeAt(x, y));

test("a fast stroke has no gaps", () => {
  expect(line(2, 3, 2, 3)).toEqual([[2, 3]]);
  for (const [x, y] of [[9, 4], [-7, 30], [0, -12], [25, 25]]) {
    const points = line(0, 0, x, y);
    expect(points[0]).toEqual([0, 0]);
    expect(points.at(-1)).toEqual([x, y]);
    expect(points).toHaveLength(Math.max(Math.abs(x), Math.abs(y)) + 1);
    points.slice(1).forEach(([u, v], i) => expect(Math.max(Math.abs(u - points[i][0]), Math.abs(v - points[i][1]))).toBe(1));
  }
});

test("only free pixels and one's own can be painted", () => {
  board.colors[placeAt(5, 5)] = 3;
  board.colors[placeAt(6, 5)] = 3;
  board.mine[placeAt(6, 5)] = 1;
  expect(draft.set(placeAt(4, 5), 7)).toBe("done");
  expect(draft.set(placeAt(5, 5), 7)).toBe("taken");
  expect(draft.set(placeAt(6, 5), 7)).toBe("done");
  expect(draft.sorted()).toEqual({ fresh: 1, mine: 1, taken: [] });
  // Somebody else is faster
  board.colors[placeAt(4, 5)] = 9;
  expect(draft.sorted()).toEqual({ fresh: 0, mine: 1, taken: [placeAt(4, 5)] });
  draft.dropTaken();
  expect(draft.size).toBe(1);
  draft.undo();
  expect(draft.size).toBe(2);
});

test("a drawing cannot become larger than an order", () => {
  for (let i = 0; i < MOST; i++) expect(draft.set(i, 1)).toBe("done");
  expect(draft.set(MOST, 1)).toBe("full");
  expect(draft.set(0, 2)).toBe("done");
  draft.stamp({ width: 2, height: 1, colors: new Uint8Array([4, 4]) }, 999, 500);
  expect(draft.size).toBe(MOST);
});

test("undo and redo go through whole strokes", () => {
  draft.begin();
  draft.set(1, 5);
  draft.set(2, 5);
  draft.finish();
  draft.begin();
  draft.set(2, FREE);
  draft.set(3, 6);
  draft.finish();
  // Nothing has changed, so this is no step
  draft.begin();
  draft.set(3, 6);
  draft.finish();
  draft.undo();
  expect([...draft.pixels]).toEqual([[1, 5], [2, 5]]);
  draft.undo();
  expect(draft.size).toBe(0);
  expect(draft.canUndo).toBe(false);
  draft.redo();
  draft.redo();
  expect([...draft.pixels].sort()).toEqual([[1, 5], [3, 6]]);
  expect(draft.canRedo).toBe(false);
  draft.undo();
  draft.begin();
  draft.set(9, 1);
  draft.finish();
  expect(draft.canRedo).toBe(false);
});

test("a drawing stops at the edge of the board and keeps its shape", () => {
  draft.stamp({ width: 3, height: 2, colors: new Uint8Array([1, 2, 3, 0, 5, 0]) }, 10, 10);
  expect([at(10, 10), at(11, 10), at(12, 10), at(10, 11), at(11, 11)]).toEqual([1, 2, 3, undefined, 5]);
  draft.begin();
  draft.moveBy(-400, 4);
  draft.moveBy(-50, 5000);
  draft.finish();
  expect(draft.frame()).toEqual({ x: 0, y: SIZE - 2, width: 3, height: 2 });
  expect(at(1, SIZE - 1)).toBe(5);
  draft.undo();
  expect(draft.frame()).toMatchObject({ x: 10, y: 10 });
});

test("a text follows its settings and leaves nothing behind", () => {
  draft.set(placeAt(20, 20), 8);
  draft.begin();
  draft.lay({ width: 3, height: 1, colors: new Uint8Array([4, 4, 4]) }, 19, 20);
  expect(at(20, 20)).toBe(4);
  draft.lay({ width: 1, height: 1, colors: new Uint8Array([4]) }, 990, 995);
  expect(at(20, 20)).toBe(8);
  expect(draft.size).toBe(2);
  expect(draft.lay({ width: 9, height: 9, colors: new Uint8Array(81).fill(4) }, 998, -4)).toEqual({ left: SIZE - 9, top: 0 });
  draft.cancel();
  expect([...draft.pixels]).toEqual([[placeAt(20, 20), 8]]);
  expect(draft.canUndo).toBe(false);
});

test("a drawing is still there after the page was closed", () => {
  vi.useFakeTimers();
  draft.set(placeAt(7, 8), 9);
  vi.runAllTimers();
  vi.useRealTimers();
  expect(new Draft(board).pixels).toEqual(new Map([[placeAt(7, 8), 9]]));
  // Also if the page is closed right after the last stroke, but another tab without changes does not touch it
  draft.set(placeAt(9, 8), 9);
  draft.flush();
  new Draft(board).flush();
  expect(new Draft(board).size).toBe(2);
  browser.kept.set("dimeboard draft", "not a drawing");
  expect(new Draft(board).size).toBe(0);
});

test("finds the closest free place for a drawing", () => {
  const colors = new Uint8Array(PLACES);
  expect(findRoom(colors, 10, 10, { x: 500, y: 500 })).toEqual({ x: 495, y: 495 });
  expect(findRoom(colors, 10, 10, { x: 0, y: 2000 })).toEqual({ x: 0, y: SIZE - 10 });
  colors[placeAt(500, 500)] = 1;
  const room = findRoom(colors, 10, 10, { x: 500, y: 500 })!;
  expect(room.x > 500 || room.x + 10 <= 500 || room.y > 500 || room.y + 10 <= 500).toBe(true);
  expect(Math.hypot(room.x + 5 - 500, room.y + 5 - 500)).toBeLessThan(6);
  // One gap in a full board
  colors.fill(1);
  for (const [x, y] of [[700, 100], [701, 100], [700, 101], [701, 101]]) colors[placeAt(x, y)] = FREE;
  expect(findRoom(colors, 2, 2, { x: 10, y: 900 })).toEqual({ x: 700, y: 100 });
  expect(findRoom(colors, 3, 2, { x: 10, y: 900 })).toBeNull();
});

test("a new text does not cover what is drawn already", () => {
  draft.set(placeAt(500, 500), 3);
  const room = draft.findRoom(4, 4, { x: 500, y: 500 })!;
  expect(room.x > 500 || room.x + 4 <= 500 || room.y > 500 || room.y + 4 <= 500).toBe(true);
});
