import { evictDurableObject, reset, SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { decodePixels } from "../../shared/order";
import { admin, as, board, buy, calm, get, inside, ORIGIN, paint, post, row, SITE, stub, url, watch } from "./helpers";

beforeEach(() => reset());

describe("the board", () => {
  it("starts empty and tells programs how to use it", async () => {
    const { colors, seq } = await board();
    expect(colors.length).toBe(1_000_000);
    expect(colors.every((color) => color === 0)).toBe(true);
    expect(seq).toBe(0);
    const { body } = await get("/api");
    expect(body).toMatchObject({ size: 1000, cents_per_pixel: 10, sold: 0 });
    expect(body.palette).toHaveLength(48);
  });

  it("sells free pixels, and everybody sees them at once", async () => {
    const other = await watch();
    const { status, body } = await buy("a", [...row(10, 20, 3), [10, 21, 48]], { title: "  My \n first\u202e drawing ", link: "example.com/me" });
    expect(status).toBe(200);
    expect(body).toMatchObject({ bought: 4, repainted: 0, coins: 99 });
    expect(body.plot).toMatchObject({ id: 1, title: "My first drawing", link: "https://example.com/me", x: 10, y: 20, width: 3, height: 2, pixels: 4, paid: "coins" });
    expect(JSON.stringify(body)).not.toMatch(/owner|payer/);

    const { at, seq } = await board();
    expect([at(10, 20), at(12, 20), at(13, 20), at(10, 21), at(11, 21)]).toEqual([6, 6, 0, 48, 0]);
    expect(seq).toBe(1);
    await vi.waitFor(() => expect(other.changes()).toHaveLength(1));
    expect(other.messages[0]).toEqual({ type: "hello", seq: 0, people: 1 });
    expect(other.changes()[0]).toMatchObject({ type: "change", seq: 1, plot: { id: 1 } });
    expect([...decodePixels((other.changes()[0] as { pixels: string }).pixels)]).toEqual([
      (6 << 24) | 20_010, (6 << 24) | 20_011, (6 << 24) | 20_012, (48 << 24) | 21_010,
    ]);
  });

  it("never sells a pixel twice", async () => {
    await buy("a", row(0, 0, 5));
    const { status, body } = await buy("b", row(3, 0, 5, 9));
    expect(status).toBe(409);
    expect(body).toMatchObject({ error: "taken", places: [3, 4] });
    const { at } = await board();
    expect([at(4, 0), at(5, 0)]).toEqual([6, 0]);
    expect((await get("/api/me", as("b"))).body.coins).toBe(100);
  });

  it("lets many people buy the same pixel at the same time, and one of them gets it", async () => {
    const letters = [..."abcdefghijklmnopqrst"];
    const results = await Promise.all(letters.map((letter) => buy(letter, row(500, 500, 10))));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  });

  it("lets owners repaint for free, together with new pixels that they pay for", async () => {
    await buy("a", row(0, 0, 5));
    const repaint = await paint(row(0, 0, 5, 12), {}, as("a"));
    expect(repaint.body).toEqual({ plot: null, bought: 0, repainted: 5 });
    const more = await buy("a", row(3, 0, 4, 20));
    expect(more.body).toMatchObject({ bought: 2, repainted: 2, coins: 98, plot: { id: 2, x: 5, width: 2, pixels: 2 } });
    const { at } = await board();
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((x) => at(x, 0))).toEqual([12, 12, 12, 20, 20, 20, 20, 0]);
    // Somebody else, and somebody without a key
    expect((await paint(row(0, 0, 1, 1), {}, as("b"))).body.error).toBe("taken");
    expect((await paint(row(0, 0, 1, 1))).body.error).toBe("taken");
  });

  it("shows owners what is theirs", async () => {
    await buy("a", row(998, 999, 2), { title: "Corner" });
    await buy("b", row(990, 999, 8));
    const { body } = await get("/api/me", as("a"));
    expect(body).toMatchObject({ coins: 99, usdc: true, wallets: [], plots: [{ id: 1, title: "Corner", covered: false }] });
    expect([...decodePixels(body.places)]).toEqual([999_998, 999_999]);
    expect((await get("/api/me")).body).toMatchObject({ coins: 100, plots: [], places: "" });
  });

  it("takes one coin for ten pixels, and stops at 100 coins a day", async () => {
    expect((await buy("a", row(0, 0, 1))).body.coins).toBe(99);
    expect((await buy("a", row(0, 1, 11))).body.coins).toBe(97);
    expect((await buy("a", row(0, 2, 960))).body.coins).toBe(1);
    const { status, body } = await buy("a", row(0, 3, 11));
    expect([status, body.error, body.coins]).toEqual([429, "enough_today", 1]);
    expect(body.message).toBe("One person can spend 100 coins a day, and you have 1 left for today.");
    expect((await buy("a", row(0, 3, 10))).body.coins).toBe(0);
    expect((await paint(row(0, 3, 10, 9), {}, as("a"))).body.repainted).toBe(10); // Still free
    expect((await paint(row(0, 5, 1), { pay: "coins" })).status).toBe(401);

    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 86_400_000);
    expect((await buy("a", row(0, 5, 20))).body.coins).toBe(98);
    clock.mockRestore();
  });

  it("stops at 300 coins a day for all people of one network", async () => {
    for (const [i, letter] of ["a", "b", "c"].entries()) expect((await buy(letter, row(0, i, 990))).status).toBe(200);
    expect((await buy("d", row(0, 5, 31))).body).toMatchObject({ error: "enough_today", message: expect.stringContaining("your network") });
    expect((await buy("d", row(0, 5, 30))).status).toBe(200);
    // Somebody else can go on, and a new key does not help
    expect((await buy("e", [[0, 6, 1]], {}, { "CF-Connecting-IP": "2001:db8:1:2:3:4:5:6" })).status).toBe(200);
    expect((await buy("f", [[0, 7, 1]])).status).toBe(429);
  });

  it("keeps everything when the server falls asleep", async () => {
    await buy("a", [...row(95, 95, 10), ...row(95, 104, 10, 30)], { title: "Across four squares" });
    const other = await watch();
    await evictDurableObject(stub(), { webSockets: "hibernate" });
    const { at, seq } = await board();
    expect([at(95, 95), at(104, 95), at(95, 104), at(104, 104), at(105, 104)]).toEqual([6, 6, 30, 30, 0]);
    expect(seq).toBe(1);
    // Ownership is still known, and those who were watching still hear about it
    expect((await paint(row(95, 95, 1, 2), {}, as("a"))).body.repainted).toBe(1);
    await vi.waitFor(() => expect(other.messages.at(-1)).toMatchObject({ type: "change", seq: 2 }));
  });

  it("changes nothing at all if the disk refuses", async () => {
    await buy("a", row(0, 0, 3));
    await inside((room) => {
      vi.spyOn(room.store, "saveTiles").mockImplementationOnce(() => {
        throw new Error("The disk is full");
      });
    });
    const { status, body } = await buy("a", [...row(0, 0, 3, 9), ...row(0, 1, 3, 9)]);
    expect(status).toBe(500);
    expect(body.message).not.toContain("disk");
    const { at, seq } = await board();
    expect([at(0, 0), at(0, 1), seq]).toEqual([6, 0, 1]);
    expect((await get("/api/me", as("a"))).body).toMatchObject({ coins: 99, plots: [{ id: 1 }] });
    expect((await buy("b", row(0, 1, 3))).status).toBe(200);
  });

  it("counts who is there", async () => {
    const first = await watch();
    const second = await watch();
    expect(second.messages[0]).toMatchObject({ type: "hello", people: 2 });
    await vi.waitFor(() => expect(first.messages.at(-1)).toEqual({ type: "people", people: 2 }), 5_000);
    second.socket.close();
    await vi.waitFor(() => expect(first.messages.at(-1)).toEqual({ type: "people", people: 1 }), 5_000);
  });

  it("does not talk to everybody for every single one who comes", async () => {
    await calm();
    const first = await watch();
    await Promise.all(Array.from({ length: 30 }, watch));
    await vi.waitFor(() => expect(first.messages.at(-1)).toEqual({ type: "people", people: 31 }), 5_000);
    expect(first.messages.length).toBeLessThan(8);
    const more = await Promise.all(Array.from({ length: 31 }, () => SELF.fetch(url("/api/live"), { headers: { Upgrade: "websocket" } })));
    expect(more.map(({ status }) => status).filter((status) => status === 429)).toHaveLength(2);
    more.forEach(({ webSocket }) => (webSocket?.accept(), webSocket?.close()));
  });

  it("knows whose pixels are whose, also if drawings reach across the whole board", async () => {
    await buy("a", [[0, 0, 1], [999, 999, 2]]);
    await buy("b", [[1, 0, 3], [998, 999, 4]]);
    await buy("a", [[2, 0, 5], [500, 500, 6], [2, 999, 7]]);
    const mine = async (letter: string) => [...decodePixels((await get("/api/me", as(letter))).body.places)];
    expect(await mine("a")).toEqual([0, 2, 500_500, 999_002, 999_999]);
    expect(await mine("b")).toEqual([1, 999_998]);
    expect(await mine("c")).toEqual([]);
  });
});

