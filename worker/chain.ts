import { USDC } from "../shared/network";

/** `AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)` */
const USED = "0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5";
/** `Transfer(address indexed from, address indexed to, uint256 value)` */
const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

interface Log {
  address: string;
  topics: string[];
  data: string;
  logIndex: string;
  transactionHash: string;
}

/** What the network knows about a signed payment. */
export type Outcome =
  /** The money has arrived. */
  | { state: "paid"; tx: string }
  /** It has not arrived, and it is too late for it to arrive. */
  | { state: "never" }
  /** It has not arrived yet. */
  | { state: "open" };

interface Expected {
  payer: string;
  nonce: string;
  payTo: string;
  amount: string;
  validBefore: number;
  /** When the order came in, in milliseconds. */
  at: number;
}

/**
 * Looks on the network itself whether a payment has happened.
 *
 * A used nonce is not enough: a buyer can also use it up by canceling the payment, or by paying somebody else with
 * the same nonce. The contract reports the nonce and right after it the transfer, so exactly this pair has to be there.
 */
export async function lookUp(rpc: string, order: Expected): Promise<Outcome> {
  const latest = await ask<{ number: string; timestamp: string }>(rpc, "eth_getBlockByNumber", ["latest", false]);
  // There is a block every two seconds. Looking back twice as far as needed costs nothing.
  const age = Math.max(0, Number(latest.timestamp) - Math.floor(order.at / 1000));
  const from = Math.max(0, Number(latest.number) - Math.min(9_000, age + 300));
  const used = await ask<Log[]>(rpc, "eth_getLogs", [
    { address: USDC, fromBlock: hex(from), toBlock: latest.number, topics: [USED, word(order.payer), order.nonce] },
  ]);
  for (const log of used) {
    const receipt = await ask<{ status: string; logs: Log[] } | null>(rpc, "eth_getTransactionReceipt", [log.transactionHash]);
    const next = receipt?.logs.find((l) => Number(l.logIndex) === Number(log.logIndex) + 1);
    if (
      receipt?.status === "0x1" &&
      next?.address.toLowerCase() === USDC.toLowerCase() &&
      next.topics[0] === TRANSFER &&
      next.topics[1] === word(order.payer) &&
      next.topics[2] === word(order.payTo) &&
      BigInt(next.data) === BigInt(order.amount)
    )
      return { state: "paid", tx: log.transactionHash };
  }
  // The clock of the network decides when a payment has run out. The minute on top is for computers that lag behind.
  return Number(latest.timestamp) > order.validBefore + 60 ? { state: "never" } : { state: "open" };
}

const hex = (n: number) => `0x${n.toString(16)}`;
/** An address as it stands in a log. */
const word = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;

async function ask<T>(rpc: string, method: string, params: unknown[]): Promise<T> {
  const response = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${method}: the network answered ${response.status}`);
  const { result, error } = (await response.json()) as { result: T; error?: { message?: string } };
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
}
