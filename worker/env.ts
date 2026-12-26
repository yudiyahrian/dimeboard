import type { BoardRoom } from "./room";

export interface Env {
  ASSETS: Fetcher;
  BOARD: DurableObjectNamespace<BoardRoom>;
  /** The website that shows this board as a part of itself, and that has the arcade. */
  SITE: string;
  /** Opens the admin page. Without it, there is none. */
  ADMIN_KEY?: string;
}
