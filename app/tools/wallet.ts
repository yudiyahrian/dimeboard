import { count, dollars, PRICE } from "../../shared/board";
import { CHAIN_ID, EXPLORER, NETWORK, NETWORK_NAME, USDC } from "../../shared/network";
import { Problem, type Sign } from "../state/api";

/** Talks to a crypto wallet in the browser. The wallet does the signing, so no library is needed for it. */
interface Provider {
  request(call: { method: string; params?: unknown }): Promise<unknown>;
}

export interface Wallet {
  id: string;
  name: string;
  icon: string | null;
  provider: Provider;
}

interface Announcement {
  info: { uuid: string; name: string; icon: string };
  provider: Provider;
}

/** Asks all wallets of this browser to introduce themselves (EIP-6963). */
export async function findWallets(): Promise<Wallet[]> {
  const found = new Map<string, Wallet>();
  const hear = (event: Event) => {
    const { info, provider } = (event as CustomEvent<Announcement>).detail;
    found.set(info.uuid, { id: info.uuid, name: info.name, icon: info.icon.startsWith("data:image/") ? info.icon : null, provider });
  };
  addEventListener("eip6963:announceProvider", hear);
  dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((done) => setTimeout(done, 200));
  removeEventListener("eip6963:announceProvider", hear);
  const old = (window as { ethereum?: Provider }).ethereum;
  if (!found.size && old) return [{ id: "old", name: "Browser wallet", icon: null, provider: old }];
  return [...found.values()];
}

const CHAIN = `0x${CHAIN_ID.toString(16)}`;

/** Asks the wallet, and turns its errors into sentences. */
async function ask<T>(wallet: Wallet, method: string, params: unknown[] = []): Promise<T> {
  try {
    return (await wallet.provider.request({ method, params })) as T;
  } catch (error) {
    const { message, data, ...rest } = error as { code?: number; message?: string; data?: { originalError?: { code?: number } } };
    // Some wallets wrap the reason
    const code = data?.originalError?.code ?? rest.code;
    if (code === 4001) throw new Problem("declined", `You declined in ${wallet.name}. Nothing was paid.`);
    if (code === -32002) throw new Problem("wallet_busy", `${wallet.name} is already waiting for an answer. Open it and look there.`);
    if (code === 4902) throw new Problem("unknown_chain", "");
    throw new Problem("wallet", `${wallet.name} reported a problem${message ? `: ${message.slice(0, 160)}` : "."}`);
  }
}

export async function connect(wallet: Wallet): Promise<string> {
  const [address] = await ask<string[]>(wallet, "eth_requestAccounts");
  if (!address) throw new Problem("wallet", `${wallet.name} has not shared an account.`);
  return address;
}

async function useTestNetwork(wallet: Wallet) {
  const isThere = async () => Number(await ask<string>(wallet, "eth_chainId")) === CHAIN_ID;
  if (await isThere()) return;
  try {
    await ask(wallet, "wallet_switchEthereumChain", [{ chainId: CHAIN }]);
  } catch (error) {
    if ((error as Problem).code !== "unknown_chain") throw error;
    await ask(wallet, "wallet_addEthereumChain", [
      {
        chainId: CHAIN,
        chainName: NETWORK_NAME,
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["https://sepolia.base.org"],
        blockExplorerUrls: [EXPLORER],
      },
    ]);
  }
  if (!(await isThere())) throw new Problem("wallet", `Switch ${wallet.name} to ${NETWORK_NAME} and try again.`);
}

/** Test USDC in this wallet, in cents. */
async function balanceOf(wallet: Wallet, address: string): Promise<number> {
  const data = `0x70a08231${address.slice(2).toLowerCase().padStart(64, "0")}`;
  const result = await ask<string>(wallet, "eth_call", [{ to: USDC, data }, "latest"]);
  return Number(BigInt(result) / 10_000n);
}

/** Pays for this many pixels, and never more than that, whatever the server asks for. */
export const payWith =
  (wallet: Wallet, address: string, pixels: number): Sign =>
  async (required, now) => {
    const need = required.accepts.find(
      (offer) => offer.scheme === "exact" && offer.network === NETWORK && offer.asset.toLowerCase() === USDC.toLowerCase(),
    );
    if (!need) throw new Problem("wallet", `The board does not take test USDC on ${NETWORK_NAME}.`);
    const cents = pixels * PRICE;
    if (need.amount !== String(cents * 10_000))
      throw new Problem("price", `${count(pixels, "pixel")} should cost ${dollars(cents)}, but the board asks for something else. Look at your drawing again.`);

    await useTestNetwork(wallet);
    const balance = await balanceOf(wallet, address);
    if (balance < cents) throw new Problem("poor", `This wallet has ${dollars(balance)} of test USDC, and you need ${dollars(cents)}.`);

    const nonce = `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const authorization = {
      from: address,
      to: need.payTo,
      value: need.amount,
      validAfter: "0",
      validBefore: String(now + need.maxTimeoutSeconds),
      nonce,
    };
    const signature = await ask<string>(wallet, "eth_signTypedData_v4", [
      address,
      JSON.stringify({
        types: {
          EIP712Domain: [
            { name: "name", type: "string" },
            { name: "version", type: "string" },
            { name: "chainId", type: "uint256" },
            { name: "verifyingContract", type: "address" },
          ],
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
        domain: { ...need.extra, chainId: CHAIN_ID, verifyingContract: need.asset },
        message: authorization,
      }),
    ]);
    return btoa(JSON.stringify({ x402Version: 2, resource: required.resource, accepted: need, payload: { signature, authorization } }));
  };

/** Signs a text, for free, to show that somebody has this wallet. */
export function signText(wallet: Wallet, address: string, text: string): Promise<string> {
  const hex = [...new TextEncoder().encode(text)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return ask<string>(wallet, "personal_sign", [`0x${hex}`, address]);
}
