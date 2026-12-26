import { ExactEvmScheme } from "@x402/evm/exact/client";
import type { PaymentRequired } from "@x402/core/types";
import { type Hex, verifyMessage, verifyTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { beforeEach, expect, test, vi } from "vitest";
import { CHAIN_ID, NETWORK, USDC } from "../../shared/network";
import { connect, findWallets, payWith, signText, type Wallet } from "../../app/tools/wallet";

// A key that everybody knows, from the documentation of a test network
const account = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const shop = "0x1111111111111111111111111111111111111111";
const NOW = 1_800_000_000;

const offer = { scheme: "exact", network: NETWORK, amount: "300000", asset: USDC, payTo: shop, maxTimeoutSeconds: 300, extra: { name: "USDC", version: "2" } } as const;
const bill = (change: object = {}): PaymentRequired => ({ x402Version: 2, resource: { url: "https://board.test/api/paint", description: "3 pixels", mimeType: "application/json" }, accepts: [{ ...offer, ...change }] });

/** A wallet that signs everything, and keeps a list of what it was asked. */
let chain: number;
let cents: number;
let asked: string[];
let refuse: Record<string, object>;
let wallet: Wallet;

beforeEach(() => {
  chain = CHAIN_ID;
  cents = 1_000;
  asked = [];
  refuse = {};
  wallet = {
    id: "1",
    name: "Test Wallet",
    icon: null,
    provider: {
      async request({ method, params }) {
        asked.push(method);
        if (refuse[method]) throw refuse[method];
        const list = params as string[];
        if (method === "eth_requestAccounts") return [account.address.toLowerCase()];
        if (method === "eth_chainId") return `0x${chain.toString(16)}`;
        if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") {
          chain = CHAIN_ID;
          return null;
        }
        if (method === "eth_call") return `0x${(BigInt(cents) * 10_000n).toString(16).padStart(64, "0")}`;
        if (method === "eth_signTypedData_v4") return account.signTypedData(JSON.parse(list[1]));
        if (method === "personal_sign") return account.signMessage({ message: { raw: list[0] as Hex } });
        throw { code: 4200, message: "unknown method" };
      },
    },
  };
});

const pay = async (pixels = 3, required = bill()) => JSON.parse(atob(await payWith(wallet, await connect(wallet), pixels)(required, NOW)));

test("signs exactly what the official client would sign", async () => {
  const mine = await pay();
  expect(mine).toMatchObject({ x402Version: 2, resource: { url: "https://board.test/api/paint" }, accepted: offer });
  const { authorization, signature } = mine.payload;
  expect(authorization).toMatchObject({ from: account.address.toLowerCase(), to: shop, value: "300000", validBefore: String(NOW + 300) });
  expect(authorization.nonce).toMatch(/^0x[0-9a-f]{64}$/);

  const official = await new ExactEvmScheme(account).createPaymentPayload(2, offer as never);
  const theirs = official.payload as typeof mine.payload;
  expect(Object.keys(authorization).sort()).toEqual(Object.keys(theirs.authorization).sort());

  const typed = {
    address: account.address,
    domain: { name: "USDC", version: "2", chainId: CHAIN_ID, verifyingContract: USDC },
    types: {
      TransferWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "TransferWithAuthorization",
  } as const;
  const check = (message: typeof authorization, signature: Hex) =>
    verifyTypedData({ ...typed, signature, message: { ...message, value: BigInt(message.value), validAfter: BigInt(message.validAfter), validBefore: BigInt(message.validBefore) } });
  expect(await check(authorization, signature)).toBe(true);
  expect(await check(theirs.authorization, theirs.signature)).toBe(true);
  expect(await check({ ...authorization, value: "400000" }, signature)).toBe(false);
});

test("never signs for another price, coin or network", async () => {
  await expect(pay(3, bill({ amount: "300001" }))).rejects.toThrow("3 pixels should cost $0.30, but the board asks for something else.");
  await expect(pay(2)).rejects.toThrow("should cost $0.20");
  await expect(pay(3, bill({ asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }))).rejects.toThrow("does not take test USDC");
  await expect(pay(3, bill({ network: "eip155:8453" }))).rejects.toThrow("does not take test USDC");
  await expect(pay(3, bill({ scheme: "upto" }))).rejects.toThrow("does not take test USDC");
  expect(asked).not.toContain("eth_signTypedData_v4");
});

test("does not ask for a signature if there is not enough in the wallet", async () => {
  cents = 29;
  await expect(pay()).rejects.toThrow("This wallet has $0.29 of test USDC, and you need $0.30.");
  expect(asked).not.toContain("eth_signTypedData_v4");
});

test("changes to the test network, and adds it if the wallet does not know it", async () => {
  chain = 1;
  await pay();
  expect(asked).toContain("wallet_switchEthereumChain");
  for (const unknown of [{ code: 4902 }, { code: -32603, message: "x", data: { originalError: { code: 4902 } } }]) {
    chain = 1;
    asked = [];
    refuse = { wallet_switchEthereumChain: unknown };
    await pay();
    expect(asked).toContain("wallet_addEthereumChain");
  }
  chain = 1;
  refuse = { wallet_switchEthereumChain: { code: 4001 } };
  await expect(pay()).rejects.toThrow("You declined in Test Wallet. Nothing was paid.");
  // A wallet that says yes but does nothing
  refuse = {};
  wallet.provider = { request: async ({ method }) => (method === "eth_chainId" ? "0x1" : [account.address]) };
  await expect(pay()).rejects.toThrow("Switch Test Wallet to Base Sepolia and try again.");
});

test("explains what a wallet complains about", async () => {
  refuse = { eth_signTypedData_v4: { code: 4001, message: "User rejected the request." } };
  await expect(pay()).rejects.toMatchObject({ code: "declined", message: "You declined in Test Wallet. Nothing was paid." });
  refuse = { eth_requestAccounts: { code: -32002, message: "Already processing" } };
  await expect(connect(wallet)).rejects.toThrow("Test Wallet is already waiting for an answer.");
  refuse = { eth_requestAccounts: { code: -1, message: "The device is locked." } };
  await expect(connect(wallet)).rejects.toThrow("Test Wallet reported a problem: The device is locked.");
});

test("signs a text like the server expects it", async () => {
  const text = "Dimeboard wants you to sign in.\n\nÜmläut ✓";
  const signature = (await signText(wallet, account.address, text)) as Hex;
  expect(await verifyMessage({ address: account.address, message: text, signature })).toBe(true);
});

test("finds the wallets of this browser", async () => {
  const page = new EventTarget();
  vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
  vi.stubGlobal("removeEventListener", page.removeEventListener.bind(page));
  vi.stubGlobal("dispatchEvent", page.dispatchEvent.bind(page));
  vi.stubGlobal("window", {});
  expect(await findWallets()).toEqual([]);
  const old = { request: async () => null };
  vi.stubGlobal("window", { ethereum: old });
  expect(await findWallets()).toMatchObject([{ name: "Browser wallet", provider: old }]);
  const introduce = (uuid: string, name: string, icon: string) =>
    page.addEventListener("eip6963:requestProvider", () => page.dispatchEvent(Object.assign(new Event("eip6963:announceProvider"), { detail: { info: { uuid, name, icon }, provider: old } })));
  introduce("a", "First", "data:image/png;base64,AAAA");
  introduce("b", "Second", "https://tracker.test/icon.png");
  introduce("a", "First", "data:image/png;base64,AAAA");
  expect(await findWallets()).toMatchObject([{ name: "First", icon: "data:image/png;base64,AAAA" }, { name: "Second", icon: null }]);
});
