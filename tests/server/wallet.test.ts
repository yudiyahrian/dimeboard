import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { as, get, paint, payment, post, row, SITE, World } from "./helpers";

beforeEach(async () => {
  await reset();
  new World();
});
afterEach(() => vi.restoreAllMocks());

const wallet = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());

async function ask(letter: string, address: string = wallet.address) {
  return (await get(`/api/wallet?address=${address}`, as(letter))).body as { message: string; at: number };
}

describe("repainting from another browser", () => {
  beforeEach(async () => {
    // Bought by a program that has no key, only a wallet
    const { status } = await paint(row(0, 0, 5), { title: "By wallet" }, payment(5, 1, { signed: { from: wallet.address } }));
    expect(status).toBe(200);
  });

  it("works after the wallet has signed", async () => {
    expect((await paint(row(0, 0, 5, 9), {}, as("a"))).body.error).toBe("taken");
    const { message, at } = await ask("a");
    expect(message).toContain("dimeboard.test wants you to sign in with your Ethereum account");
    expect(message).toContain("moves no money");
    const { status, body } = await post("/api/wallet", { address: wallet.address, at, signature: await wallet.signMessage({ message }) }, as("a"));
    expect(status).toBe(200);
    expect(body).toMatchObject({ wallets: [wallet.address.toLowerCase()], plots: [{ title: "By wallet" }] });
    expect((await paint(row(0, 0, 5, 9), {}, as("a"))).body.repainted).toBe(5);
    expect((await post("/api/plots/1", { title: "Mine" }, as("a"), "PATCH")).status).toBe(200);
    expect((await paint(row(0, 0, 5, 9), {}, as("b"))).body.error).toBe("taken");
  });

  it("names the website that somebody is on, but only if it is the right one", async () => {
    const ask = async (Origin: string) => (await get(`/api/wallet?address=${wallet.address}`, { ...as("a"), Origin })).body as { message: string; at: number };
    const { message, at } = await ask(SITE);
    expect(message).toContain("www.yudiya.my.id wants you to sign in");
    const signed = { address: wallet.address, at, signature: await wallet.signMessage({ message }) };
    expect((await post("/api/wallet", signed, as("a"))).status).toBe(403); // From another website than the message says
    expect((await post("/api/wallet", signed, { ...as("a"), Origin: SITE })).status).toBe(200);
    expect((await ask("https://evil.example")).message).toContain("dimeboard.test wants you to sign in");
  });

  it("does not work with a signature of somebody else", async () => {
    const { message, at } = await ask("a");
    const signature = await stranger.signMessage({ message });
    expect((await post("/api/wallet", { address: wallet.address, at, signature }, as("a"))).status).toBe(403);
    expect((await post("/api/wallet", { address: wallet.address, at, signature: "0x" }, as("a"))).status).toBe(403);
    expect((await post("/api/wallet", { address: wallet.address, at, signature: null }, as("a"))).status).toBe(403);
    expect((await get("/api/me", as("a"))).body.wallets).toEqual([]);
  });

  it("does not work with a signature for another browser or another time", async () => {
    const { message, at } = await ask("a");
    const signature = await wallet.signMessage({ message });
    expect((await post("/api/wallet", { address: wallet.address, at, signature }, as("b"))).status).toBe(403);
    expect((await post("/api/wallet", { address: wallet.address, at: at + 1, signature }, as("a"))).status).toBe(403);
    vi.spyOn(Date, "now").mockReturnValue(at + 11 * 60_000);
    const late = await post("/api/wallet", { address: wallet.address, at, signature }, as("a"));
    expect(late.body.message).toContain("too long");
  });

  it("needs a key and an address", async () => {
    expect((await get(`/api/wallet?address=${wallet.address}`)).status).toBe(400);
    expect((await get("/api/wallet?address=0x12", as("a"))).status).toBe(400);
    expect((await post("/api/wallet", { address: wallet.address }, as("a"))).status).toBe(400);
  });
});
