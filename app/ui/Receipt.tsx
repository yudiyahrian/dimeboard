import { useEffect, useRef } from "react";
import { coinsFor, COINS_A_DAY, colorOf, count, FREE, LONGEST_LINK, LONGEST_TITLE, PER_COIN, placeOf } from "../../shared/board";
import { COLOR_NAMES, PALETTE } from "../../shared/palette";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
import { ARCADE } from "../where";
import { CloseButton, Paper } from "./parts";

const LONGEST_LIST = 7;

/** The pixels that have to be paid for, by color, the most used one first. */
function linesOf({ draft, board }: Desk) {
  const counts = new Map<number, number>();
  for (const pixel of draft.packed()) if (board.colors[placeOf(pixel)] === FREE) counts.set(colorOf(pixel), (counts.get(colorOf(pixel)) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
}

/** The bill for the drawing. It grows while somebody draws. */
export function Receipt({ desk }: { desk: Desk }) {
  const { draft, board, purse, busy } = desk;
  useChanges(desk, draft, board, purse);
  const now = { ...draft.sorted(), lines: linesOf(desk) };
  // While paying, the news about it may arrive before the answer. The receipt stays as it was.
  const before = useRef(now);
  useEffect(() => {
    if (!busy) before.current = now;
  });
  const { fresh, mine, taken, lines } = busy ? before.current : now;
  const shown = lines.length > LONGEST_LIST + 1 ? lines.slice(0, LONGEST_LIST) : lines;
  const rest = lines.slice(shown.length);
  const coins = coinsFor(fresh);
  const isPoor = coins > desk.coins && !busy;

  const label = () => {
    if (busy) return fresh ? "Paying" : "Repainting";
    if (fresh) return `Buy for ${count(coins, "coin")}`;
    return mine ? "Repaint for free" : "Buy";
  };

  return (
    <Paper label="Your drawing" className={`receipt ${desk.isReceiptOpen ? "is-open" : ""}`} covers="left">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void desk.buy();
        }}
      >
        <h2>Your drawing</h2>
        <span className="on-desktop">
          <CloseButton onClick={() => desk.stopDrawing()} label="Stop drawing" />
        </span>
        <span className="on-phone">
          <CloseButton onClick={() => desk.closeReceipt()} label="Back to the drawing" />
        </span>

        {draft.size === 0 && <p className="hint">Pick a color and paint the free holes. One coin buys {PER_COIN} pixels, and here you see what your drawing costs.</p>}
        {fresh + mine > 0 && (
          <>
            <ul className="lines">
              {shown.map(([color, n]) => (
                <Line key={color} hex={PALETTE[color]} name={COLOR_NAMES[color]} n={n} />
              ))}
              {rest.length > 0 && <Line name={`${rest.length} more colors`} n={rest.reduce((sum, [, n]) => sum + n, 0)} />}
              {mine > 0 && <Line name={fresh ? "Repainted for free" : "Repainted"} n={mine} />}
            </ul>
            <p className="total">
              <span>{fresh && mine ? count(fresh, "new pixel") : count(fresh + mine, "pixel")}</span>
              <b>{fresh ? count(coins, "coin") : "Free"}</b>
            </p>
          </>
        )}

        {fresh > 0 && (
          <fieldset disabled={busy}>
            <label>
              Title <small>optional</small>
              <input value={desk.title} maxLength={LONGEST_TITLE} autoComplete="off" onChange={(event) => desk.set({ title: event.target.value })} />
            </label>
            <label>
              Link <small>optional</small>
              <input value={desk.link} maxLength={LONGEST_LINK} inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="https://" onChange={(event) => desk.set({ link: event.target.value })} />
            </label>
            <p className="hint">
              You have {count(purse.coins, "coin")}. One coin buys {PER_COIN} pixels.
            </p>
          </fieldset>
        )}

        {draft.size > 0 && (
          <div className="foot">
            {taken.length > 0 && (
              <div className="trouble" role="alert">
                <p>
                  {taken.length === 1 ? "One pixel is" : `${count(taken.length, "pixel")} are`} already sold. {taken.length === 1 ? "It is" : "They are"} striped on the board.
                </p>
                <div className="buttons">
                  <button type="button" onClick={() => desk.findSpot()}>
                    Move to a free spot
                  </button>
                  <button type="button" onClick={() => draft.dropTaken()}>
                    Leave {taken.length === 1 ? "it" : "them"} out
                  </button>
                </div>
              </div>
            )}
            {isPoor && !taken.length && (
              <p className="trouble">
                {coins > purse.coins ? (
                  <>
                    You need {count(coins - purse.coins, "more coin")}. <a href={ARCADE}>Win them in the arcade</a>, and your drawing waits here. Or leave something out.
                  </>
                ) : (
                  `You can spend ${COINS_A_DAY} coins a day, and you have ${board.me.coins} left for today. Come back tomorrow, or leave something out.`
                )}
              </p>
            )}
            {desk.problem && (
              <p className="trouble" role="alert">
                {desk.problem.message}
              </p>
            )}
            <button type="submit" className="main buy" disabled={busy || taken.length > 0 || isPoor}>
              {label()}
            </button>
          </div>
        )}
      </form>
    </Paper>
  );
}

function Line({ hex, name, n }: { hex?: string; name: string; n: number }) {
  return (
    <li>
      <i style={{ backgroundColor: hex }} hidden={!hex} />
      <span>{name}</span>
      <span>{n.toLocaleString("en-US")}</span>
    </li>
  );
}
