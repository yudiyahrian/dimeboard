import { useEffect, useRef } from "react";
import { colorOf, count, dollars, FREE, LONGEST_LINK, LONGEST_TITLE, placeOf, PRICE } from "../../shared/board";
import { NETWORK_NAME } from "../../shared/network";
import { COLOR_NAMES, PALETTE } from "../../shared/palette";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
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
  const { draft, board, busy, pay, wallet, wallets } = desk;
  useChanges(desk, draft, board);
  const now = { ...draft.sorted(), lines: linesOf(desk) };
  // While paying, the news about it may arrive before the answer. The receipt stays as it was.
  const before = useRef(now);
  useEffect(() => {
    if (!busy) before.current = now;
  });
  const { fresh, mine, taken, lines } = busy ? before.current : now;
  const price = fresh * PRICE;
  const shown = lines.length > LONGEST_LIST + 1 ? lines.slice(0, LONGEST_LIST) : lines;
  const rest = lines.slice(shown.length);
  const isPoor = pay === "play" && price > board.me.play;
  const needsWallet = pay === "usdc" && fresh > 0 && !wallet;

  const howToGetUsdc = (
    <button type="button" className="link" onClick={() => desk.set({ dialog: "how" })}>
      How to get test USDC
    </button>
  );

  const choose = (next: typeof pay) => {
    desk.set({ pay: next });
    if (next === "usdc") void desk.lookForWallets();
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
          <CloseButton onClick={() => desk.set({ isReceiptOpen: false })} label="Back to the drawing" />
        </span>

        {draft.size === 0 ? (
          <p className="hint">Pick a color and paint the free holes. Each new pixel costs 10 cents, and here you see what they add up to.</p>
        ) : (
          <>
            <ul className="lines">
              {shown.map(([color, n]) => (
                <Line key={color} hex={PALETTE[color]} name={COLOR_NAMES[color]} n={n} amount={dollars(n * PRICE)} />
              ))}
              {rest.length > 0 && <Line name={`${rest.length} more colors`} n={rest.reduce((sum, [, n]) => sum + n, 0)} amount={dollars(rest.reduce((sum, [, n]) => sum + n, 0) * PRICE)} />}
              {mine > 0 && <Line name="Repainted" n={mine} amount="free" />}
            </ul>
            <p className="total">
              <span>Total</span>
              <b>{dollars(price)}</b>
            </p>
          </>
        )}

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

        {fresh > 0 && (
          <fieldset disabled={busy !== null}>
            <label>
              Title <small>optional</small>
              <input value={desk.title} maxLength={LONGEST_TITLE} autoComplete="off" onChange={(event) => desk.set({ title: event.target.value })} />
            </label>
            <label>
              Link <small>optional</small>
              <input value={desk.link} maxLength={LONGEST_LINK} inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="https://" onChange={(event) => desk.set({ link: event.target.value })} />
            </label>
            {board.me.usdc && (
              <div className="ways" role="radiogroup" aria-label="Pay with">
                <label>
                  <input type="radio" name="pay" checked={pay === "play"} onChange={() => choose("play")} />
                  Play money
                  <span>{dollars(board.me.play)} left</span>
                </label>
                <label>
                  <input type="radio" name="pay" checked={pay === "usdc"} onChange={() => choose("usdc")} />
                  Test USDC
                  <span>on {NETWORK_NAME}</span>
                </label>
              </div>
            )}
            {!board.me.usdc && <p className="hint">You have {dollars(board.me.play)} of play money left.</p>}
            {pay === "usdc" && wallets && wallets.length > 1 && (
              <div className="wallets" role="radiogroup" aria-label="Your wallets">
                {wallets.map((one) => (
                  <label key={one.id}>
                    <input type="radio" name="wallet" checked={wallet?.id === one.id} onChange={() => desk.set({ wallet: one })} />
                    {one.icon && <img src={one.icon} alt="" width="20" height="20" />}
                    {one.name}
                  </label>
                ))}
              </div>
            )}
            {pay === "usdc" && wallets?.length === 0 && (
              <p className="hint">
                There is no crypto wallet in this browser. Install one, such as MetaMask or Coinbase Wallet. On a phone, open this page in the browser of the wallet app.{" "}
                {howToGetUsdc}
              </p>
            )}
          </fieldset>
        )}

        {isPoor && fresh > 0 && (
          <p className="trouble">
            That is {dollars(price - board.me.play)} more than you have. Leave something out{board.me.usdc ? ", or pay with test USDC" : ""}.
          </p>
        )}
        {desk.problem && (
          <p className="trouble" role="alert">
            {desk.problem.message} {desk.problem.code === "poor" && howToGetUsdc}
          </p>
        )}

        {draft.size > 0 && (
          <button type="submit" className="main buy" disabled={busy !== null || taken.length > 0 || isPoor || needsWallet}>
            {busy === "wallet"
              ? `Confirm in ${wallet?.name ?? "your wallet"}`
              : busy === "paying"
                ? fresh
                  ? "Paying"
                  : "Repainting"
                : fresh
                  ? `Buy for ${dollars(price)}`
                  : "Repaint for free"}
          </button>
        )}
        {busy === "paying" && pay === "usdc" && fresh > 0 && <p className="hint">The payment is on its way. This can take a few seconds, so leave this page open.</p>}
      </form>
    </Paper>
  );
}

function Line({ hex, name, n, amount }: { hex?: string; name: string; n: number; amount: string }) {
  return (
    <li>
      <i style={{ backgroundColor: hex }} hidden={!hex} />
      <span>{name}</span>
      <span>{n.toLocaleString("en-US")}</span>
      <span>{amount}</span>
    </li>
  );
}
