import { abortAllDurableObjects, reset, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { decodePaymentRequiredHeader, decodePaymentResponseHeader } from "@x402/core/http";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { USDC } from "../../shared/network";
import { decodePixels } from "../../shared/order";
import { admin, as, board, BUYER, get, inside, minutes, paint, PAY_TO, payment, play, post, row, stub, watch, World } from "./helpers";

let world: World;
beforeEach(async () => {
  await reset();
  world = new World();
});
afterEach(() => vi.restoreAllMocks());

const at = async (x: number, y: number) => (await board()).at(x, y);
/** What the payment service answers if it does not know itself what happened. */
const unclear = () => Response.json({ success: false, errorReason: "invalid_exact_evm_transaction_failed", transaction: "", network: "eip155:84532" });

describe("paying with test USDC", () => {
  it("first says what it costs", async () => {
    const { status, headers, body } = await paint(row(0, 0, 37));
    expect(status).toBe(402);
    expect(body).toMatchObject({ error: "payment_required", cents: 370, message: "This costs $3.70 in test USDC on Base Sepolia." });
    const required = decodePaymentRequiredHeader(headers.get("PAYMENT-REQUIRED")!);
    expect(required).toMatchObject({ x402Version: 2, resource: { url: "https://dimeboard.test/api/paint", description: "37 pixels on Dimeboard" } });
    expect(required.accepts).toEqual([
      { scheme: "exact", network: "eip155:84532", asset: USDC, amount: "3700000", payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: "USDC", version: "2" } },
    ]);
    expect(await at(0, 0)).toBe(0);
  });

  it("sells after the money has arrived", async () => {
    const other = await watch();
    const { status, headers, body } = await paint(row(0, 0, 5), { title: "Paid" }, { ...as("a"), ...payment(5, 1) });
    expect(status).toBe(200);
    expect(world.calls).toEqual(["verify", "settle"]);
    expect(body).toMatchObject({ bought: 5, plot: { title: "Paid", paid: "usdc", tx: `0x${"ab".repeat(32)}` } });
    expect(decodePaymentResponseHeader(headers.get("PAYMENT-RESPONSE")!)).toMatchObject({ success: true });
    expect(await at(4, 0)).toBe(6);
    await vi.waitFor(() => expect(other.changes().at(-1)).toMatchObject({ plot: { title: "Paid" } }));
    // Paid with a wallet, but owned by this browser too
    expect((await paint(row(0, 0, 5, 9), {}, as("a"))).body.repainted).toBe(5);
    expect(JSON.stringify((await get("/api/plots")).body).toLowerCase()).not.toContain(BUYER.toLowerCase());
  });

  it("takes a payment once, however often it is sent", async () => {
    const signed = payment(5, 1);
    const first = await paint(row(0, 0, 5), {}, signed);
    const again = await paint(row(0, 0, 5), {}, signed);
    expect(again.status).toBe(200);
    expect(again.body.plot).toEqual(first.body.plot);
    expect((await paint(row(0, 0, 5).reverse(), {}, signed)).body.plot.id).toBe(1);
    // Other pixels do not come along
    const other = await paint(row(0, 9, 5), {}, signed);
    expect(other).toMatchObject({ status: 409, body: { error: "used" } });
    expect(await at(0, 9)).toBe(0);
    expect(world.calls).toEqual(["verify", "settle"]);
  });

  it("asks for the money only for pixels that are new", async () => {
    await paint(row(0, 0, 5), {}, { ...as("a"), ...payment(5, 1) });
    const { body } = await paint(row(3, 0, 5), {}, as("a"));
    expect(body.cents).toBe(30);
    const { status } = await paint(row(3, 0, 5, 9), {}, { ...as("a"), ...payment(3, 2) });
    expect(status).toBe(200);
    expect(await at(3, 0)).toBe(9);
  });

  it("never asks for money for pixels that are sold, being paid for, or nonsense", async () => {
    await play("b", row(0, 0, 5));
    expect((await paint(row(4, 0, 5), {}, payment(5, 1))).status).toBe(409);
    expect((await paint([[0, 0, 99]], {}, payment(1, 2))).status).toBe(400);
    expect(world.calls).toEqual([]);
  });

  it.each([
    ["too little money", payment(4, 1), "not the price"],
    ["too much money", payment(6, 1), "not the price"],
    ["money for somebody else", payment(5, 1, { signed: { to: BUYER } }), "somebody else"],
    ["another coin", payment(5, 1, { accepted: { asset: BUYER } }), "test USDC"],
    ["real money", payment(5, 1, { accepted: { network: "eip155:8453" } }), "test USDC"],
    ["a payment that says one price and signs another", payment(5, 1, { signed: { value: "1" } }), "not the price"],
    ["a payment that never runs out", payment(5, 1, { signed: { validBefore: "99999999999" } }), "5 minutes at most"],
    ["a payment that has run out", payment(5, 1, { signed: { validBefore: "1000" } }), "run out"],
    ["a payment without an end", payment(5, 1, { signed: { validBefore: "soon" } }), "5 minutes at most"],
    ["the old version of x402", payment(5, 1, { version: 1 }), "version 2"],
    ["a payment without a wallet", payment(5, 1, { signed: { from: "me" } }), "version 2"],
    ["a payment without a number", payment(5, 1, { signed: { nonce: "0x1" } }), "version 2"],
    ["nonsense", { "PAYMENT-SIGNATURE": "bm9uc2Vuc2U=" }, "cannot be read"],
  ])("refuses %s before anything happens", async (_, headers, reason) => {
    const { status, body } = await paint(row(0, 0, 5), {}, headers);
    expect(status).toBe(402);
    expect(body.message).toContain(reason);
    expect(world.calls).toEqual([]);
    expect(await at(0, 0)).toBe(0);
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
  });

  it("does not offer it without a wallet that can get the money", async () => {
    await inside((room) => {
      room.env = { ...room.env, PAY_TO: undefined };
    });
    expect((await paint(row(0, 0, 5))).body.error).toBe("no_usdc");
    expect((await get("/api/me", as("a"))).body.usdc).toBe(false);
    expect((await play("a", row(0, 0, 5))).status).toBe(200);
  });
});