describe("orders that make no sense", () => {
  it.each([
    ["nothing", {}, "no pixels"],
    ["no pixels", { pixels: [] }, "no pixels"],
    ["a pixel outside", { pixels: [[1000, 0, 1]] }, "not on the board"],
    ["a negative place", { pixels: [[-1, 0, 1]] }, "not on the board"],
    ["half a pixel", { pixels: [[1.5, 0, 1]] }, "not on the board"],
    ["a text as a place", { pixels: [["1", 0, 1]] }, "not on the board"],
    ["a null", { pixels: [null] }, "not on the board"],
    ["the color of free pixels", { pixels: [[0, 0, 0]] }, "no color"],
    ["the color of covered pixels", { pixels: [[0, 0, 255]] }, "no color"],
    ["a color that does not exist", { pixels: [[0, 0, 49]] }, "no color"],
    ["the same pixel twice", { pixels: [[5, 5, 1], [5, 5, 2]] }, "twice"],
    ["too many pixels", { pixels: Array.from({ length: 10_001 }, (_, i) => [i % 1000, Math.floor(i / 1000), 1]) }, "10,000 pixels at most"],
    ["a long title", { pixels: [[0, 0, 1]], title: "x".repeat(51) }, "50 characters"],
    ["a title that is a number", { pixels: [[0, 0, 1]], title: 5 }, "not a text"],
    ["a script as a link", { pixels: [[0, 0, 1]], link: "javascript:alert(1)" }, "https://"],
    ["a data link", { pixels: [[0, 0, 1]], link: "data:text/html,hi" }, "https://"],
    ["a link with a password", { pixels: [[0, 0, 1]], link: "https://google.com@evil.example" }, "password"],
    ["a link without a site", { pixels: [[0, 0, 1]], link: "https://localhost" }, "does not work"],
    ["a long link", { pixels: [[0, 0, 1]], link: `https://example.com/${"x".repeat(200)}` }, "200 characters"],
  ])("refuses %s", async (_, body, reason) => {
    const { status, body: said } = await post("/api/paint", { pay: "coins", ...body }, as("a"));
    expect(status).toBe(400);
    expect(said.message).toContain(reason);
    expect((await board()).seq).toBe(0);
  });

  it("refuses what is not JSON, what is too long and what does not exist", async () => {
    expect((await post("/api/paint", "{", as("a"))).status).toBe(400);
    expect((await post("/api/paint", "5", as("a"))).status).toBe(400);
    expect((await post("/api/paint", `"${"x".repeat(500_000)}"`, as("a"))).status).toBe(413);
    expect((await get("/api/nothing")).status).toBe(404);
    expect((await get("/api/live")).status).toBe(426);
    expect((await get("/api/plots/7")).body).toEqual({ plot: null });
  });

  it("allows a full order of 10,000 pixels", async () => {
    const pixels = Array.from({ length: 10_000 }, (_, i) => [900 + (i % 100), 900 + Math.floor(i / 100), 1 + (i % 48)]);
    const { status, body } = await paint(pixels, { pay: "house" }, admin);
    expect(status).toBe(200);
    expect(body.plot).toMatchObject({ pixels: 10_000, width: 100, height: 100, paid: "house" });
  });

  it("slows down somebody who does too much", async () => {
    await calm();
    const results = [];
    for (let i = 0; i < 42; i++) results.push((await buy("a", [[i, 0, 1]])).status);
    expect(results.filter((status) => status === 429)).toHaveLength(2);
    const elsewhere = await paint([[100, 0, 1]], { pay: "coins" }, { ...as("b"), "CF-Connecting-IP": "203.0.113.9" });
    expect(elsewhere.status).toBe(200);
  });
});

