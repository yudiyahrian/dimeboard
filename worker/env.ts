import type { BoardRoom } from "./room";

export interface Env {
  ASSETS: Fetcher;
  BOARD: DurableObjectNamespace<BoardRoom>;
  /** The website that shows this board as a part of itself, and that has the arcade. */
  SITE: string;
  /** Checks the payments and sends them to the network, so that buyers pay no network fee. */
  FACILITATOR_URL: string;
  /** A computer of the test network that answers questions. */
  RPC_URL: string;
  /** The wallet that gets the test USDC. Without it, the board only takes coins. */
  PAY_TO?: string;
  /** Opens the admin page. Without it, there is none. */
  ADMIN_KEY?: string;
}
