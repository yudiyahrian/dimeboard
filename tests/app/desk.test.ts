import { beforeEach, expect, test, vi } from "vitest";
import { COVERED } from "../../shared/board";
import { Problem } from "../../app/state/api";
import { Camera } from "../../app/state/camera";
import { Desk } from "../../app/state/desk";
import { Draft } from "../../app/state/draft";
import { BoardModel } from "../../app/state/model";
import { Purse } from "../../app/state/purse";
import { FakeApi, fakeBrowser, plotOf, settle } from "./helpers";

let api: FakeApi;
let desk: Desk;
let browser: ReturnType<typeof fakeBrowser>;
let open: () => void;

/** A visitor on a slow connection. The board only arrives with `open()`. */
beforeEach(async () => {
  browser = fakeBrowser();
  api = new FakeApi();
  api.gate = new Promise((done) => (open = done));
  // Only the top left corner is free
  api.colors.fill(COVERED);
  for (let y = 0; y < 100; y++) api.colors.fill(0, y * 1000, y * 1000 + 100);
  const board = new BoardModel(api);
  desk = new Desk(board, new Draft(board), new Camera(), new Purse());
  board.start();
  api.say({ type: "hello", seq: 0, people: 1 });
  await settle();
});

const coins = () => (JSON.parse(browser.kept.get("yudiya-arcade") ?? '{"coins":3}') as { coins: number }).coins;

test("goes to a free place for a new drawing, and waits for the board to know one", async () => {
  desk.startDrawing();
  await settle();
  browser.runFrames(3);
  expect(desk.camera).toMatchObject({ x: 500, y: 500 });
  open();
  await settle();
  browser.runFrames(3);
  expect(desk.camera.x).toBeLessThan(100);
  expect(desk.camera.y).toBeLessThan(100);
});

test("stays where it is if somebody stops before the board has arrived", async () => {
  desk.startDrawing();
  desk.stopDrawing();
  open();
  await settle();
  browser.runFrames(3);
  expect(desk.camera).toMatchObject({ x: 500, y: 500 });
});

test("keeps the drawing in sight while somebody pays on a phone", async () => {
  open();
  await settle();
  const { camera } = desk;
  const home = { x: 500, y: 500, scale: 0.35 };
  const tools = { top: 60, right: 0, bottom: 240, left: 0 };
  camera.arrange(390, 844, tools, home);
  desk.startDrawing();
  await settle();
  browser.runFrames(3);
  desk.addText();
  desk.placeStamp();
  browser.runFrames(3);
  const { x, y, scale } = camera;
  const drawing = desk.draft.frame()!;
  expect(camera.shows(drawing)).toBe(true);

  desk.openReceipt();
  camera.arrange(390, 844, { ...tools, bottom: 540 }, home);
  expect(camera.shows(drawing)).toBe(false);
  browser.runFrames(2);
  expect(camera.shows(drawing)).toBe(true);
  expect(camera.scale).toBeLessThanOrEqual(scale);

  desk.closeReceipt();
  camera.arrange(390, 844, tools, home);
  browser.runFrames(2);
  expect(camera.x).toBeCloseTo(x);
  expect(camera.y).toBeCloseTo(y);
  expect(camera.scale).toBeCloseTo(scale);
});

test("takes the coins once the pixels are bought, and none if they are not", async () => {
  open();
  await settle();
  desk.addText();
  desk.placeStamp();
  const { size } = desk.draft;
  expect(size).toBe(17);

  api.paint = vi.fn().mockRejectedValueOnce(new Problem("taken", "Somebody was faster."));
  await desk.buy();
  expect(coins()).toBe(3);
  expect(desk.problem?.message).toBe("Somebody was faster.");

  api.paint = vi.fn().mockResolvedValueOnce({ plot: plotOf({ pixels: size }), bought: size, repainted: 0 });
  await desk.buy();
  expect(coins()).toBe(1);
  expect(desk).toMatchObject({ mode: "look", problem: null, selected: { id: 1 } });

  // Repainting takes none
  desk.startDrawing(desk.selected!);
  desk.draft.set(0, 5);
  api.paint = vi.fn().mockResolvedValueOnce({ plot: null, bought: 0, repainted: 1 });
  await desk.buy();
  expect(coins()).toBe(1);
});

test("spends no more coins than somebody has, and no more than are allowed today", async () => {
  open();
  await settle();
  expect(desk.coins).toBe(3);
  browser.kept.set("yudiya-arcade", '{"coins":500}');
  const rich = new Desk(desk.board, desk.draft, desk.camera, new Purse());
  expect(rich.coins).toBe(100);
  api.answer = { ...api.answer, coins: 12 };
  await desk.board.refreshMe();
  expect(rich.coins).toBe(12);
});

test("keeps title and link for somebody who goes to the arcade first", () => {
  desk.set({ title: "My cat", link: "example.com" });
  const later = new Desk(desk.board, desk.draft, desk.camera, new Purse());
  expect(later).toMatchObject({ title: "My cat", link: "example.com" });
  later.set({ title: "", link: "" });
  expect(new Desk(desk.board, desk.draft, desk.camera, new Purse())).toMatchObject({ title: "", link: "" });
});
