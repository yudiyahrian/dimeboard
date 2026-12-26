/** The board only knows the test network of Base. The money on it is worth nothing. */
export const CHAIN_ID = 84532;
export const NETWORK = `eip155:${CHAIN_ID}` as const;
export const NETWORK_NAME = "Base Sepolia";
/** The contract of the test USDC that Circle gives away for free. */
export const USDC = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
/** How long a signed payment may stay valid, in seconds. */
export const LONGEST_PAYMENT = 300;

export const EXPLORER = "https://sepolia.basescan.org";
export const FAUCET = "https://faucet.circle.com";