describe("while somebody is paying", () => {
  it("keeps the pixels for them", async () => {
    let arrived = false;
    world.settle = async () => {
      while (!arrived) await scheduler.wait(10);
      return Response.json({ success: true, transaction: `0x${"cd".repeat(32)}`, network: "eip155:84532", payer: BUYER });
    };
    const paying = paint(row(0, 0, 5), {}, payment(5, 1));
    await vi.waitFor(() => expect(world.calls).toContain("settle"));

    const other = await paint(row(4, 0, 5), {}, payment(5, 2, { signed: { from: PAY_TO } }));
    expect(other.status).toBe(409);
    expect(other.body).toMatchObject({ error: "busy", places: [4] });
    expect((await play("b", row(4, 0, 1))).body.error).toBe("busy");
    expect((await play("b", row(5, 0, 1))).status).toBe(200); // Everywhere else life goes on
    // The same payment again in the meantime
    expect((await paint(row(0, 0, 5), {}, payment(5, 1))).status).toBe(202);
    expect((await paint(row(0, 7, 5), {}, payment(5, 1))).body.error).toBe("used");
    expect(world.calls.filter((call) => call === "settle")).toHaveLength(1);

    arrived = true;
    expect((await paying).status).toBe(200);
    expect(await at(4, 0)).toBe(6);
  });

  it("shows nothing of a drawing that is covered in the meantime", async () => {
    await play("a", row(0, 0, 3));
    let arrived = false;
    world.settle = async () => {
      while (!arrived) await scheduler.wait(10);
      return Response.json({ success: true, transaction: `0x${"cd".repeat(32)}`, network: "eip155:84532", payer: BUYER });
    };
    const paying = paint([...row(0, 0, 3, 9), ...row(3, 0, 2, 9)], {}, { ...as("a"), ...payment(2, 1) });
    await vi.waitFor(() => expect(world.calls).toContain("settle"));
    expect((await post("/api/admin/1", { action: "remove" }, admin)).body.error).toBe("busy");
    expect((await post("/api/admin/1", { action: "cover" }, admin)).status).toBe(200);
    const other = await watch();
    arrived = true;
    expect((await paying).body).toMatchObject({ bought: 2, repainted: 3 });
    await vi.waitFor(() => expect(other.changes()).toHaveLength(1));
    const { pixels } = other.changes()[0] as { pixels: string };
    expect([...decodePixels(pixels)].map((pixel) => pixel >>> 24)).toEqual([255, 255, 255, 9, 9]);
    expect([await at(0, 0), await at(3, 0)]).toEqual([255, 9]);
    // It has been repainted all the same, which shows once it may be seen again
    await post("/api/admin/1", { action: "show" }, admin);
    expect(await at(0, 0)).toBe(9);
  });

  it("only one of two buyers pays", async () => {
    const results = await Promise.all([1, 2, 3, 4].map((n) => paint(row(0, 0, 5), {}, payment(5, n, { signed: { from: `0x${String(n).repeat(40)}` } }))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409]);
    expect(world.calls).toEqual(["verify", "settle"]);
  });
});

