import { beforeEach, expect, test } from "vitest";
import { COVERED, FREE, PLACES, placeAt } from "../../shared/board";
import { encodePixels } from "../../shared/order";
import { BoardModel } from "../../app/state/model";
import { FakeApi, fakeBrowser, painted, plotOf, settle } from "./helpers";

let api: FakeApi;
let board: BoardModel;

beforeEach(async () => {
  fakeBrowser();
  api = new FakeApi();
  api.colors[placeAt(1, 1)] = 5;
  api.seq = 10;
  board = new BoardModel(api);
  board.start();
  api.say({ type: "hello", seq: 10, people: 3 });
  await settle();
});

const change = (seq: number, pixels = painted(), more = {}) => ({ type: "change" as const, seq, pixels: encodePixels(pixels), ...more });

test("shows the board and follows the news", () => {
  expect(board).toMatchObject({ state: "live", people: 3, free: PLACES - 1, isLoaded: true });
  api.say(change(11, painted([2, 1, 7]), { plot: plotOf({ id: 4 }) }));
  expect(board.colors[placeAt(2, 1)]).toBe(7);
  expect(board.free).toBe(PLACES - 2);
  expect(board.newest.map(({ id }) => id)).toEqual([4]);
  // Repainted, covered, and removed
  api.say(change(12, painted([2, 1, 8])));
  api.say(change(13, painted([2, 1, COVERED])));
  expect(board.free).toBe(PLACES - 2);
  api.say(change(14, painted([2, 1, FREE]), { gone: 4 }));
  expect(board.free).toBe(PLACES - 1);
  expect(board.newest).toEqual([]);
  expect(api.loads).toBe(1);
});

test("knows which drawings were taken down, until they are shown again", () => {
  api.say(change(11, painted([1, 1, COVERED]), { gone: 3 }));
  expect(board.gone.has(3)).toBe(true);
  api.say(change(12, painted([1, 1, 5]), { plot: plotOf({ id: 3 }) }));
  expect(board.gone.has(3)).toBe(false);
  expect(board.newest.map(({ id }) => id)).toEqual([3]);
});

test("asks for the board again if it has missed something, and ignores old news", async () => {
  api.say(change(9, painted([9, 9, 9])));
  expect(board.colors[placeAt(9, 9)]).toBe(FREE);
  api.colors[placeAt(3, 3)] = 6;
  api.seq = 12;
  api.say(change(12, painted([4, 4, 4])));
  await settle();
  expect(api.loads).toBe(2);
  expect(board.colors[placeAt(3, 3)]).toBe(6);
});

test("nothing gets lost that happens while the board is on its way", async () => {
  let open = () => {};
  api.gate = new Promise((done) => (open = done));
  api.seq = 20;
  api.connect(false);
  expect(board.state).toBe("away");
  api.say({ type: "hello", seq: 20, people: 1 });
  api.say(change(20, painted([5, 5, 1])));
  api.say(change(21, painted([6, 6, 2])));
  api.say(change(22, painted([7, 7, 3])));
  open();
  await settle();
  expect(board.state).toBe("live");
  expect([5, 6, 7].map((n) => board.colors[placeAt(n, n)])).toEqual([FREE, 2, 3]);
  api.say(change(23, painted([8, 8, 4])));
  expect(board.colors[placeAt(8, 8)]).toBe(4);
});

test("does not load again after a short break in which nothing has happened", async () => {
  api.connect(false);
  api.say({ type: "hello", seq: 10, people: 2 });
  await settle();
  expect(board.state).toBe("live");
  expect(api.loads).toBe(1);
});

test("knows what belongs to this browser", async () => {
  api.answer = { ...api.answer, play: 4_990, places: encodePixels([placeAt(1, 1)]) };
  await board.refreshMe();
  expect(board.isMine(placeAt(1, 1))).toBe(true);
  board.paintNow(painted([2, 2, 9]), plotOf({ id: 7 }));
  expect(board.isMine(placeAt(2, 2))).toBe(true);
  expect(board.free).toBe(PLACES - 2);
  // The news about it changes nothing any more
  api.say(change(11, painted([2, 2, 9]), { plot: plotOf({ id: 7 }) }));
  expect(board.free).toBe(PLACES - 2);
  expect(board.newest).toHaveLength(1);
  api.say(change(12, painted([1, 1, FREE])));
  expect(board.isMine(placeAt(1, 1))).toBe(false);
});

test("notices when the owner of the site takes down a drawing of this browser", async () => {
  api.answer = { ...api.answer, plots: [{ ...plotOf({ id: 7 }), covered: false }] };
  await board.refreshMe();
  api.answer = { ...api.answer, plots: [] };
  api.say(change(11, painted(), { gone: 6 }));
  await settle();
  expect(board.me.plots).toHaveLength(1);
  api.say(change(12, painted(), { gone: 7 }));
  await settle();
  expect(board.me.plots).toEqual([]);
});
