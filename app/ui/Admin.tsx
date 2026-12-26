import { useEffect, useRef, useState } from "react";
import { colorOf, count, HOME, placeOf, type Plot, SIZE } from "../../shared/board";
import { decodePixels, type Order } from "../../shared/order";
import { PALETTE } from "../../shared/palette";
import { loadSamples } from "../samples";
import { myKey } from "../state/storage";
import { SERVER } from "../where";
import { nameOf, short, when } from "./format";

type Entry = Plot & { covered: boolean; art: string };

const PAID = { coins: "arcade coins", usdc: "test USDC", house: "placed by you" };

/** The key is only kept until this tab is closed. */
const drawer = {
  get: () => {
    try {
      return sessionStorage.getItem("dimeboard admin");
    } catch {
      return null;
    }
  },
  set: (key: string) => {
    try {
      sessionStorage.setItem("dimeboard admin", key);
    } catch {
      // Then it has to be typed again next time
    }
  },
};

/** For the owner of the site: look at everything on the board and take down what should not be there. */
export function Admin() {
  const [key, setKey] = useState(drawer.get() ?? "");
  const [isIn, setIsIn] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [sold, setSold] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function ask<T>(path: string, body?: object): Promise<T> {
    const response = await fetch(SERVER + path, {
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
      headers: { "X-Admin-Key": key, Authorization: `Bearer ${myKey()}`, ...(body && { "Content-Type": "application/json" }) },
    }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as (T & { message?: string }) | null;
    if (!response?.ok || !data) throw new Error(data?.message ?? "The board does not answer. Try again in a moment.");
    return data;
  }

  async function load(before?: number) {
    const page = await ask<{ plots: Entry[]; sold: number }>(`/api/admin${before ? `?before=${before}` : ""}`);
    setEntries((old) => (before ? [...old, ...page.plots] : page.plots));
    setHasMore(page.plots.length === 30);
    setSold(page.sold);
  }

  /** Runs something, and says what went wrong. */
  async function run(work: () => Promise<void>) {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (error) {
      setNote((error as Error).message);
    }
    setBusy(false);
  }

  const enter = () =>
    run(async () => {
      await load();
      drawer.set(key);
      setIsIn(true);
    });

  useEffect(() => {
    if (key) void enter();
    // Only once, with the key from before
  }, []);

  const change = (id: number, action: "cover" | "show" | "remove") =>
    run(async () => {
      await ask(`/api/admin/${id}`, { action });
      setEntries((old) => (action === "remove" ? old.filter((entry) => entry.id !== id) : old.map((entry) => (entry.id === id ? { ...entry, covered: action === "cover" } : entry))));
    });

  const placeSamples = () =>
    run(async () => {
      const samples = await loadSamples();
      let placed = 0;
      for (const [i, { pixels, title, link }] of samples.entries()) {
        setNote(`Placing drawing ${i + 1} of ${samples.length}.`);
        try {
          await ask("/api/paint", { pay: "house", title, link, pixels: toList(pixels) });
          placed++;
        } catch {
          // Somebody has bought pixels there, so this one is left out
        }
      }
      await load();
      setNote(`Placed ${count(placed, "drawing")}.${placed < samples.length ? ` ${samples.length - placed} did not fit, because pixels there are sold.` : ""}`);
    });

  if (!isIn)
    return (
      <main className="admin">
        <h1>Dimeboard admin</h1>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void enter();
          }}
        >
          <label>
            Admin key
            <input type="password" autoComplete="current-password" autoFocus value={key} onChange={(event) => setKey(event.target.value)} />
          </label>
          {note && (
            <p className="trouble" role="alert">
              {note}
            </p>
          )}
          <button type="submit" className="main" disabled={busy || !key}>
            Open
          </button>
        </form>
      </main>
    );

  return (
    <main className="admin">
      <h1>Dimeboard admin</h1>
      <p>
        {count(sold, "pixel")} sold. <a href={HOME}>Go to the board</a>
      </p>
      <p>A covered drawing is hidden behind a plain area, and its owner cannot change it. A removed drawing is gone for good, and its pixels are for sale again.</p>
      <div className="buttons">
        <button type="button" disabled={busy} onClick={() => void placeSamples()}>
          Place the sample drawings
        </button>
      </div>
      <p role="status">{note}</p>
      {entries.length === 0 && <p>There is nothing on the board yet.</p>}
      <ul className="entries">
        {entries.map((entry) => (
          <li key={entry.id} className={entry.covered ? "is-covered" : ""}>
            <Art entry={entry} />
            <div>
              <b>{nameOf(entry)}</b>
              {entry.link && (
                <a href={entry.link} target="_blank" rel="nofollow ugc noopener noreferrer">
                  {short(entry.link)}
                </a>
              )}
              <small>
                {count(entry.pixels, "pixel")} at {entry.x}, {entry.y}, {PAID[entry.paid]}, {when(entry.at)}
              </small>
            </div>
            <div className="buttons">
              <button type="button" disabled={busy} onClick={() => void change(entry.id, entry.covered ? "show" : "cover")}>
                {entry.covered ? "Show" : "Cover"}
              </button>
              <Remove disabled={busy} onRemove={() => void change(entry.id, "remove")} />
            </div>
          </li>
        ))}
      </ul>
      {hasMore && (
        <button type="button" disabled={busy} onClick={() => void run(() => load(entries[entries.length - 1].id))}>
          Show older ones
        </button>
      )}
    </main>
  );
}

const toList = (pixels: Order["pixels"]) => Array.from(pixels, (pixel) => [placeOf(pixel) % SIZE, Math.floor(placeOf(pixel) / SIZE), colorOf(pixel)]);

/** Asks once more, because there is no way back. */
function Remove({ disabled, onRemove }: { disabled: boolean; onRemove: () => void }) {
  const [isSure, setIsSure] = useState(false);
  return (
    <button type="button" className={isSure ? "danger" : ""} disabled={disabled} onBlur={() => setIsSure(false)} onClick={() => (isSure ? onRemove() : setIsSure(true))}>
      {isSure ? "Remove for good" : "Remove"}
    </button>
  );
}

function Art({ entry }: { entry: Entry }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zoom = Math.min(1, 160 / Math.max(entry.width, entry.height));
  useEffect(() => {
    const context = ref.current!.getContext("2d")!;
    for (const pixel of decodePixels(entry.art)) {
      context.fillStyle = PALETTE[colorOf(pixel)];
      const x = (placeOf(pixel) % SIZE) - entry.x;
      const y = Math.floor(placeOf(pixel) / SIZE) - entry.y;
      context.fillRect(Math.floor(x * zoom), Math.floor(y * zoom), 1, 1);
    }
  }, [entry, zoom]);
  return <canvas ref={ref} className="thumbnail" width={Math.ceil(entry.width * zoom)} height={Math.ceil(entry.height * zoom)} />;
}
