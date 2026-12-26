import { decodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload, PaymentRequirements, SettleResponse } from "@x402/core/types";
import { PRICE } from "../shared/board";
import { Refusal } from "../shared/order";
import { LONGEST_PAYMENT, NETWORK, USDC } from "../shared/network";

/** One cent in the smallest unit of USDC, which has six digits after the point. */
const CENT = 10_000;

/** What a wallet has to sign to pay for this many pixels. */
export function requirement(pixels: number, payTo: string): PaymentRequirements {
  return {
    scheme: "exact",
    network: NETWORK,
    asset: USDC,
    amount: String(pixels * PRICE * CENT),
    payTo,
    maxTimeoutSeconds: LONGEST_PAYMENT,
    extra: { name: "USDC", version: "2" },
  };
}

export interface Payment {
  /** The same payment always has the same id. */
  id: string;
  payer: string;
  nonce: string;
  amount: string;
  validBefore: number;
  payload: PaymentPayload;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const isAddress = (value: unknown): value is string => typeof value === "string" && ADDRESS.test(value);
const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

const wrong = (message: string) => new Refusal(402, "payment_failed", message);

/** Reads a signed payment. It is not checked yet whether the wallet really signed it or has the money. */
export function readPayment(header: string): Payment {
  let payload: PaymentPayload;
  try {
    payload = decodePaymentSignatureHeader(header);
  } catch {
    throw wrong("This payment cannot be read.");
  }
  const signed = (payload?.payload as { authorization?: Record<string, unknown> } | undefined)?.authorization;
  const { from, nonce, value, validBefore } = signed ?? {};
  if (payload?.x402Version !== 2 || !isAddress(from) || typeof nonce !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(nonce))
    throw wrong("This payment cannot be read. The board takes x402 version 2 with a signed USDC transfer (EIP-3009).");
  return {
    id: `${from}:${nonce}`.toLowerCase(),
    payer: from.toLowerCase(),
    nonce: nonce.toLowerCase(),
    amount: String(value),
    validBefore: Number(validBefore),
    payload,
  };
}

/** The payment has to be for exactly this order, whatever the payment service says later. */
export function checkFit({ payload, amount, validBefore }: Payment, need: PaymentRequirements) {
  const { accepted } = payload;
  const { to } = (payload.payload as { authorization: Record<string, unknown> }).authorization;
  if (accepted?.scheme !== need.scheme || accepted.network !== need.network || !same(accepted.asset, need.asset))
    throw wrong("The board only takes test USDC on Base Sepolia.");
  if (!same(to, need.payTo) || !same(accepted.payTo, need.payTo)) throw wrong("This payment is for somebody else.");
  if (amount !== need.amount || accepted.amount !== need.amount)
    throw wrong("This payment is not the price of the order. Somebody may have bought or freed pixels in the meantime.");
  const now = Date.now() / 1000;
  if (!Number.isSafeInteger(validBefore) || validBefore > now + LONGEST_PAYMENT + 60)
    throw wrong(`A payment can be valid for ${LONGEST_PAYMENT / 60} minutes at most.`);
  if (validBefore < now + 6) throw wrong("Confirming took too long, so the payment has run out. You have not paid. Try again.");
}

/** Turns the reason of the payment service into a sentence. */
export function explain(reason: string | undefined): string {
  const code = reason ?? "";
  if (/balance|funds/.test(code) && !/facilitator|gas/.test(code)) return "There is not enough test USDC in this wallet.";
  if (/valid_before|expired|deadline/.test(code)) return "Confirming took too long, so the payment has run out. Try again.";
  if (/signature/.test(code)) return "The signature does not belong to this wallet.";
  if (/nonce/.test(code)) return "This payment has been used already.";
  return "The payment service did not accept the payment.";
}

/**
 * The payment service checks again before it sends anything. If that fails for one of these reasons, no money has moved.
 * Every other failure can also come after the payment was sent, and then only the network knows. That is also true if
 * the nonce is used up, because the reason may be that the payment has already arrived.
 */
export const neverSent = ({ success, transaction, errorReason = "" }: SettleResponse) =>
  !success && !transaction && /balance|funds|signature|valid_before|valid_after|expired/.test(errorReason);