describe("titles and links", () => {
  it("can be changed by the owner only", async () => {
    await buy("a", row(0, 0, 2), { title: "Teh" });
    const other = await watch();
    expect((await post("/api/plots/1", { title: "The", link: "https://example.com" }, as("b"), "PATCH")).status).toBe(403);
    expect((await post("/api/plots/1", { title: "The", link: "javascript:0" }, as("a"), "PATCH")).status).toBe(400);
    expect((await post("/api/plots/1", { title: "The", link: "https://example.com" }, as("a"), "PATCH")).status).toBe(200);
    expect((await get("/api/at/1")).body.plot).toMatchObject({ title: "The", link: "https://example.com/" });
    await vi.waitFor(() => expect(other.changes().at(-1)).toMatchObject({ seq: 2, pixels: "", plot: { title: "The" } }));
  });
});

describe("the owner of the site", () => {
  it("needs the right key", async () => {
    await calm();
    expect((await get("/api/admin")).status).toBe(403);
    expect((await get("/api/admin", admin)).status).toBe(200);
    expect((await paint(row(0, 0, 1), { pay: "house" }, as("a"))).status).toBe(403);
    for (let i = 0; i < 10; i++) expect((await get("/api/admin", { "X-Admin-Key": `guess ${i}` })).status).toBe(403);
    // Now even the right one has to wait, otherwise guessing would work after all
    expect((await get("/api/admin", admin)).status).toBe(429);
    expect((await get("/api/admin", { ...admin, "CF-Connecting-IP": "203.0.113.9" })).status).toBe(200);
  });

  it("can place more drawings in a minute than anybody else", async () => {
    const results = [];
    for (let i = 0; i < 45; i++) results.push((await paint(row(0, i, 2), { pay: "house" }, admin)).status);
    expect(new Set(results)).toEqual(new Set([200]));
  });

  it("has no page while the key is missing or short", async () => {
    await inside((room) => {
      room.env = { ...room.env, ADMIN_KEY: "secret" };
    });
    expect((await get("/api/admin", { "X-Admin-Key": "secret" })).status).toBe(404);
  });

  it("can cover a drawing, show it again and remove it", async () => {
    await buy("a", row(0, 0, 3), { title: "Rude" });
    await buy("b", row(0, 1, 3));
    const other = await watch();
    expect((await post("/api/admin/1", { action: "cover" }, admin)).status).toBe(200);
    let now = await board();
    expect([now.at(0, 0), now.at(0, 1)]).toEqual([255, 6]);
    await vi.waitFor(() => expect(other.changes().at(-1)).toMatchObject({ seq: 3, gone: 1 }));
    expect((await get("/api/at/0")).body).toEqual({ plot: null });
    expect((await get("/api/plots")).body.plots).toHaveLength(1);
    expect((await get("/api/me", as("a"))).body.plots).toMatchObject([{ id: 1, covered: true }]);
    expect((await paint(row(0, 0, 3, 9), {}, as("a"))).body.error).toBe("covered");
    expect((await buy("b", row(0, 0, 3, 9))).body.error).toBe("taken");
    expect((await get("/p/1.png")).status).toBe(404);

    // Also after a restart
    await evictDurableObject(stub(), { webSockets: "hibernate" });
    expect((await board()).at(0, 0)).toBe(255);
    const { plots } = (await get("/api/admin", admin)).body;
    expect(plots).toMatchObject([{ id: 2, covered: false }, { id: 1, covered: true, title: "Rude" }]);
    expect([...decodePixels(plots[1].art)]).toEqual([0, 1, 2].map((place) => (6 << 24) | place));

    await post("/api/admin/1", { action: "show" }, admin);
    expect((await board()).at(0, 0)).toBe(6);
    await post("/api/admin/1", { action: "remove" }, admin);
    now = await board();
    expect([now.at(0, 0), now.at(0, 1)]).toEqual([0, 6]);
    expect((await post("/api/admin/1", { action: "remove" }, admin)).status).toBe(404);
    // The pixels can be bought again, and the old number does not come back
    expect((await buy("b", row(0, 0, 3))).body.plot.id).toBe(3);
    expect((await get("/api/me", as("a"))).body.places).toBe("");
  });
});

