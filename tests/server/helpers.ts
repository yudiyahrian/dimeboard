import * as testing from "cloudflare:test";
import { env, SELF } from "cloudflare:test";
import { encodePaymentSignatureHeader } from "@x402/core/http";
import { vi } from "vitest";
import { HOME } from "../../shared/board";
import { USDC } from "../../shared/network";
import type { Message } from "../../shared/order";

export const ORIGIN = "https://dimeboard.test";
/** The website that shows the board as a part of itself, as in wrangler.jsonc. */
export const SITE = "https://www.yudiya.my.id";
export const url = (path: string) => ORIGIN + HOME + path;
export const PAY_TO = "0x1111111111111111111111111111111111111111";
export const ADMIN = "only for these tests, not a secret";
export const BUYER = "0xaBcD00000000000000000000000000000000AbCd";

/** Every letter stands for one browser. */
export const key = (letter: string) => letter.repeat(43);
export const as = (letter: string) => ({ Authorization: `Bearer ${key(letter)}` });
export const admin = { "X-Admin-Key": ADMIN };

export const stub = () => env.BOARD.get(env.BOARD.idFromName("board"));

/** Changes something inside of the running server. */
export const inside = (change: (room: any) => void) =>
  // The type of this function is too much for the compiler
  ((testing as { runInDurableObject: unknown }).runInDurableObject as (stub: unknown, callback: typeof change) => Promise<void>)(stub(), change);

export async function get(path: string, headers: Record<string, string> = {}) {
  const response = await SELF.fetch(url(path), { headers });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}

export async function post(path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") {
  const response = await SELF.fetch(url(path), {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.status, headers: response.headers, body: (await response.json()) as any };
}

export const paint = (pixels: unknown, more: object = {}, headers: Record<string, string> = {}) => post("/api/paint", { pixels, ...more }, headers);
/** Pays with coins from the arcade. */
export const buy = (letter: string, pixels: unknown, more: object = {}, headers: Record<string, string> = {}) => paint(pixels, { pay: "coins", ...more }, { ...as(letter), ...headers });

/** A row of pixels. */
export const row = (x: number, y: number, length: number, color = 6) => Array.from({ length }, (_, i) => [x + i, y, color]);

export async function board() {
  const response = await SELF.fetch(url("/api/board"));
  const colors = new Uint8Array(await new Response(response.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  return { colors, seq: Number(response.headers.get("X-Board-Seq")), at: (x: number, y: number) => colors[y * 1000 + x] };
}

/** Somebody who has the board open. */
export async function watch() {
  const response = await SELF.fetch(url("/api/live"), { headers: { Upgrade: "websocket" } });
  const socket = response.webSocket!;
  const messages: Message[] = [];
  socket.accept();
  socket.addEventListener("message", (event) => messages.push(JSON.parse(event.data as string)));
  await vi.waitFor(() => messages.length || Promise.reject(new Error("nothing yet")));
  return { socket, messages, changes: () => messages.filter((message) => message.type === "change") };
}

/** The server counts by the minute, so a test that wants to be stopped should not run into the next one. */
export async function calm() {
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 4_000) await scheduler.wait(left);
}

export const nonce = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

/** A payment as a wallet would sign it. Whether the signature is right does not matter here, the service is not real. */
export function payment(pixels: number, n: number, change: { accepted?: object; signed?: object; version?: number } = {}) {
  const amount = String(pixels * 100_000);
  const accepted = {
    scheme: "exact", network: "eip155:84532", asset: USDC, amount, payTo: PAY_TO, maxTimeoutSeconds: 300,
    extra: { name: "USDC", version: "2" }, ...change.accepted,
  };
  const now = Math.floor(Date.now() / 1000);
  const authorization = { from: BUYER, to: PAY_TO, value: amount, validAfter: "0", validBefore: String(now + 300), nonce: nonce(n), ...change.signed };
  const payload = { x402Version: change.version ?? 2, accepted, payload: { authorization, signature: `0x${"11".repeat(65)}` } };
  return { "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(payload as never) };
}

const USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const word = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;

/** Stands in for the payment service and for the network, which can both be told to misbehave. */
export class World {
  calls: string[] = [];
  verify: () => Response | Promise<Response> = () => Response.json({ isValid: true, payer: BUYER });
  settle: () => Response | Promise<Response> = () => Response.json({ success: true, transaction: `0x${"ab".repeat(32)}`, network: "eip155:84532", payer: BUYER });
  /** What stands on the network: which logs, one list for every transaction. */
  transactions: { address: string; topics: string[]; data: string }[][] = [];
  networkIsDown = false;
  /** The clock of the network, in seconds. */
  now = () => Math.floor(Date.now() / 1000);

  constructor() {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const request = new Request(input as RequestInfo, init);
      const { host, pathname } = new URL(request.url);
      const body = (await request.json()) as any;
      if (host === "payments.test") {
        this.calls.push(pathname.slice(1));
        return pathname === "/verify" ? this.verify() : this.settle();
      }
      if (host !== "network.test") throw new Error(`Nobody should ask ${host}`);
      if (this.networkIsDown) return new Response("down", { status: 502 });
      this.calls.push(body.method);
      return Response.json({ jsonrpc: "2.0", id: body.id, result: this.answer(body.method, body.params) });
    });
  }

  private answer(method: string, params: any[]) {
    if (method === "eth_getBlockByNumber") return { number: "0x100000", timestamp: `0x${this.now().toString(16)}` };
    if (method === "eth_getTransactionReceipt") {
      const logs = this.transactions[Number(params[0])];
      return logs && { status: "0x1", logs: logs.map((log, i) => ({ ...log, logIndex: `0x${(i + 7).toString(16)}` })) };
    }
    if (method === "eth_getLogs") {
      const { topics, address } = params[0];
      return this.transactions.flatMap((logs, t) =>
        logs.flatMap((log, i) =>
          log.address === address && topics.every((topic: string, k: number) => log.topics[k] === topic)
            ? [{ ...log, logIndex: `0x${(i + 7).toString(16)}`, transactionHash: `0x${t.toString(16).padStart(64, "0")}` }]
            : [],
        ),
      );
    }
    throw new Error(`${method} is not part of this test`);
  }

  used = (n: number, from = BUYER) => ({ address: USDC, topics: [USED, word(from), nonce(n)], data: "0x" });
  transfer = (pixels: number, to = PAY_TO, from = BUYER) => ({
    address: USDC, topics: [TRANSFER, word(from), word(to)], data: `0x${(pixels * 100_000).toString(16).padStart(64, "0")}`,
  });
}

export const minutes = (n: number) => n * 60;
