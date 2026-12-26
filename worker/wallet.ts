import { createPublicClient, getAddress, type Hex, http, verifyMessage } from "viem";
import { baseSepolia } from "viem/chains";
import { createSiweMessage } from "viem/siwe";
import { CHAIN_ID } from "../shared/network";

/** How long somebody may think about the message, in milliseconds. */
const PATIENCE = 10 * 60_000;

/**
 * The message a wallet signs so that a browser may repaint what this wallet has paid for. It names the browser by its
 * scrambled key, so nobody else can use the signature, and the server does not have to remember that it asked.
 */
export function loginMessage(origin: string, address: string, owner: string, at: number): string {
  return createSiweMessage({
    domain: new URL(origin).host,
    address: getAddress(address),
    statement: "Let this browser repaint the pixels that this wallet has paid for. This is free and moves no money.",
    uri: origin,
    version: "1",
    chainId: CHAIN_ID,
    nonce: owner.slice(0, 32),
    issuedAt: new Date(at),
    expirationTime: new Date(at + PATIENCE),
  });
}

export const isFresh = (at: number, now = Date.now()) => Number.isSafeInteger(at) && at <= now + 5_000 && now < at + PATIENCE;

export async function hasSigned(rpc: string, address: string, message: string, signature: unknown): Promise<boolean> {
  if (typeof signature !== "string" || !/^0x([0-9a-fA-F]{2}){1,4096}$/.test(signature)) return false;
  const signed = { address: address as Hex, message, signature: signature as Hex };
  if (await verifyMessage(signed).catch(() => false)) return true;
  // Some wallets are contracts. Only the network can say whether such a signature is right.
  const network = createPublicClient({ chain: baseSepolia, transport: http(rpc, { timeout: 10_000, retryCount: 1 }) });
  return network.verifyMessage(signed).catch(() => false);
}