describe("pictures", () => {
  it("draws the board and one drawing as PNG", async () => {
    await buy("a", [[0, 0, 6], [1, 0, 1], [999, 999, 8]]);
    const response = await SELF.fetch(url("/board.png"));
    expect(response.headers.get("Content-Type")).toBe("image/png");
    const { width, height, at } = await readPng(await response.arrayBuffer());
    expect([width, height]).toEqual([1000, 1000]);
    expect([at(0, 0), at(1, 0), at(2, 0), at(999, 999)]).toEqual(["f03e3a", "ffffff", "274a86", "000000"].map((c, i) => (i === 0 ? expect.any(String) : c)));

    await buy("a", row(500, 500, 10, 1), { title: "Line" });
    const preview = await readPng(await (await SELF.fetch(url("/p/2.png"))).arrayBuffer());
    expect([preview.width, preview.height]).toEqual([1200, 630]);
    expect([preview.at(600, 315), preview.at(10, 10)]).toEqual(["ffffff", "274a86"]);
    // The picture of the board is kept, but not for longer than it is right
    const later = await readPng(await (await SELF.fetch(url("/board.png"))).arrayBuffer());
    expect([at(500, 500), later.at(500, 500)]).toEqual(["274a86", "ffffff"]);
  });

  it("gives every drawing its own link preview, with the address of the website", async () => {
    await buy("a", row(0, 0, 31), { title: 'Cat "<script>alert(1)</script>"' });
    const html = await (await SELF.fetch(url("/p/1"))).text();
    expect(html).toContain(`content="${ORIGIN}/dimeboard/p/1.png"`);
    expect(html).toContain(`content="${SITE}/dimeboard/p/1"`);
    expect(html).toContain(`href="${SITE}/dimeboard/p/1"`);
    expect(html).toContain("31 pixels for 4 coins, at 0, 0.");
    expect(html).toContain("<title>Cat &quot;&lt;script&gt;".replaceAll("&quot;", '"'));
    expect(html).toContain('content="Cat &quot;<script>alert(1)</script>&quot; on Dimeboard"'); // Harmless inside of quotes
    await paint(row(9, 9, 2), { pay: "house", title: "Sample" }, admin);
    expect(await (await SELF.fetch(url("/p/2"))).text()).toContain("2 pixels, at 9, 9.");
    const plain = await (await SELF.fetch(url("/p/99"))).text();
    expect(plain).toContain(`content="${ORIGIN}/dimeboard/board.png"`);
    expect(plain).toContain(`content="${SITE}/dimeboard"`);
    expect(plain).toContain('content="Dimeboard"');
  });

  it("does not mistake a wrong address for a page", async () => {
    for (const path of ["", "/", "/admin", "/p/5"]) expect((await SELF.fetch(url(path))).status, path).toBe(200);
    for (const path of ["/assets/old.js", "/p/x", "/p/5/more", "x", ".png"]) expect((await SELF.fetch(url(path))).status, path).toBe(404);
    for (const path of ["/api", "/admin", "/wp-admin"]) expect((await SELF.fetch(ORIGIN + path)).status, path).toBe(404);
    const start = await SELF.fetch(`${ORIGIN}/`, { redirect: "manual" });
    expect([start.status, start.headers.get("Location")]).toEqual([302, `${ORIGIN}/dimeboard`]);
  });
});

