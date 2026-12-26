import { useState } from "react";
import { coinsFor, count, dollars, LONGEST_LINK, LONGEST_TITLE, type Plot, PRICE } from "../../shared/board";
import { EXPLORER } from "../../shared/network";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
import { nameOf, short, when } from "./format";
import { CloseButton, Paper } from "./parts";

/** The receipt of a drawing that is sold. */
export function Card({ desk }: { desk: Desk }) {
  const { board, selected } = desk;
  useChanges(desk, board);
  const [editing, setEditing] = useState(false);
  if (!selected) return null;
  if (board.gone.has(selected.id))
    return (
      <Paper label="Taken down" className="card" covers="side">
        <CloseButton onClick={() => desk.select(null)} />
        <h2>Taken down</h2>
        <p>The owner of this site has taken this drawing off the board.</p>
      </Paper>
    );
  // Somebody may have renamed or repainted it since it was opened
  const plot = board.newest.find(({ id }) => id === selected.id) ?? selected;
  const isMine = board.me.plots.some(({ id }) => id === plot.id);

  return (
    <Paper label={nameOf(plot)} className="card" covers="side">
      <CloseButton onClick={() => desk.select(null)} />
      {editing ? (
        <Rename desk={desk} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h2>{nameOf(plot)}</h2>
          {plot.link && (
            <p>
              <a href={plot.link} target="_blank" rel="nofollow ugc noopener noreferrer">
                {short(plot.link)}
              </a>
            </p>
          )}
        </>
      )}
      <ul className="lines">
        <li>
          <span>{count(plot.pixels, "pixel")}</span>
          <span>{priceOf(plot)}</span>
        </li>
        <li>
          <span>Size</span>
          <span>
            {plot.width} × {plot.height}
          </span>
        </li>
        <li>
          <span>Place</span>
          <span>
            {plot.x}, {plot.y}
          </span>
        </li>
        <li>
          <span>{plot.paid === "house" ? "Placed" : "Bought"}</span>
          <span>{when(plot.at)}</span>
        </li>
        {plot.paid !== "house" && (
          <li>
            <span>Paid with</span>
            {plot.tx ? (
              <a href={`${EXPLORER}/tx/${plot.tx}`} target="_blank" rel="noopener noreferrer">
                test USDC
              </a>
            ) : (
              <span>{plot.paid === "usdc" ? "test USDC" : "arcade coins"}</span>
            )}
          </li>
        )}
      </ul>
      {plot.paid === "house" ? (
        <p className="hint">The owner of this site has put this here as an example.</p>
      ) : (
        <p className="stamp-place">
          <span className={`stamp ${desk.fresh === plot.id ? "is-new" : ""}`}>Paid</span>
        </p>
      )}
      <div className="buttons">
        <button type="button" className={isMine ? "main" : ""} onClick={() => void share(desk, board.api.linkTo(plot), nameOf(plot))}>
          Share
        </button>
        {isMine && (
          <>
            <button type="button" onClick={() => desk.startDrawing(plot)}>
              Repaint
            </button>
            {!editing && (
              <button type="button" onClick={() => setEditing(true)}>
                Rename
              </button>
            )}
          </>
        )}
      </div>
    </Paper>
  );
}

function priceOf({ paid, pixels }: Plot) {
  if (paid === "coins") return count(coinsFor(pixels), "coin");
  return paid === "usdc" ? dollars(pixels * PRICE) : "free";
}

async function share(desk: Desk, url: string, title: string) {
  try {
    if (matchMedia("(pointer: coarse)").matches && navigator.share) return await navigator.share({ url, title });
    await navigator.clipboard.writeText(url);
    desk.say("The link is copied.");
  } catch (error) {
    if ((error as Error).name !== "AbortError") desk.say(url);
  }
}

function Rename({ desk, onDone }: { desk: Desk; onDone: () => void }) {
  const plot = desk.selected!;
  const [title, setTitle] = useState(plot.title);
  const [link, setLink] = useState(plot.link);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
          desk.select(await desk.board.api.rename(plot.id, title, link), false);
          void desk.board.refreshMe();
          onDone();
        } catch (error) {
          setProblem((error as Error).message);
          setBusy(false);
        }
      }}
    >
      <label>
        Title
        <input autoFocus value={title} maxLength={LONGEST_TITLE} autoComplete="off" onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label>
        Link
        <input value={link} maxLength={LONGEST_LINK} inputMode="url" autoCapitalize="none" spellCheck={false} placeholder="https://" onChange={(event) => setLink(event.target.value)} />
      </label>
      {problem && (
        <p className="trouble" role="alert">
          {problem}
        </p>
      )}
      <div className="buttons">
        <button type="submit" className="main" disabled={busy}>
          Save
        </button>
        <button type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
