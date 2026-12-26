import { Emitter } from "./emitter";

/** Under this name, the arcade of the website keeps coins and prizes in the browser. */
const KEY = "yudiya-arcade";
/** What the arcade gives to everybody who is new. */
const FIRST_COINS = 3;

interface Save {
  coins: number;
}

/**
 * The coins from the arcade. The board is a part of the same website, so it sees what the arcade has stored. Prizes and
 * settings lie there as well, and they have to survive when a coin is spent here.
 */
export class Purse extends Emitter {
  private save = this.read();

  constructor() {
    super();
    // Somebody has played in another tab, or comes back from the arcade to a page that the browser has kept
    addEventListener("storage", this.look);
    addEventListener("pageshow", this.look);
  }

  get coins() {
    return this.save.coins;
  }

  private read(): Save {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
      return { ...saved, coins: Number.isInteger(saved.coins) && saved.coins >= 0 ? saved.coins : FIRST_COINS };
    } catch {
      return this.save ?? { coins: FIRST_COINS }; // The browser does not allow it, so the coins only last until the page is closed
    }
  }

  private readonly look = () => {
    this.save = this.read();
    this.emit();
  };

  take(coins: number) {
    const save = this.read();
    this.save = { ...save, coins: Math.max(0, save.coins - coins) };
    try {
      localStorage.setItem(KEY, JSON.stringify(this.save));
    } catch {
      // See above
    }
    this.emit();
  }
}