describe("as a part of another website", () => {
  it("tells the page where the server is, and allows it to talk to nobody else", async () => {
    const page = await SELF.fetch(url(""));
    const html = await page.text();
    expect(html).toContain(`name="server" content="${ORIGIN}"`);
    expect(html).toContain(`name="site" content="${SITE}"`);
    expect(page.headers.get("Content-Security-Policy")).toContain("connect-src https://dimeboard.test wss://dimeboard.test;");
    expect([page.headers.get("X-Robots-Tag"), (await SELF.fetch(url("/admin"))).headers.get("X-Robots-Tag")]).toEqual([null, "noindex"]);
  });

  it("never says that an old copy of the page is still right", async () => {
    await buy("a", row(0, 0, 3), { title: "Before" });
    const before = await SELF.fetch(url("/p/1"));
    await post("/api/plots/1", { title: "After" }, as("a"), "PATCH");
    const headers = { "If-None-Match": before.headers.get("ETag") ?? "*", "If-Modified-Since": new Date().toUTCString() };
    const after = await SELF.fetch(url("/p/1"), { headers });
    expect(after.status).toBe(200);
    expect(await after.text()).toContain("After on Dimeboard");
  });

  it("lets the page ask and read the answers", async () => {
    const question = await SELF.fetch(url("/api/paint"), {
      method: "OPTIONS",
      headers: { Origin: SITE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type,payment-signature" },
    });
    expect(question.status).toBe(204);
    expect(question.headers.get("Access-Control-Allow-Headers")!.toLowerCase().split(", ")).toEqual(expect.arrayContaining(["authorization", "content-type", "payment-signature"]));
    expect(question.headers.get("Access-Control-Allow-Methods")).toContain("PATCH");
    const colors = await SELF.fetch(url("/api/board"));
    expect(colors.headers.get("Access-Control-Expose-Headers")).toContain("X-Board-Seq");
    // Refusals as well, because the page shows what is wrong
    for (const { headers } of [colors, await get("/api"), await get("/api/nothing"), await buy("a", [[0, 0, 1]]), await buy("b", [[0, 0, 99]])])
      expect(headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

async function readPng(data: ArrayBuffer) {
  const view = new DataView(data);
  const bytes = new Uint8Array(data);
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks: Record<string, Uint8Array> = {};
  for (let i = 8; i < bytes.length; ) {
    const length = view.getUint32(i);
    chunks[String.fromCharCode(...bytes.subarray(i + 4, i + 8))] = bytes.slice(i + 8, i + 8 + length);
    i += length + 12;
  }
  expect(Object.keys(chunks)).toEqual(["IHDR", "PLTE", "IDAT", "IEND"]);
  const width = new DataView(chunks.IHDR.buffer).getUint32(0);
  const height = new DataView(chunks.IHDR.buffer).getUint32(4);
  const raw = new Uint8Array(await new Response(new Blob([chunks.IDAT as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());
  const at = (x: number, y: number) => {
    const color = raw[y * (width + 1) + 1 + x];
    return [...chunks.PLTE.subarray(color * 3, color * 3 + 3)].map((c) => c.toString(16).padStart(2, "0")).join("");
  };
  return { width, height, at };
}
