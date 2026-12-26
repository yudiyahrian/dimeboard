import { PLACES, type Plot, SIZE } from "../shared/board";

/** The board is stored in squares of this size, so that a small drawing only writes a small part of it. */
const TILE = 100;
const TILES = SIZE / TILE;

/** A drawing as the server knows it. */
export interface StoredPlot extends Plot {
  /** The key of the browser that bought it, scrambled. */
  owner: string | null;
  covered: boolean;
}

type Row = Record<string, SqlStorageValue>;

export class Store {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS tiles (id INTEGER PRIMARY KEY, colors BLOB NOT NULL, plots BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS plots (
        id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT, title TEXT NOT NULL, link TEXT NOT NULL,
        x INTEGER NOT NULL, y INTEGER NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, pixels INTEGER NOT NULL,
        paid TEXT NOT NULL, at INTEGER NOT NULL, covered INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS plots_by_owner ON plots (owner);
      CREATE TABLE IF NOT EXISTS coins (who TEXT PRIMARY KEY, day INTEGER NOT NULL, spent INTEGER NOT NULL);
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
    const { owner, title, link, x, y, width, height, pixels, paid, at } = plot;
    const row = this.sql
      .exec(
        `INSERT INTO plots (owner, title, link, x, y, width, height, pixels, paid, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        owner, title, link, x, y, width, height, pixels, paid, at,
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
    return this.sql.exec("SELECT * FROM plots WHERE owner = ? ORDER BY id DESC", owner).toArray().map(toPlot);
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

  // Coins from the arcade

  /** How many coins a browser or a network has spent on a day. */
  coinsSpent(who: string, day: number): number {
    return Number(this.sql.exec("SELECT spent FROM coins WHERE who = ? AND day = ?", who, day).toArray()[0]?.spent ?? 0);
  }

  spendCoins(who: string, day: number, coins: number) {
    this.sql.exec("DELETE FROM coins WHERE day < ?", day);
    this.sql.exec("INSERT INTO coins (who, day, spent) VALUES (?1, ?2, ?3) ON CONFLICT (who) DO UPDATE SET spent = spent + ?3", who, day, coins);
  }
}

const toPlot = (row: Row) => ({ ...row, covered: row.covered === 1 }) as unknown as StoredPlot;