describe("when paying goes wrong", () => {
  it("frees the pixels at once if the wallet has no money", async () => {
    world.verify = () => Response.json({ isValid: false, invalidReason: "invalid_exact_evm_insufficient_balance", payer: BUYER });
    const { status, headers, body } = await paint(row(0, 0, 5), {}, payment(5, 1));
    expect(status).toBe(402);
    expect(body.message).toBe("There is not enough test USDC in this wallet.");
    expect(headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
  });

  it("does the same if the service answers with an error status", async () => {
    world.verify = () => Response.json({ isValid: false, invalidReason: "invalid_exact_evm_signature" }, { status: 400 });
    expect((await paint(row(0, 0, 5), {}, payment(5, 1))).body.message).toBe("The signature does not belong to this wallet.");
    expect(world.calls).toEqual(["verify"]);
  });

  it("says that nothing was paid if the service is down", async () => {
    world.verify = () => new Response("Bad gateway", { status: 502 });
    const { status, body } = await paint(row(0, 0, 5), {}, payment(5, 1));
    expect(status).toBe(503);
    expect(body.message).toContain("You have not paid");
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
  });

  it("frees the pixels at once if the money was gone before it was sent", async () => {
    world.settle = () => Response.json({ success: false, errorReason: "insufficient_funds", transaction: "", network: "eip155:84532" });
    expect((await paint(row(0, 0, 5), {}, payment(5, 1))).status).toBe(402);
    expect(world.calls).toEqual(["verify", "settle"]);
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
    // The failed payment cannot come back
    expect((await paint(row(0, 0, 5), {}, payment(5, 1))).status).toBe(402);
    expect((await paint(row(0, 9, 5), {}, payment(5, 1))).status).toBe(409);
  });
});

describe("when nobody knows whether the money has moved", () => {
  it.each([
    ["the service says that it failed", unclear],
    ["the service says that the payment was used already", () => Response.json({ success: false, errorReason: "invalid_exact_evm_nonce_already_used", transaction: "", network: "eip155:84532" })],
    ["the service is still waiting", () => Response.json({ success: false, errorReason: "settlement_pending", transaction: `0x${"ab".repeat(32)}`, network: "eip155:84532" })],
    ["the service breaks down", () => new Response("Bad gateway", { status: 502 })],
    ["the line is cut", () => Promise.reject(new Error("connection lost"))],
    ["the service talks nonsense", () => new Response("<html>")],
  ])("sells if %s but the money is there", async (_, settle) => {
    world.settle = settle;
    world.transactions = [[world.used(1), world.transfer(5)]];
    const { status, body } = await paint(row(0, 0, 5), {}, payment(5, 1));
    expect(status).toBe(200);
    expect(body.plot).toMatchObject({ paid: "usdc", tx: `0x${"0".repeat(64)}`, pixels: 5 });
  });

  it("keeps the pixels and looks again until it knows", async () => {
    world.settle = unclear;
    const { status, body } = await paint(row(0, 0, 5), { title: "Late" }, { ...as("a"), ...payment(5, 1) });
    expect(status).toBe(202);
    expect(body).toMatchObject({ error: "checking", order: expect.stringContaining(BUYER.toLowerCase()) });
    const follow = () => get(`/api/orders?id=${body.order}`);
    expect((await follow()).status).toBe(202);
    expect((await play("b", row(0, 0, 1))).body.error).toBe("busy");

    // Also if the server restarts, and if the network does not answer
    await abortAllDurableObjects();
    expect((await play("b", row(0, 0, 1))).body.error).toBe("busy");
    world.networkIsDown = true;
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    expect((await follow()).status).toBe(202);

    world.networkIsDown = false;
    world.transactions = [[world.used(1), world.transfer(5)]];
    const other = await watch();
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    expect((await follow()).body.plot).toMatchObject({ title: "Late", pixels: 5 });
    await vi.waitFor(() => expect(other.messages.at(-1)).toMatchObject({ type: "change", plot: { title: "Late" } }));
    expect((await get("/api/me", as("a"))).body.plots).toHaveLength(1);
    expect(await runDurableObjectAlarm(stub())).toBe(false); // Nothing left to do
  });

  it("frees the pixels only when the payment cannot arrive any more", async () => {
    world.settle = unclear;
    const { body } = await paint(row(0, 0, 5), {}, payment(5, 1));
    const start = world.now();
    world.now = () => start + minutes(5) + 30; // It has run out, but other computers may lag behind
    await runDurableObjectAlarm(stub());
    expect((await play("b", row(0, 0, 1))).body.error).toBe("busy");
    world.now = () => start + minutes(5) + 65;
    await runDurableObjectAlarm(stub());
    expect((await get(`/api/orders?id=${body.order}`)).body).toMatchObject({ error: "payment_failed", message: "The payment did not go through. You have not paid." });
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
  });

  it.each([
    ["cancels the payment", (w: World) => [[{ ...w.used(1), topics: ["0x1cdd46ff242716cdaa72d159d339a485b3438398348d68f09d7c8c0a59353d81", ...w.used(1).topics.slice(1)] }]]],
    ["uses the number up without paying", (w: World) => [[w.used(1)]]],
    ["pays somebody else with the same number", (w: World) => [[w.used(1), w.transfer(5, BUYER)]]],
    ["pays less with the same number", (w: World) => [[w.used(1), w.transfer(1)]]],
    ["pays with another number", (w: World) => [[w.used(2), w.transfer(5)]]],
    ["shows a payment of somebody else", (w: World) => [[w.used(1, PAY_TO), w.transfer(5, PAY_TO, PAY_TO)]]],
    ["uses one payment for two orders", (w: World) => [[w.used(1), w.transfer(5, BUYER), w.used(2), w.transfer(5)]]],
    ["shows a transfer of another coin", (w: World) => [[w.used(1), { ...w.transfer(5), address: BUYER }]]],
  ])("does not sell to a buyer who %s", async (_, transactions) => {
    world.settle = unclear;
    world.transactions = transactions(world);
    expect((await paint(row(0, 0, 5), {}, payment(5, 1))).status).toBe(202);
    const start = world.now();
    world.now = () => start + minutes(7);
    await runDurableObjectAlarm(stub());
    expect(await at(0, 0)).toBe(0);
    expect((await play("b", row(0, 0, 5))).status).toBe(200);
  });

  it("finishes an order after a crash in the middle of a payment", async () => {
    world.settle = () => new Promise(() => {}); // Never answers
    const lost = paint(row(0, 0, 5), { title: "Survivor" }, { ...as("a"), ...payment(5, 1) }).catch(() => null);
    await vi.waitFor(() => expect(world.calls).toContain("settle"));
    await runInDurableObject(stub(), (_, state) => state.abort("crash")).catch(() => null);
    await lost;
    expect((await play("b", row(0, 0, 1))).body.error).toBe("busy");
    world.transactions = [[world.used(1), world.transfer(5)]];
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    expect((await get("/api/me", as("a"))).body.plots).toMatchObject([{ title: "Survivor", paid: "usdc" }]);
    // The browser sends the payment again, because it never got an answer
    expect((await paint(row(0, 0, 5), {}, { ...as("a"), ...payment(5, 1) })).body.plot.title).toBe("Survivor");
  });
});
