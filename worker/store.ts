import { PLACES, type Paid, type Pixels, type Plot, SIZE } from "../shared/board";

/** The board is stored in squares of this size, so that a small drawing only writes a small part of it. */
const TILE = 100;
const TILES = SIZE / TILE;

/** A drawing as the server knows it. */
export interface StoredPlot extends Plot {
  /** The key of the browser that bought it, scrambled. */
  owner: string | null;
  /** The wallet that paid for it. */
  payer: string | null;
  covered: boolean;
}

/** An order that is paid with test USDC. It is stored before any money moves. */
export interface PaidOrder {
  id: string;
  payer: string;
  nonce: string;
  owner: string | null;
  /** In millionths of a dollar. */
  amount: string;
  payTo: string;
  /** The payment cannot happen after this moment, in seconds. */
  validBefore: number;
  pixels: Pixels;
  /** The fingerprint of the pixels, which are forgotten once the order is closed. */
  drawing: string;
  title: string;
  link: string;
  at: number;
  /** Open: the money may be on its way. */
  state: "open" | "paid" | "failed";
  reason: string | null;
  plot: number | null;
  tx: string | null;
}

type Row = Record<string, SqlStorageValue>;

export class Store {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS tiles (id INTEGER PRIMARY KEY, colors BLOB NOT NULL, plots BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS plots (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, payer TEXT, title TEXT NOT NULL, link TEXT NOT NULL,
        x INTEGER NOT NULL, y INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, pixels INTEGER NOT NULL,
        paid TEXT NOT NULL, tx TEXT, at INTEGER NOT NULL, covered INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS plots_by_owner ON plots (owner);
      CREATE INDEX IF NOT EXISTS plots_by_payer ON plots (payer);
      CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY, payer TEXT NOT NULL, nonce TEXT NOT NULL, owner TEXT, amount TEXT NOT NULL, pay_to TEXT NOT NULL,
        valid_before INTEGER NOT NULL, pixels BLOB NOT NULL, drawing TEXT NOT NULL, title TEXT NOT NULL, link TEXT NOT NULL,
        at INTEGER NOT NULL, state TEXT NOT NULL, reason TEXT, plot INTEGER, tx TEXT
      );
      CREATE TABLE IF NOT EXISTS keys (id TEXT PRIMARY KEY, play INTEGER NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS wallets (owner TEXT NOT NULL, address TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (owner, address));
      CREATE TABLE IF NOT EXISTS grants (network TEXT PRIMARY KEY, day INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS facts (name TEXT PRIMARY KEY, value);
    `);
  }

  /** Everything in here happens, or nothing. */
  together<T>(work: () => T): T {
    return this.storage.transactionSync(work);
  }

  fact(name: string): SqlStorageValue | undefined {
    return this.sql.exec("SELECT value FROM facts WHERE name = ?", name).toArray()[0]?.value;
  }

  setFact(name: string, value: string | number) {
    this.sql.exec("INSERT OR REPLACE INTO facts (name, value) VALUES (?, ?)", name, value);
  }

  // The board

  loadBoard() {
    const colors = new Uint8Array(PLACES);
    const plots = new Uint32Array(PLACES);
    for (const row of this.sql.exec("SELECT id, colors, plots FROM tiles")) {
      const tileColors = new Uint8Array(row.colors as ArrayBuffer);
      const tilePlots = new Uint32Array(row.plots as ArrayBuffer);
      this.rows(row.id as number, (from, to, start) => {
        colors.set(tileColors.subarray(from, to), start);
        plots.set(tilePlots.subarray(from, to), start);
      });
    }
    return { colors, plots };
  }

  /** Writes the squares that these places are in. */
  saveTiles(places: Iterable<number>, colors: Uint8Array, plots: Uint32Array) {
    const tiles = new Set<number>();
    for (const place of places) tiles.add(((place / SIZE / TILE) | 0) * TILES + (((place % SIZE) / TILE) | 0));
    for (const id of tiles) {
      const tileColors = new Uint8Array(TILE * TILE);
      const tilePlots = new Uint32Array(TILE * TILE);
      this.rows(id, (from, _to, start) => {
        tileColors.set(colors.subarray(start, start + TILE), from);
        tilePlots.set(plots.subarray(start, start + TILE), from);
      });
      this.sql.exec("INSERT OR REPLACE INTO tiles (id, colors, plots) VALUES (?, ?, ?)", id, tileColors.buffer, tilePlots.buffer);
    }
  }

  private rows(tile: number, each: (from: number, to: number, start: number) => void) {
    const corner = ((tile / TILES) | 0) * TILE * SIZE + (tile % TILES) * TILE;
    for (let row = 0; row < TILE; row++) each(row * TILE, (row + 1) * TILE, corner + row * SIZE);
  }

  // Drawings

  addPlot(plot: Omit<StoredPlot, "id" | "covered">): number {
    const { owner, payer, title, link, x, y, width, height, pixels, paid, tx, at } = plot;
    const row = this.sql
      .exec(
        `INSERT INTO plots (owner, payer, title, link, x, y, width, height, pixels, paid, tx, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        owner, payer, title, link, x, y, width, height, pixels, paid, tx, at,
      )
      .one();
    return row.id as number;
  }

  plot(id: number): StoredPlot | undefined {
    const row = this.sql.exec("SELECT * FROM plots WHERE id = ?", id).toArray()[0];
    return row && toPlot(row);
  }

  /** The newest drawings that anybody may see. */
  newestPlots(most: number): StoredPlot[] {
    return this.sql.exec("SELECT * FROM plots WHERE covered = 0 ORDER BY id DESC LIMIT ?", most).toArray().map(toPlot);
  }

  /** All drawings, newest first, for the admin page. */
  plotsBefore(id: number, most: number): StoredPlot[] {
    return this.sql.exec("SELECT * FROM plots WHERE id < ? ORDER BY id DESC LIMIT ?", id, most).toArray().map(toPlot);
  }

  plotsOf(owner: string): StoredPlot[] {
    return this.sql
      .exec("SELECT * FROM plots WHERE owner = ?1 OR payer IN (SELECT address FROM wallets WHERE owner = ?1) ORDER BY id DESC", owner)
      .toArray()
      .map(toPlot);
  }

  coveredPlots(): number[] {
    return this.sql.exec("SELECT id FROM plots WHERE covered = 1").toArray().map((row) => row.id as number);
  }

  rename(id: number, title: string, link: string) {
    this.sql.exec("UPDATE plots SET title = ?, link = ? WHERE id = ?", title, link, id);
  }

  cover(id: number, covered: boolean) {
    this.sql.exec("UPDATE plots SET covered = ? WHERE id = ?", covered ? 1 : 0, id);
  }

  removePlot(id: number) {
    this.sql.exec("DELETE FROM plots WHERE id = ?", id);
  }

  // Orders that are paid with test USDC

  addOrder(order: PaidOrder) {
    const { id, payer, nonce, owner, amount, payTo, validBefore, pixels, drawing, title, link, at } = order;
    this.sql.exec(
      `INSERT INTO orders (id, payer, nonce, owner, amount, pay_to, valid_before, pixels, drawing, title, link, at, state)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
      id, payer, nonce, owner, amount, payTo, validBefore, pixels.slice().buffer, drawing, title, link, at,
    );
  }

  order(id: string): PaidOrder | undefined {
    const row = this.sql.exec("SELECT * FROM orders WHERE id = ?", id).toArray()[0];
    return row && toOrder(row);
  }

  openOrders(): PaidOrder[] {
    return this.sql.exec("SELECT * FROM orders WHERE state = 'open' ORDER BY at").toArray().map(toOrder);
  }

  closeOrder(id: string, state: "paid" | "failed", more: { plot?: number; tx?: string; reason?: string }) {
    this.sql.exec(
      "UPDATE orders SET state = ?, plot = ?, tx = ?, reason = ?, pixels = zeroblob(0) WHERE id = ?",
      state, more.plot ?? null, more.tx ?? null, more.reason ?? null, id,
    );
  }

  // Browsers and their play money

  playMoney(owner: string): number | undefined {
    return this.sql.exec("SELECT play FROM keys WHERE id = ?", owner).toArray()[0]?.play as number | undefined;
  }

  setPlayMoney(owner: string, cents: number) {
    this.sql.exec(
      "INSERT INTO keys (id, play, at) VALUES (?1, ?2, ?3) ON CONFLICT (id) DO UPDATE SET play = ?2",
      owner, cents, Date.now(),
    );
  }

  /** Counts how many people from one network have started with play money today. */
  countGrant(network: string, day: number): number {
    this.sql.exec("DELETE FROM grants WHERE day < ?", day);
    const row = this.sql
      .exec(
        "INSERT INTO grants (network, day, count) VALUES (?, ?, 1) ON CONFLICT (network) DO UPDATE SET count = count + 1 RETURNING count",
        network, day,
      )
      .one();
    return row.count as number;
  }

  addWallet(owner: string, address: string) {
    this.sql.exec("INSERT OR IGNORE INTO wallets (owner, address, at) VALUES (?, ?, ?)", owner, address, Date.now());
  }

  walletsOf(owner: string): string[] {
    return this.sql.exec("SELECT address FROM wallets WHERE owner = ?", owner).toArray().map((row) => row.address as string);
  }
}

function toPlot(row: Row): StoredPlot {
  return { ...(row as unknown as Omit<StoredPlot, "covered" | "paid">), paid: row.paid as Paid, covered: row.covered === 1 };
}

function toOrder(row: Row): PaidOrder {
  const { pay_to, valid_before, pixels, ...rest } = row;
  return {
    ...(rest as unknown as PaidOrder),
    payTo: pay_to as string,
    validBefore: valid_before as number,
    pixels: new Uint32Array(pixels as ArrayBuffer),
  };
}
